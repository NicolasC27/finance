import { undoable } from './undo.svelte';
import type { CategoryId, Transaction } from './types';
import { categorize, txKey } from './categories';
import { subcategorize } from './subcategories';
import { isPending, signedAmount } from './data';
import { merchantLabel } from './merchant';
import { cleanLabel } from './format';
import { persistJson } from './storage';
import { budgetState, setOverride } from './budget.svelte';
import { getMerchantCategoryMap, getTransactions, onQuickEntryReplaced } from './store.svelte';
import { getPortageEntries, getVoucherCostRatio, portageState } from './portage.svelte';
import { addCashSpend, getCashEntries } from './wallet.svelte';
import { autoClaims, creditsOf, isOpen, linkHandTransfers, matchRefunds, transferFor, readClaim, totalOwed, type ClaimStatus, type Credit, type HandPayment, type RefundClaim, type RefundMode, type RefundSource } from './refunds';
import { byCategory, settleOldestFirst, tabLines, type TabLine } from './peopleTab';
import { todayIso } from './rangeCalendar';
import { shareBudget, type MoneyIn, type SpendInfo } from './shareBudget';
import { isWawashiCredit, wawashiBudget, type WawashiBankCredit, type WawashiSpend } from './wawashi';

/**
 * Expected refunds, app side (`budget:refunds`): claims typed by hand, automatic ones dismissed or
 * closed, delay before an alert; statuses recomputed from the operations; credits that refund an
 * expense are moved once into the expense's category so the budget counts the net expense.
 */

const KEY = 'budget:refunds';

interface StoredRefunds {
	claims: RefundClaim[];
	dismissed: string[];
	closed: string[];
	/** Credits already moved into their expense's category (never moved again). */
	netted: string[];
	dueDays: number;
}

function load(): StoredRefunds {
	const empty: StoredRefunds = { claims: [], dismissed: [], closed: [], netted: [], dueDays: 15 };
	if (typeof localStorage === 'undefined') return empty;
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<StoredRefunds> | null;
		if (!v || typeof v !== 'object') return empty;
		const list = (x: unknown) => (Array.isArray(x) ? x.filter((k): k is string => typeof k === 'string') : []);
		return {
			claims: Array.isArray(v.claims) ? v.claims.filter((c) => c && typeof c.expenseKey === 'string' && typeof c.expected === 'number').map(readClaim) : [],
			dismissed: list(v.dismissed),
			closed: list(v.closed),
			netted: list(v.netted),
			dueDays: typeof v.dueDays === 'number' && v.dueDays >= 1 && v.dueDays <= 365 ? v.dueDays : 15
		};
	} catch {
		return empty;
	}
}

export const refundsState = $state(load());

/** Operation whose « Pour qui ? » form is open in its detail (the row's right-click menu opens it), with the person picked there. */
export const shareUi = $state<{ key: string | null; person?: string }>({ key: null });

undoable(KEY, () => Object.assign(refundsState, load()));

function persist(): void {
	persistJson(KEY, refundsState);
}

const today = () => todayIso();
const labelOf = (tx: Transaction) => merchantLabel(tx.remittance_information) || cleanLabel(tx.remittance_information);

/** Names of the user's mutuelle(s), read from their direct debits (subcategory « mutuelle »). */
const mutuelleNames = $derived.by(() => {
	const mm = getMerchantCategoryMap();
	const names = new Set<string>();
	for (const tx of getTransactions()) if (signedAmount(tx) < 0 && subcategorize(tx, budgetState.overrides, undefined, mm) === 'mutuelle') names.add(labelOf(tx));
	return [...names];
});

