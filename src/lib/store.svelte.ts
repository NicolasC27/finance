import type { CategoryId, Transaction } from './types';
import { txKey, bankCategoryFor, assignDupIndexes, separateAccounts, type MerchantCategoryMap } from './categories';
import { merchantKey } from './merchant';
import { krakenKnown } from './csvKraken';
import { isPending, isPlannedInstalment, loadDemoTransactions } from './data';
import { undoable } from './undo.svelte';
import { persistJson } from './storage';
import { isStatementSource, skipKnownMovements } from './duplicateGuard';
import { labelsMatch, matchQuickEntries } from './quickEntry';
import { budgetState, clearOverride, moveTxOverrides, restoreSubOverrides, setOverride } from './budget.svelte';

/**
 * Global transaction store: demo (JSON) ∪ imported (CSV/XLSX), deduplicated by txKey. Imported
 * transactions are persisted in localStorage, and so are user deletions (tombstones: never
 * imported again).
 */

export const IMPORTED_KEY = 'budget:imported-txs';
const DELETED_KEY = 'budget:deleted-txkeys';

/** Tombstone cap (FIFO: the oldest go first). */
const DELETED_CAP = 5000;

const canStore = typeof localStorage !== 'undefined';

/** Feedback of the last import (shown in the Transactions page box). */
export interface ImportFeedback {
	added: number;
	duplicates: number;
	/** Duplicates enriched with bank categories (XLSX line without → CSV with). */
	enriched: number;
	ignored: number;
	/** Tombstoned keys: not imported again because the user deleted them. */
	resurrectedBlocked: number;
	errors: string[];
	fileName: string;
	/** Account labels concerned by the import (multi-account feedback). */
	accounts: string[];
	/** Internal transfers already hidden from the budget in the imported batch (v13). */
	maskedTransfers?: number;
	/** OFX/QIF/CAMT statement: movements already known through another export (same account, date, amount), not added. */
	knownElsewhere?: number;
	/** Quick entries replaced by the matching bank operation of this import (undo: undoQuickMatches). */
	quickMatched?: number;
	/** New operations left out at the review (remembered as deleted: never proposed again). */
	refused?: number;
	at: number; // Date.now()
}

