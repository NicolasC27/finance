/**
 * « Demander à l'IA » on the Transactions page, app side: the operations the user pointed at (a
 * row, a selection, the filtered list), the order sent to the relay (POST /operations), the
 * proposed actions previewed in the rows, then applied in one step (one Ctrl+Z) or dropped.
 * Also « faire pareil »: the manual category changes of this session, from which correctionHint
 * offers to treat the merchant's other operations the same way.
 */

import type { CategoryId, Transaction } from './types';
import { CATEGORIES, categorize, getCategory, txKey } from './categories';
import { budgetState } from './budget.svelte';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { isHidden } from './transfers.svelte';
import { keywordImpact, rulesState } from './rules.svelte';
import { walletWithdrawalKeys } from './wallet.svelte';
import { accountState } from './accounts.svelte';
import { relayConfig } from './quickEntry.svelte';
import { runAiAction } from './ai.svelte';
import { showSuccess } from './ui.svelte';
import { keyIncludesKeyword, merchantKey } from './merchant';
import { buildTriageRequest, maskNote, privacyContext, scrubText, triageCatalogue, triageHolderNames, TRIAGE_BATCH_SIZE, type PrivacyContext } from './aiTriage';
import { todayIso } from './forecast';
import type { AiAction } from './aiActions';
import { commonWords, correctionHint, narrowByWords, previewChanges, readTxAiAnswer, resolveTxAiActions, TX_AI_MAX_OPERATIONS, type Correction, type CorrectionHint, type TxAiOperation, type TxAiRequest, type TxChange } from './txAi';

const TIMEOUT_MS = 100_000;
/** The relay frees its one slot only once a stopped run has exited: a request sent right after gets 409. */
const BUSY_RETRIES = 3;
const BUSY_WAIT_MS = 1_200;

export interface TxAiResult {
	actions: AiAction[];
	rejected: string[];
	resume: string;
}

export const txAiState = $state({
	open: false,
	scope: [] as string[],
	scopeLabel: '',
	order: '',
	asking: false,
	error: '',
	/** Operations sent to the AI, and those of the scope left out (more than TX_AI_MAX_OPERATIONS). */
	sent: 0,
	leftOut: 0,
	result: null as TxAiResult | null,
	corrections: [] as Correction[],
	dismissedHints: [] as string[]
});

let controller: AbortController | null = null;

const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

let index: { list: Transaction[]; byKey: Map<string, Transaction> } | null = null;

/** Key → transaction, rebuilt only when the list changes. */
function byKey(): Map<string, Transaction> {
	const list = getTransactions();
	if (index?.list !== list) index = { list, byKey: new Map(list.map((t): [string, Transaction] => [txKey(t), t])) };
	return index.byKey;
}

export function canAskTxAi(): boolean {
	return relayConfig() !== null;
}

/** Opens the field on these operations (listed order, newest first); a given order is sent at once. */
export function openTxAi(keys: readonly string[], label: string, order = ''): void {
	controller?.abort();
	Object.assign(txAiState, { open: true, scope: [...keys], scopeLabel: label, order, asking: false, error: '', leftOut: 0, result: null });
	if (order.trim()) void askTxAi(order);
}

export function closeTxAi(): void {
	controller?.abort();
	Object.assign(txAiState, { open: false, scope: [], asking: false, error: '', result: null, leftOut: 0 });
}

/** Operations a new rule would really move to its category (the longest rule wins, manual categories stay). */
function ruleTargets(keyword: string, categoryId: CategoryId): string[] {
	const rules = [...rulesState.rules.filter((r) => r.keyword !== keyword), { keyword, categoryId, createdAt: 0 }];
	const map = getMerchantCategoryMap();
	return getTransactions().flatMap((t) => {
		const k = txKey(t);
		return !budgetState.overrides[k] && keyIncludesKeyword(merchantKey(t.remittance_information), keyword) && categorize(t, budgetState.overrides, rules, map) === categoryId ? [k] : [];
	});
}

function ruleCheck(keyword: string): string | null {
	const impact = keywordImpact(keyword);
	if (!impact.count) return `règle « ${keyword} » : aucune opération ne contient ce texte`;
	return impact.generic ? `règle « ${keyword} » trop large : ${impact.reason}` : null;
}