/** Every claim: typed by hand (while their operation exists), plus automatic ones (health visits, advances) not dismissed. */
const claims = $derived.by((): RefundClaim[] => {
	const mm = getMerchantCategoryMap();
	const present = new Set([...getTransactions(), ...getPortageEntries(), ...getCashEntries()].map(txKey));
	const cashKeys = new Set(getCashEntries().map(txKey));
	const withCash = (c: RefundClaim): RefundClaim => {
		if (!c.paid?.some((p) => p.cash && !cashKeys.has(p.key))) return c;
		const paid = c.paid.filter((p) => !p.cash || cashKeys.has(p.key));
		const { paid: _, ...rest } = c;
		return paid.length ? { ...rest, paid } : rest;
	};
	const manual = new Map(refundsState.claims.filter((c) => present.has(c.expenseKey)).map((c) => [c.expenseKey, withCash(c)]));
	const expenses = getTransactions()
		.filter((tx) => signedAmount(tx) < 0 && tx.booking_date)
		.map((tx) => ({ key: txKey(tx), date: tx.booking_date, amount: -signedAmount(tx), label: labelOf(tx), categoryId: categorize(tx, budgetState.overrides, undefined, mm), subId: subcategorize(tx, budgetState.overrides, undefined, mm) }));
	const auto = autoClaims(expenses, today()).filter((c) => !manual.has(c.expenseKey) && !refundsState.dismissed.includes(c.expenseKey));
	const closed = new Set(refundsState.closed);
	return [...manual.values(), ...auto].map((c) => (closed.has(c.expenseKey) ? { ...c, closed: true } : c));
});

const credits = $derived(creditsOf(getTransactions(), txKey, signedAmount));
const statuses = $derived(matchRefunds(linkHandTransfers(claims, credits), credits, today(), refundsState.dueDays, mutuelleNames));
const byExpense = $derived(new Map(statuses.map((s) => [s.claim.expenseKey, s])));
const byCredit = $derived.by(() => {
	const m = new Map<string, ClaimStatus[]>();
	for (const s of statuses) for (const p of s.payments) m.set(p.key, [...(m.get(p.key) ?? []), s]);
	return m;
});

/** Spends behind the claims and money behind their payments, as they are now. */
const shareSources = $derived.by(() => {
	const wanted = new Set<string>();
	for (const s of statuses) {
		wanted.add(s.claim.expenseKey);
		for (const p of s.payments) wanted.add(p.key);
	}
	const mm = getMerchantCategoryMap();
	const spends = new Map<string, SpendInfo>();
	const money = new Map<string, MoneyIn>();
	for (const tx of [...getTransactions(), ...getPortageEntries(), ...getCashEntries()]) {
		const key = txKey(tx);
		if (!wanted.has(key)) continue;
		const categoryId = categorize(tx, budgetState.overrides, undefined, mm);
		const label = tx.source === 'portage' ? (tx.remittance_information[0] ?? '').replace(/^Payé en [^:]+: /, '') : labelOf(tx);
		const amount = signedAmount(tx);
		if (amount < 0) spends.set(key, { label, categoryId });
		else if (tx.source !== 'portage' && tx.booking_date) money.set(key, { date: tx.booking_date, amount: Math.round(amount * 100) / 100, categoryId, label });
	}
	return { spends, money };
});

/** Budget effect of spends for someone: lines (my part only, resale discount) and operations left out. */
const shareEffect = $derived(shareBudget(statuses, (k) => shareSources.spends.get(k), (k) => shareSources.money.get(k), getVoucherCostRatio()));

/** Wawashi refunds (#267): each bank credit split into the categories of the spends it pays back. */
const wawashiEffect = $derived.by(() => {
	const sync = portageState.data.wawashi;
	if (!sync) return wawashiBudget(undefined, [], []);
	const mm = getMerchantCategoryMap();
	const amounts = new Set(sync.claims.map((c) => c.amount.toFixed(2)));
	const credits: WawashiBankCredit[] = [];
	const spends: WawashiSpend[] = [];
	for (const tx of getTransactions()) {
		if (isPending(tx) || !tx.booking_date) continue;
		const amount = Math.round(signedAmount(tx) * 100) / 100;
		if (amount > 0 && isWawashiCredit(tx.remittance_information.join(' '))) credits.push({ key: txKey(tx), date: tx.booking_date, amount, label: labelOf(tx), categoryId: categorize(tx, budgetState.overrides, undefined, mm) });
		else if (amount < 0 && amounts.has((-amount).toFixed(2))) spends.push({ key: txKey(tx), date: tx.booking_date, amount: -amount, categoryId: categorize(tx, budgetState.overrides, undefined, mm) });
	}
	credits.sort((a, b) => a.date.localeCompare(b.date));
	return wawashiBudget(sync, credits, spends);
});