function loadImported(): Transaction[] {
	if (!canStore) return [];
	try {
		const raw = localStorage.getItem(IMPORTED_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as Transaction[];
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

function loadDeleted(): string[] {
	if (!canStore) return [];
	try {
		const parsed = JSON.parse(localStorage.getItem(DELETED_KEY) ?? '[]') as string[];
		return Array.isArray(parsed) ? parsed.filter((k) => typeof k === 'string') : [];
	} catch {
		return [];
	}
}

/** Global reactive state (Svelte 5 runes). */
/**
 * The transaction arrays are raw state: thousands of operations read in loops on every page would
 * otherwise go through a deep proxy on each field (measured at a third of a page switch). Every
 * change replaces the array (`txState.imported = next`), never mutates it in place.
 */
class TxState {
	demo = $state.raw<Transaction[]>([]);
	imported = $state.raw<Transaction[]>(loadImported());
	deletedKeys = $state.raw<string[]>(loadDeleted());
	loaded = $state(false);
	loadError = $state('');
	feedback = $state<ImportFeedback | null>(null);
	/** Quick entries replaced by the latest import, with the category moved to the bank operation (undo). */
	lastQuickMatches = $state.raw<QuickReplacement[]>([]);
}

export const txState = new TxState();

undoable(IMPORTED_KEY, () => (txState.imported = loadImported()));
undoable(DELETED_KEY, () => (txState.deletedKeys = loadDeleted()));

/** Persists the imported transactions; false if the write failed (quota: reported by a toast). */
function persistImported(): boolean {
	if (!canStore) return true;
	return persistJson(IMPORTED_KEY, txState.imported);
}

function persistDeleted(): void {
	if (!canStore) return;
	persistJson(DELETED_KEY, txState.deletedKeys);
}

/** Loads the demo transactions (idempotent). */
export async function initTransactions(): Promise<void> {
	if (txState.loaded || txState.loadError) return;
	try {
		txState.demo = await loadDemoTransactions();
		txState.loaded = true;
	} catch (e) {
		txState.loadError = e instanceof Error ? e.message : 'Erreur de chargement';
	}
}

/** Set of tombstoned keys (user deletions). */
const deletedSet = $derived(new Set(txState.deletedKeys));

/** Is the key tombstoned (deleted by the user)? */
export function isDeleted(key: string): boolean {
	return deletedSet.has(key);
}

/** Number of active tombstones ('Restaurer les opérations supprimées' button). */
export function deletedCount(): number {
	return txState.deletedKeys.length;
}

// $derived cannot be exported: private value + accessor (Svelte 5 pattern)
const allTransactions = $derived.by((): Transaction[] => {
	const seen = new Set<string>();
	const all: Transaction[] = [];
	for (const tx of [...txState.demo, ...txState.imported]) {
		const key = txKey(tx);
		if (seen.has(key) || deletedSet.has(key)) continue;
		seen.add(key);
		all.push(tx);
	}
	return all;
});

const keySet = $derived(new Set(allTransactions.map((tx) => txKey(tx))));

/**
 * Bank → merchant cross-learning (SPEC v10 §3), NOT persisted: for each transaction whose bank
 * gives a mapped category, vote for `merchantKey(tx) → categoryId`. Simple majority; on a tie the
 * category of the most recent operation (booking_date) wins. 'autre' votes are ignored: they
 * teach nothing and would hide the built-in dictionary. Direct effect: an imported CSV (with bank
 * categories) categorises the XLSX lines (without) of the same merchants.
 */
const merchantCategoryMap = $derived.by((): MerchantCategoryMap => {
	const votes = new Map<string, Map<CategoryId, { count: number; latest: string }>>();
	for (const tx of allTransactions) {
		const cat = bankCategoryFor(tx);
		if (!cat || cat === 'autre') continue;
		const mKey = merchantKey(tx.remittance_information);
		if (!mKey) continue;
		let perCat = votes.get(mKey);
		if (!perCat) {
			perCat = new Map();
			votes.set(mKey, perCat);
		}
		const entry = perCat.get(cat) ?? { count: 0, latest: '' };
		entry.count += 1;
		if (tx.booking_date > entry.latest) entry.latest = tx.booking_date;
		perCat.set(cat, entry);
	}
	const map: MerchantCategoryMap = new Map();
	for (const [mKey, perCat] of votes) {
		let best: CategoryId | null = null;
		let bestCount = 0;
		let bestLatest = '';
		for (const [cat, entry] of perCat) {
			if (entry.count > bestCount || (entry.count === bestCount && entry.latest >= bestLatest)) {
				best = cat;
				bestCount = entry.count;
				bestLatest = entry.latest;
			}
		}
		if (best) map.set(mKey, best);
	}
	return map;
});

/** Bank → merchant cross votes (merchantKey → majority category). */
export function getMerchantCategoryMap(): MerchantCategoryMap {
	return merchantCategoryMap;
}

/** Effective transactions = (demo ∪ imported) ∖ tombstones, deduplicated. */
export function getTransactions(): Transaction[] {
	return allTransactions;
}

/** Set of existing keys (deduplication on import). */
export function getExistingKeys(): Set<string> {
	return keySet;
}

/** What an import would do, read without writing anything (the review dialog shows it before addImported). */
/** A quick entry replaced by a bank operation at import, kept for the undo. */
export interface QuickReplacement {
	manual: Transaction;
	bankKey: string;
	category?: CategoryId;
	/** Subcategory chosen for the entry (null = « none »). */
	subId?: string | null;
	/** What the bank operation received from the entry (it had none of its own). */
	copied?: { category: boolean; sub: boolean };
	moved?: boolean;
}

export interface ImportPreview {
	/** New operations, keys as addImported will compute them. */
	fresh: Transaction[];
	duplicates: number;
	/** Lines of the file already there, with the operation they match. */
	known: { tx: Transaction; existing: Transaction; enriches: boolean }[];
	/** Duplicates that would bring bank categories to a line without. */
	enriched: number;
	resurrectedBlocked: number;
	/** Lines of the file deleted earlier by the user. */
	blocked: Transaction[];
	knownElsewhere: number;
	/** New operations that would replace a quick entry, by key. */
	quickMatched: Set<string>;
}

/**
 * Batch as addImported reads it: after the duplicate guard between statements and exports (either
 * order, read when the import is applied so files reviewed before it count), strict duplicates ranked.
 */
function importBatch(incoming: Transaction[], imported: Transaction[], knownElsewhere: number): { batch: Transaction[]; knownElsewhere: number } {
	const known = krakenKnown(incoming, imported);
	incoming = known.kept;
	knownElsewhere += known.skipped;
	if (incoming.some(isStatementSource)) {
		const guarded = skipKnownMovements(imported, incoming);
		return { batch: separateAccounts(assignDupIndexes(guarded.kept), imported), knownElsewhere: knownElsewhere + guarded.skipped };
	}
	if (imported.some(isStatementSource)) {
		const guarded = skipKnownMovements(imported, incoming, { seulementSi: isStatementSource });
		return { batch: separateAccounts(assignDupIndexes(guarded.kept), imported), knownElsewhere: knownElsewhere + guarded.skipped };
	}
	return { batch: separateAccounts(assignDupIndexes(incoming), imported), knownElsewhere };
}

/** Batch operations a quick entry may be paired with: new ones only (neither known nor deleted earlier), with their index. */
function pairable(batch: readonly Transaction[]): { tx: Transaction; i: number }[] {
	return batch.map((tx, i) => ({ tx, i })).filter(({ tx }) => !keySet.has(txKey(tx)) && !deletedSet.has(txKey(tx)));
}

/** Quick entries paired with batch operations, as indexes in `manual` and in `batch`. */
function pairQuickEntries(manual: readonly Transaction[], batch: readonly Transaction[]): { manual: number; incoming: number }[] {
	const candidates = pairable(batch);
	return matchQuickEntries(manual, candidates.map((c) => c.tx), (tx) => !!tx.quick_keep).map((m) => ({ manual: m.manual, incoming: candidates[m.incoming]!.i }));
}

/** Dry run of addImported: what is new, known, enriched or refused earlier, without touching the store. */
export function previewImport(incoming: Transaction[], knownElsewhere = 0): ImportPreview {
	const imported = txState.imported;
	const { batch, knownElsewhere: known } = importBatch(incoming, imported, knownElsewhere);
	const byKey = new Map(imported.map((tx) => [txKey(tx), tx]));
	const allByKey = new Map(allTransactions.map((tx) => [txKey(tx), tx]));
	const manual = imported.filter((tx) => tx.source === 'manual');
	const quickMatched = new Set(pairQuickEntries(manual, batch).map((m) => txKey(batch[m.incoming]!)));
	const preview: ImportPreview = { fresh: [], duplicates: 0, known: [], enriched: 0, resurrectedBlocked: 0, blocked: [], knownElsewhere: known, quickMatched };
	for (const tx of batch) {
		const key = txKey(tx);
		if (deletedSet.has(key)) {
			preview.resurrectedBlocked++;
			preview.blocked.push(tx);
		} else if (keySet.has(key)) {
			preview.duplicates++;
			const kept = byKey.get(key);
			const enriches = !!kept && !kept.bank_category && !!(tx.bank_category || tx.bank_subcategory);
			if (enriches) preview.enriched++;
			preview.known.push({ tx, existing: allByKey.get(key) ?? tx, enriches });
		} else preview.fresh.push(tx);
	}
	return preview;
}

/**
 * Adds imported transactions: skips duplicates (key already present) AND tombstones (deleted by
 * the user, not imported again), persists the new set and returns the feedback to show.
 * - Reverse guard: after an OFX/QIF/CAMT statement, a CSV/XLSX export of the same period (other
 *   labels, hence other txKeys) only adds the surplus; only statements count as known, so two CSV
 *   exports never interfere.
 * - Strict duplicates within the batch (two identical coffees the same day) are ranked, not merged.
 * - Cross enrichment (SPEC v10 §3): a CSV duplicate can bring bank categories to an XLSX line that
 *   has none, otherwise cross-learning would depend on the import order.
 * - Works on a copy outside the reactive proxy with a single assignment at the end (thousands of
 *   individual $state writes would cost too much).
 * - Full quota: the import only lives in memory and the feedback says it will vanish on reload.
 */
export function addImported(
	incoming: Transaction[],
	meta: { ignored: number; errors: string[]; fileName: string; accounts?: string[]; maskedTransfers?: number; knownElsewhere?: number },
	refuse: ReadonlySet<string> = new Set()
): ImportFeedback {
	const fresh: Transaction[] = [];
	let duplicates = 0;
	let enriched = 0;
	let resurrectedBlocked = 0;
	const importedIdx = new Map<string, number>();
	txState.imported.forEach((tx, i) => importedIdx.set(txKey(tx), i));
	const imported = [...txState.imported];
	const planned = importBatch(incoming, imported, meta.knownElsewhere ?? 0);
	const batch = planned.batch;
	const knownElsewhere = planned.knownElsewhere;
	const manualAt = imported.map((tx, i) => ({ tx, i })).filter((x) => x.tx.source === 'manual');
	const matches = pairQuickEntries(manualAt.map((x) => x.tx), batch).filter((m) => !refuse.has(txKey(batch[m.incoming]!)));
	const refusedKeys: string[] = [];
	const replaced = new Set<number>();
	const quickMatches: QuickReplacement[] = [];
	for (const m of matches) {
		const manual = manualAt[m.manual]!.tx;
		const bank = batch[m.incoming]!;
		if (manual.note && !bank.note) batch[m.incoming] = { ...bank, note: manual.note };
		const bankKey = txKey(bank);
		const manualKey = txKey(manual);
		const category = budgetState.overrides[manualKey];
		const byTx = budgetState.subOverrides.byTx;
		const subId = manualKey in byTx ? (byTx[manualKey] ?? null) : undefined;
		const copied = { category: !!category && !(bankKey in budgetState.overrides), sub: subId !== undefined && !(bankKey in byTx) };
		moveTxOverrides(manualKey, bank);
		replaced.add(manualAt[m.manual]!.i);
		const moved = keyMoveListeners.map((fn) => fn(manualKey, bankKey)).some(Boolean);
		quickMatches.push({ manual, bankKey, ...(category ? { category } : {}), ...(subId !== undefined ? { subId } : {}), copied, ...(moved ? { moved } : {}) });
	}
	if (replaced.size) {
		const kept = imported.filter((_, i) => !replaced.has(i));
		imported.length = 0;
		imported.push(...kept);
		importedIdx.clear();
		imported.forEach((tx, i) => importedIdx.set(txKey(tx), i));
	}
	for (const tx of batch) {
		const key = txKey(tx);
		if (deletedSet.has(key)) {
			resurrectedBlocked++;
		} else if (keySet.has(key)) {
			duplicates++;
			const idx = importedIdx.get(key);
			if (idx !== undefined) {
				const kept = imported[idx]!;
				if (!kept.bank_category && (tx.bank_category || tx.bank_subcategory)) {
					imported[idx] = {
						...kept,
						bank_category: tx.bank_category ?? kept.bank_category,
						bank_subcategory: tx.bank_subcategory ?? kept.bank_subcategory
					};
					enriched++;
				}
			}
		} else if (refuse.has(key)) {
			refusedKeys.push(key);
		} else {
			fresh.push(tx);
		}
	}
	txState.imported = [...imported, ...fresh];
	if (refusedKeys.length) {
		txState.deletedKeys = [...txState.deletedKeys, ...refusedKeys].slice(-DELETED_CAP);
		persistDeleted();
	}
	if (quickMatches.length) txState.lastQuickMatches = quickMatches;
	const saved = persistImported();
	const feedback: ImportFeedback = {
		added: fresh.length,
		duplicates,
		enriched,
		ignored: meta.ignored,
		resurrectedBlocked,
		errors: saved ? meta.errors : [...meta.errors, 'Stockage du navigateur plein : cet import n’est PAS enregistré et disparaîtra au rechargement.'],
		fileName: meta.fileName,
		accounts: meta.accounts ?? [],
		...(meta.maskedTransfers !== undefined ? { maskedTransfers: meta.maskedTransfers } : {}),
		...(knownElsewhere ? { knownElsewhere } : {}),
		...(quickMatches.length ? { quickMatched: quickMatches.length } : {}),
		...(refusedKeys.length ? { refused: refusedKeys.length } : {}),
		at: Date.now()
	};
	txState.feedback = feedback;
	return feedback;
}

/**
 * Saves a quick entry (source 'manual'): counted at once in the budget and the balances, replaced by
 * the bank operation when the statement is imported. Returns its key.
 */
export function addQuickEntry(tx: Transaction): string {
	return txKey(addQuickEntries([tx])[0]!);
}

/** The same entries saved again within this delay are a double submission (double click, Enter twice), not a second purchase. */
const DOUBLE_SUBMIT_MS = 1500;
let lastQuickAdd: { sig: string; at: number; entries: Transaction[] } | null = null;

/**
 * Several quick entries in one write (a payment in several times). An entry identical to an
 * operation already there (two coffees the same day) is ranked so both stay, unless it is the same
 * save repeated at once. Returns the entries as stored, in order.
 */
export function addQuickEntries(txs: readonly Transaction[]): Transaction[] {
	const sig = JSON.stringify(txs);
	if (lastQuickAdd && lastQuickAdd.sig === sig && Date.now() - lastQuickAdd.at < DOUBLE_SUBMIT_MS && lastQuickAdd.entries.every((tx) => keySet.has(txKey(tx)))) return lastQuickAdd.entries;
	const taken = new Set([...keySet, ...deletedSet]);
	const entries = txs.map((tx): Transaction => {
		let entry: Transaction = { ...tx, source: 'manual' };
		for (let n = 1; taken.has(txKey(entry)); n++) entry = { ...tx, source: 'manual', dup_index: n };
		taken.add(txKey(entry));
		return entry;
	});
	if (entries.length) {
		txState.imported = [...txState.imported, ...entries];
		persistImported();
	}
	lastQuickAdd = { sig, at: Date.now(), entries };
	return entries;
}

/** Removes a quick entry without a tombstone (undo right after saving: typing it again still works). */
export function removeQuickEntry(key: string): void {
	removeQuickEntries([key]);
}

/** Several quick entries removed in one write. */
export function removeQuickEntries(keys: readonly string[]): void {
	const drop = new Set(keys);
	const next = txState.imported.filter((tx) => !(tx.source === 'manual' && drop.has(txKey(tx))));
	if (next.length === txState.imported.length) return;
	txState.imported = next;
	persistImported();
}

/**
 * Expected instalments whose date is reached (`today` included): the bank debit already imported
 * replaces one when it matches (same pairing as an import, but the label must match too: the whole
 * history holds many debits of the same amount; category handed over); otherwise it is
 * counted from its date like any quick entry, its category following its new key. Returns the old
 * key of each settled instalment → its new key, or null when the bank debit replaced it.
 */
export function settleDueInstalments(today: string): Map<string, string | null> {
	const out = new Map<string, string | null>();
	const due = txState.imported.map((tx, i) => ({ tx, i })).filter((x) => isPlannedInstalment(x.tx) && x.tx.booking_date <= today);
	if (!due.length) return out;
	const bank = allTransactions.filter((tx) => tx.source !== 'manual' && !isPending(tx));
	const label = (tx: Transaction) => tx.remittance_information.join(' ');
	const paired = new Map(
		matchQuickEntries(due.map((x) => x.tx), bank, (tx) => !!tx.quick_keep)
			.filter((m) => labelsMatch(label(due[m.manual]!.tx), label(bank[m.incoming]!)))
			.map((m) => [m.manual, bank[m.incoming]!])
	);
	const next = [...txState.imported];
	const drop = new Set<number>();
	due.forEach(({ tx, i }, j) => {
		const key = txKey(tx);
		const debit = paired.get(j);
		if (debit) {
			moveTxOverrides(key, debit);
			drop.add(i);
			out.set(key, null);
			return;
		}
		const counted: Transaction = { ...tx, value_date: tx.booking_date };
		moveTxOverrides(key, counted);
		next[i] = counted;
		out.set(key, txKey(counted));
	});
	txState.imported = next.filter((_, i) => !drop.has(i));
	persistImported();
	return out;
}

const keyMoveListeners: ((from: string, to: string) => boolean)[] = [];

/**
 * Lets state kept by operation key follow a quick entry replaced by its bank operation at import,
 * and back on undo when it moved (the listener returns whether it did).
 */
export function onQuickEntryReplaced(fn: (from: string, to: string) => boolean): void {
	keyMoveListeners.push(fn);
}

/**
 * Undoes the pairings of the latest import: the quick entries come back, flagged never to be paired
 * again, with their category and subcategory; the bank operations stay and lose what was copied onto
 * them.
 */
export function undoQuickMatches(): number {
	const list = txState.lastQuickMatches;
	if (!list.length) return 0;
	const back = list.map((m) => ({ ...m.manual, quick_keep: true }));
	txState.imported = [...txState.imported, ...back];
	for (const m of list) {
		const key = txKey({ ...m.manual, quick_keep: true });
		if (m.category) setOverride(key, m.category);
		if (m.copied?.category) clearOverride(m.bankKey);
		if (m.subId !== undefined) restoreSubOverrides({ [key]: m.subId, ...(m.copied?.sub ? { [m.bankKey]: undefined } : {}) });
		if (m.moved) for (const fn of keyMoveListeners) fn(m.bankKey, key);
	}
	txState.lastQuickMatches = [];
	persistImported();
	return back.length;
}

/** Updates an imported transaction (note, tags…) by key; false if the key is not an imported one. */
export function updateImported(key: string, patch: Partial<Pick<Transaction, 'note' | 'tags' | 'checked'>>): boolean {
	const idx = txState.imported.findIndex((tx) => txKey(tx) === key);
	if (idx === -1) return false;
	const next = [...txState.imported];
	next[idx] = { ...next[idx]!, ...patch };
	txState.imported = next;
	persistImported();
	return true;
}

/**
 * Batch update of imported transactions (tags, notes…): one pass and one write instead of one
 * updateImported per operation. Returns the number of operations changed (keys outside the
 * imported ones, demo: ignored; with `toutOuRien`, a single unknown key cancels everything and
 * returns 0).
 */
export function updateImportedMany(
	patches: ReadonlyMap<string, Partial<Pick<Transaction, 'note' | 'tags' | 'checked'>>>,
	options: { toutOuRien?: boolean } = {}
): number {
	if (patches.size === 0) return 0;
	let changed = 0;
	const next = txState.imported.map((tx) => {
		const patch = patches.get(txKey(tx));
		if (!patch) return tx;
		changed++;
		return { ...tx, ...patch };
	});
	if (changed === 0 || (options.toutOuRien && changed !== patches.size)) return 0;
	txState.imported = next;
	persistImported();
	return changed;
}

/**
 * Deletes transactions: removes the matching imported ones and adds their keys to the tombstones
 * (cap 5000, FIFO). Returns a copy for the in-memory undo.
 */
export function deleteTransactions(keys: string[]): { backup: Transaction[] } {
	const keyList = [...new Set(keys)];
	const wanted = new Set(keyList);
	const backup = allTransactions.filter((tx) => wanted.has(txKey(tx)));
	txState.imported = txState.imported.filter((tx) => !wanted.has(txKey(tx)));
	persistImported();
	const merged = [...txState.deletedKeys.filter((k) => !wanted.has(k)), ...keyList];
	txState.deletedKeys = merged.slice(-DELETED_CAP);
	persistDeleted();
	return { backup };
}

/**
 * Undoes a deletion: removes the keys from the tombstones and puts the saved transactions
 * (demo excluded) back into the imported ones, deduplicated by key.
 */
export function restoreTransactions(backup: Transaction[], keys: string[]): void {
	const wanted = new Set(keys);
	txState.deletedKeys = txState.deletedKeys.filter((k) => !wanted.has(k));
	persistDeleted();
	const existing = new Set(txState.imported.map((tx) => txKey(tx)));
	const back = backup.filter((tx) => tx.source !== 'demo' && wanted.has(txKey(tx)) && !existing.has(txKey(tx)));
	if (back.length > 0) {
		txState.imported = [...txState.imported, ...back];
		persistImported();
	}
}

/** Clears the tombstones: deleted operations become importable again. */
export function resetDeletedTombstones(): number {
	const count = txState.deletedKeys.length;
	txState.deletedKeys = [];
	persistDeleted();
	return count;
}

/**
 * Purges the imported transactions (demo kept, tombstones NOT cleared; unavailable storage is
 * ignored). Returns the removed list: the caller offers 'Annuler' (restoreImported).
 */
export function resetImported(): Transaction[] {
	const removed = txState.imported;
	txState.imported = [];
	txState.feedback = null;
	if (canStore) {
		try {
			localStorage.removeItem(IMPORTED_KEY);
		} catch {
		}
	}
	return removed;
}

/** Undoes resetImported: puts the removed list back (before any newer imported transaction). */
export function restoreImported(list: Transaction[]): void {
	if (list.length === 0) return;
	txState.imported = [...list, ...txState.imported];
	persistImported();
}