/** A tag as the AI may see it: names masked as in notes, numbers scrubbed; '' when nothing is left. */
function safeTag(tag: string, privacy: PrivacyContext): string {
	return scrubText(maskNote(tag, privacy), 30).replace(/^[…\s]+$/, '');
}

function buildRequest(order: string, txs: readonly Transaction[]): { request: TxAiRequest; ids: Map<string, string> } {
	const catalogue = triageCatalogue(
		CATEGORIES.map((c) => ({ id: c.id, label: c.label })),
		[]
	);
	const privacy = privacyContext({ holderNames: triageHolderNames(accountState.accounts.map((a) => a.label)), catalogue });
	const ids = new Map<string, string>();
	const operations: TxAiOperation[] = [];
	for (let i = 0; i < txs.length; i += TRIAGE_BATCH_SIZE) {
		const { request, byId } = buildTriageRequest(txs.slice(i, i + TRIAGE_BATCH_SIZE), [], catalogue, { privacy, firstId: i + 1, maxExamples: 0 });
		for (const o of request.operations) {
			const tx = byId.get(o.id)!;
			const key = txKey(tx);
			ids.set(o.id, key);
			operations.push({
				id: o.id,
				label: o.label,
				amount: o.amount,
				date: o.date,
				category: catOf(tx),
				...(o.merchant ? { merchant: o.merchant } : {}),
				...(o.note ? { note: o.note } : {}),
				...(tx.tags?.length ? { tags: tx.tags.slice(0, 10).map((t) => safeTag(t, privacy)).filter(Boolean) } : {}),
				...(isHidden(key) ? { hidden: true } : {})
			});
		}
	}
	const counts = new Map<string, number>();
	for (const t of getTransactions()) for (const tag of t.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
	const tags = [...new Set([...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([t]) => safeTag(t, privacy)))].filter(Boolean);
	return {
		request: { consigne: order.trim(), aujourdhui: todayIso(), categories: catalogue.categories, tags, operations },
		ids
	};
}

/** Sends the order with the scope (narrowed to the operations it names when there are too many). */
export async function askTxAi(order: string): Promise<void> {
	const r = relayConfig();
	const text = order.trim();
	if (!r || !text) return;
	const map = byKey();
	let txs = txAiState.scope.map((k) => map.get(k)).filter((t): t is Transaction => !!t);
	if (txs.length > TX_AI_MAX_OPERATIONS) txs = narrowByWords(txs, text, (t) => `${t.remittance_information.join(' ')} ${t.note ?? ''} ${(t.tags ?? []).join(' ')}`);
	const leftOut = Math.max(0, txs.length - TX_AI_MAX_OPERATIONS);
	txs = txs.slice(0, TX_AI_MAX_OPERATIONS);
	if (!txs.length) {
		txAiState.error = 'Aucune opération à montrer à l’IA.';
		return;
	}
	const { request, ids } = buildRequest(text, txs);
	controller?.abort();
	const mine = new AbortController();
	controller = mine;
	Object.assign(txAiState, { order: text, asking: true, error: '', result: null, sent: txs.length, leftOut });
	try {
		const signal = AbortSignal.any([mine.signal, AbortSignal.timeout(TIMEOUT_MS)]);
		const post = () => fetch(`${r.url}/operations`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ia-token': r.token }, body: JSON.stringify(request), signal });
		let res = await post();
		for (let i = 0; res.status === 409 && i < BUSY_RETRIES && controller === mine; i++) {
			await new Promise((ok) => setTimeout(ok, BUSY_WAIT_MS));
			if (controller !== mine) return;
			res = await post();
		}
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		if (controller !== mine) return;
		if (!res.ok) {
			txAiState.error = res.status === 409 ? 'L’IA est occupée par une autre demande : réessaie dans un instant.' : body.error ? `L’IA n’a pas pu répondre : ${body.error}` : 'L’IA n’a pas pu répondre.';
			return;
		}
		const answer = readTxAiAnswer(JSON.stringify(body));
		if (!answer) {
			txAiState.error = 'Réponse de l’IA illisible.';
			return;
		}
		const ctx = { categoryIds: new Set(CATEGORIES.map((c) => c.id as string)), txKeys: new Set(map.keys()), walletKeys: walletWithdrawalKeys() };
		const parsed = resolveTxAiActions(answer.actions, ids, ctx, ruleCheck);
		txAiState.result = { actions: parsed.actions, rejected: parsed.rejected.map((x) => x.reason), resume: answer.resume };
	} catch {
		if (controller === mine && !mine.signal.aborted) txAiState.error = 'Relais IA injoignable ou trop lent.';
	} finally {
		if (controller === mine) {
			txAiState.asking = false;
			controller = null;
		}
	}
}

/** What each operation would become if the proposal were applied (empty without a proposal). */
const preview = $derived.by((): Map<string, TxChange> => {
	const result = txAiState.result;
	if (!result?.actions.length) return new Map();
	const map = byKey();
	return previewChanges(result.actions, {
		category: (k) => (map.has(k) ? catOf(map.get(k)!) : 'autre'),
		tags: (k) => [...(map.get(k)?.tags ?? [])],
		note: (k) => map.get(k)?.note ?? '',
		hidden: isHidden,
		ruleTargets
	});
});

export function txAiPreview(): Map<string, TxChange> {
	return preview;
}

/** Applies every proposed action, in one step for Ctrl+Z; all or nothing: one failure puts the others back and keeps the proposal. */
export function applyTxAi(): void {
	const result = txAiState.result;
	if (!result) return;
	const n = preview.size || result.actions.length;
	const undos: (() => void)[] = [];
	for (const a of result.actions) {
		try {
			undos.push(runAiAction(a));
		} catch (e) {
			for (const undo of undos.reverse()) undo();
			txAiState.error = `Rien n’a été changé : ${e instanceof Error ? e.message : String(e)}`;
			return;
		}
	}
	closeTxAi();
	showSuccess(`${n} opération${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''} · Ctrl+Z pour annuler`);
}

export function discardTxAi(): void {
	controller?.abort();
	Object.assign(txAiState, { result: null, error: '', asking: false });
}

/** A category the user changed by hand on the page (row select, menu, detail). */
export function noteCorrection(tx: Transaction, from: CategoryId, to: CategoryId): void {
	if (from === to) return;
	const merchant = merchantKey(tx.remittance_information);
	txAiState.corrections = [...txAiState.corrections.filter((c) => c.key !== txKey(tx)), { key: txKey(tx), merchant, from, to }].slice(-20);
}

const common = $derived(commonWords(getTransactions().map((t) => merchantKey(t.remittance_information))));

const hint = $derived.by((): CorrectionHint | null => {
	if (!txAiState.corrections.length) return null;
	return correctionHint(txAiState.corrections, {
		items: getTransactions(),
		keyOf: txKey,
		merchantOf: (t) => merchantKey(t.remittance_information),
		catOf,
		settled: isHidden,
		common,
		dismissed: new Set(txAiState.dismissedHints)
	});
});

export function txAiHint(): CorrectionHint | null {
	return hint;
}

export function dismissHint(id: string): void {
	txAiState.dismissedHints = [...txAiState.dismissedHints, id];
}

/** « Faire pareil »: the merchant's other operations go where the user put the first ones. */
export function followHint(h: CorrectionHint): void {
	runAiAction({ type: 'recategorize', keys: h.keys, categoryId: h.to });
	dismissHint(h.id);
	showSuccess(`${h.keys.length} opération${h.keys.length > 1 ? 's' : ''} rangée${h.keys.length > 1 ? 's' : ''} en ${getCategory(h.to).label} · Ctrl+Z pour annuler`);
}

/**
 * « Demander à l'IA »: the AI looks at each of them, the corrected ones (sent first) as examples.
 * The order names no merchant: the labels it reads are already anonymised.
 */
export function askHint(h: CorrectionHint, merchantName: string): void {
	dismissHint(h.id);
	const n = h.examples.length;
	openTxAi(
		[...h.examples, ...h.keys],
		`${h.keys.length + n} opérations ${merchantName}`,
		`J'ai rangé les ${n} premières opérations de ${getCategory(h.from).label} en ${getCategory(h.to).label}. Range chacune des autres dans la bonne catégorie, d'après son libellé, son montant et sa note ; laisse-la si rien ne permet de trancher.`
	);
}