/** Computed lines of the ardoise (friend's part, resale discount, forgiven rest) and of the Wawashi refunds, budget only. */
export function getShareLines(): Transaction[] {
	return wawashiEffect.lines.length ? [...shareEffect.lines, ...wawashiEffect.lines] : shareEffect.lines;
}

/** Why an operation is out of the budget: a spend for someone (resold vouchers, money given back already counted) or a Wawashi refund split into its spends. */
export function shareExclusion(key: string): string | undefined {
	return shareEffect.excluded.get(key) ?? wawashiEffect.excluded.get(key);
}

export function getRefundStatuses(): ClaimStatus[] {
	return statuses;
}

/** Claim of an expense operation, if any. */
export function refundOf(expenseKey: string): ClaimStatus | undefined {
	return byExpense.get(expenseKey);
}

/** Claims an incoming credit pays back (one transfer can refund several expenses). */
export function refundedBy(creditKey: string): ClaimStatus[] {
	return byCredit.get(creditKey) ?? [];
}

export function getTotalOwed(): number {
	return totalOwed(statuses);
}

/** Where each spend with a claim was paid: culture vouchers or Swile (portage entries), the cash wallet, else the card. */
const origins = $derived.by(() => {
	const m = new Map<string, 'cheques' | 'liquide'>();
	for (const tx of getPortageEntries()) m.set(txKey(tx), 'cheques');
	for (const tx of getCashEntries()) m.set(txKey(tx), 'liquide');
	return m;
});

const tab = $derived(tabLines(statuses, (key) => origins.get(key) ?? 'carte'));

/** « Ardoise »: what each person still owes across all their spends, the largest debt first. */
export function getTab(): TabLine[] {
	return tab;
}

/**
 * Marks an expense « to be refunded » (or updates its claim). For a person: how they pay back
 * (`mode`) and, on a shared spend, their part in € (`share`). Money already noted by hand stays.
 */
export function addClaim(tx: Transaction, c: { source: RefundSource; who: string; expected: number; shared?: boolean; share?: number; mode?: RefundMode; resale?: boolean; sold?: number }): void {
	const who = c.who.trim() || (c.source === 'sante' ? 'Sécu + mutuelle' : labelOf(tx));
	const key = txKey(tx);
	const person = c.source === 'personne';
	const paid = refundsState.claims.find((x) => x.expenseKey === key)?.paid;
	putClaim({
		expenseKey: key,
		source: c.source,
		who,
		expected: c.expected,
		date: tx.booking_date,
		categoryId: categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap()),
		auto: false,
		...(c.shared && person ? { shared: true } : {}),
		...(c.shared && person && c.share !== undefined ? { share: Math.round(c.share * 100) / 100 } : {}),
		...(person && c.mode && c.mode !== 'virement' ? { mode: c.mode } : {}),
		...(c.resale && c.shared && person && c.share !== undefined ? { resale: true as const } : {}),
		...(c.resale && c.shared && person && c.share !== undefined && c.sold !== undefined && c.sold < c.expected ? { sold: Math.round(c.sold * 100) / 100 } : {}),
		...(paid?.length ? { paid } : {})
	});
}

/**
 * Money a person gave back (`amount` €), spread over the given open claims the oldest first. In
 * cash (`how` 'liquide') it goes into the wallet as cash received, one entry per category of the
 * spends it pays back so each nets its own spend; by transfer it is only noted. Returns the claims
 * settled in full and what was given beyond what was owed.
 */
export function settleClaims(open: readonly ClaimStatus[], amount: number, how: 'liquide' | 'virement', date: string = today()): { settled: number; left: number; credit?: Credit; undo: () => void } {
	const { parts, left } = settleOldestFirst(open, amount);
	if (!parts.length) return { settled: 0, left, undo: () => undefined };
	const who = open[0]!.claim.who;
	const keyByCategory = new Map<string, string>();
	const cashUndos: (() => void)[] = [];
	if (how === 'liquide') {
		for (const g of byCategory(parts)) {
			const cash = addCashSpend({ date, label: who, amount: g.amount, categoryId: g.categoryId, credit: true });
			keyByCategory.set(g.categoryId, cash.key);
			cashUndos.push(cash.undo);
		}
	}
	const credit = how === 'virement' ? transferGivenBack(who, r2(amount - left), oldestDate(open, parts)) : null;
	const handKey = credit?.key ?? `main:${date}:${Date.now().toString(36)}`;
	const payment = (p: (typeof parts)[number]): HandPayment => (how === 'liquide' ? { key: keyByCategory.get(p.categoryId) ?? handKey, date, amount: p.amount, cash: true } : { key: handKey, date: credit?.date ?? date, amount: p.amount });
	const byKey = new Map(parts.map((p) => [p.expenseKey, p]));
	const known = new Set(refundsState.claims.map((c) => c.expenseKey));
	const before = new Map(refundsState.claims.filter((c) => byKey.has(c.expenseKey)).map((c) => [c.expenseKey, c]));
	const autoOnes = open.filter((s) => byKey.has(s.claim.expenseKey) && !known.has(s.claim.expenseKey)).map((s) => ({ ...s.claim, auto: false }));
	refundsState.claims = [...refundsState.claims, ...autoOnes].map((c) => {
		const p = byKey.get(c.expenseKey);
		return p ? { ...c, paid: [...(c.paid ?? []), payment(p)] } : c;
	});
	persist();
	const settled = parts.filter((p) => {
		const s = open.find((x) => x.claim.expenseKey === p.expenseKey);
		return s && p.amount >= s.remaining - 0.005;
	}).length;
	const undo = () => {
		refundsState.claims = refundsState.claims.flatMap((c) => (!byKey.has(c.expenseKey) ? [c] : before.has(c.expenseKey) ? [before.get(c.expenseKey)!] : []));
		persist();
		for (const u of cashUndos) u();
	};
	return { settled, left, ...(credit ? { credit } : {}), undo };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

function oldestDate(open: readonly ClaimStatus[], parts: readonly { expenseKey: string }[]): string {
	const keys = new Set(parts.map((p) => p.expenseKey));
	return open.filter((s) => keys.has(s.claim.expenseKey)).reduce((min, s) => (s.claim.date < min ? s.claim.date : min), '9999-12-31');
}

/** Bank credit a transfer of `amount` € given back by `who` (noted today, for spends since `since`) most likely is: null when none or several fit. */
export function transferGivenBack(who: string, amount: number, since: string): Credit | null {
	const taken = new Set<string>();
	for (const s of statuses) for (const p of s.payments) taken.add(p.key);
	return transferFor({ amount, noted: today(), who, since }, credits, taken);
}

/** Spend shared with someone who pays back their share (quick entry « pour Léa »). */
export function addSharedClaim(c: { expenseKey: string; who: string; expected: number; date: string; categoryId: CategoryId }): void {
	putClaim({ ...c, who: c.who.trim(), source: 'personne', auto: false, shared: true });
}

/** Has this operation a claim typed by hand? */
export function hasClaim(expenseKey: string): boolean {
	return refundsState.claims.some((c) => c.expenseKey === expenseKey);
}

function putClaim(claim: RefundClaim): void {
	const key = claim.expenseKey;
	refundsState.claims = [...refundsState.claims.filter((x) => x.expenseKey !== key), { ...claim, expected: Math.round(claim.expected * 100) / 100 }];
	refundsState.dismissed = refundsState.dismissed.filter((k) => k !== key);
	refundsState.closed = refundsState.closed.filter((k) => k !== key);
	persist();
}

/** Forgets the claim of an expense without dismissing it (undo of the entry that held it). */
export function dropClaim(expenseKey: string): void {
	refundsState.claims = refundsState.claims.filter((x) => x.expenseKey !== expenseKey);
	refundsState.closed = refundsState.closed.filter((k) => k !== expenseKey);
	persist();
}

/**
 * A claim follows its operation when the key changes (quick entry replaced by the bank operation at
 * import, or back on undo; identical voucher spends renumbered). A claim already on `to` wins.
 * Returns whether a claim moved.
 */
export function moveClaim(from: string, to: string): boolean {
	if (from === to || !hasClaim(from) || hasClaim(to)) return false;
	refundsState.claims = refundsState.claims.map((c) => (c.expenseKey === from ? { ...c, expenseKey: to } : c));
	refundsState.closed = refundsState.closed.map((k) => (k === from ? to : k));
	persist();
	return true;
}
onQuickEntryReplaced(moveClaim);

/** People already named in a shared spend: a lowercase « pour léa » is then understood. */
export function knownPeople(): string[] {
	return [...new Set(refundsState.claims.filter((c) => c.shared).map((c) => c.who))];
}

/** Nothing to expect for this expense (an automatic claim stays dismissed). */
export function removeClaim(expenseKey: string): void {
	refundsState.claims = refundsState.claims.filter((x) => x.expenseKey !== expenseKey);
	if (!refundsState.dismissed.includes(expenseKey)) refundsState.dismissed = [...refundsState.dismissed, expenseKey];
	persist();
}

/**
 * « On est quittes »: what a person still owes on these claims will not come; on spends counted at
 * my part only, it becomes my expense. Returns what was forgiven and how to undo it.
 */
export function settleUp(open: readonly ClaimStatus[]): { forgiven: number; undo: () => void } {
	const keys = open.filter(isOpen).map((s) => s.claim.expenseKey);
	const forgiven = Math.round(open.filter(isOpen).reduce((sum, s) => sum + s.remaining, 0) * 100) / 100;
	const before = refundsState.closed;
	refundsState.closed = [...new Set([...before, ...keys])];
	persist();
	return {
		forgiven,
		undo: () => {
			refundsState.closed = refundsState.closed.filter((k) => before.includes(k) || !keys.includes(k));
			persist();
		}
	};
}

/** Closes a claim by hand (what is missing will not come), or reopens it. */
export function setClaimClosed(expenseKey: string, closed: boolean): void {
	refundsState.closed = closed ? [...new Set([...refundsState.closed, expenseKey])] : refundsState.closed.filter((k) => k !== expenseKey);
	persist();
}

export function setDueDays(days: number): void {
	if (!(days >= 1 && days <= 365)) return;
	refundsState.dueDays = Math.round(days);
	persist();
}

/**
 * Moves each refund credit once into the category of the expense it pays back (Sécu refund →
 * Santé), so the budget shows the net expense; a later manual change of the credit is kept. Money
 * given back on a spend counted at my part only (or on resold vouchers) is left out of the budget
 * instead (shareBudget), never moved.
 */
export function syncRefundCategories(): void {
	const mm = getMerchantCategoryMap();
	const byKey = new Map(getTransactions().map((tx) => [txKey(tx), tx]));
	const done = new Set(refundsState.netted);
	const fresh: string[] = [];
	for (const s of statuses) {
		for (const p of s.payments) {
			if (done.has(p.key) || shareEffect.excluded.has(p.key)) continue;
			const tx = byKey.get(p.key);
			if (!tx) continue;
			const target: CategoryId = s.claim.categoryId;
			if (categorize(tx, budgetState.overrides, undefined, mm) !== target) setOverride(p.key, target);
			done.add(p.key);
			fresh.push(p.key);
		}
	}
	if (fresh.length) {
		refundsState.netted = [...refundsState.netted, ...fresh].slice(-2000);
		persist();
	}
}
