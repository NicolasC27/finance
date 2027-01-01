import { isPending, signedAmount } from './data';
import { isImplicitDemo } from './accountBalances';
import { normalizeLabel, referencePrefix, type RecurringItem } from './forecast';
import { isBankTx } from './scope';
import type { Transaction } from './types';

/**
 * Pure helpers of the Transactions page (#321–#326): end-of-day balances, recurring marks, folds of
 * repeated purchases, the search digest, operations unseen at the last visit and the month
 * comparison of « Ce qui change ».
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const dayOfMonth = (iso: string) => Number(iso.slice(8, 10));

// ---------- #321 End-of-day balance ----------

/**
 * Balance of one bank account at the end of each day it has operations: the anchored current
 * balance minus the operations booked after that day (pending ones never count, like the balance).
 */
export function dayEndBalances(txs: readonly Transaction[], accountId: string, balance: number): Map<string, number> {
	const byDay = new Map<string, number>();
	for (const tx of txs) {
		if ((tx.account ?? 'cm') !== accountId || isPending(tx) || !isBankTx(tx) || isImplicitDemo(tx)) continue;
		byDay.set(tx.booking_date, (byDay.get(tx.booking_date) ?? 0) + signedAmount(tx));
	}
	const out = new Map<string, number>();
	let running = balance;
	for (const day of [...byDay.keys()].sort().reverse()) {
		out.set(day, r2(running));
		running -= byDay.get(day)!;
	}
	return out;
}

// ---------- #322 Recurring mark ----------

/** Days a price change stays highlighted. */
export const RECENT_STEP_DAYS = 90;

/** Active fixed series by key, to find the series of a row. */
export function recurringIndex(items: readonly RecurringItem[]): Map<string, RecurringItem> {
	return new Map(items.filter((i) => i.active).map((i) => [i.key, i]));
}

/** Series a row belongs to (the key with its reference family first, as detectRecurring splits them). */
export function recurringOf(tx: Transaction, index: ReadonlyMap<string, RecurringItem>): RecurringItem | undefined {
	if (tx.credit_debit_indicator !== 'DBIT' || !index.size) return undefined;
	const key = normalizeLabel(tx);
	if (!key) return undefined;
	const prefix = referencePrefix(tx);
	return (prefix ? index.get(`${key} ${prefix}`) : undefined) ?? index.get(key);
}

/** Price change of a series still recent on `today`. */
export function recentStep(item: RecurringItem, today: string): boolean {
	if (!item.priceStep) return false;
	return (Date.parse(`${today}T12:00:00Z`) - Date.parse(`${item.priceStep.since}T12:00:00Z`)) / 86_400_000 <= RECENT_STEP_DAYS;
}

// ---------- #323 Folds of repeated purchases ----------

export interface MerchantFold {
	key: string;
	/** Row standing for the fold: the latest one. */
	rep: Transaction;
	count: number;
	/** Signed total (negative: spending). */
	total: number;
}

/** Folds of a merchant seen at least `min` times among the eligible rows, each row mapped to its fold. */
export function merchantFolds(rows: readonly Transaction[], keyOf: (tx: Transaction) => string, eligible: (tx: Transaction) => boolean, min = 3): Map<Transaction, MerchantFold> {
	const groups = new Map<string, Transaction[]>();
	for (const tx of rows) {
		if (!eligible(tx)) continue;
		const key = keyOf(tx);
		if (!key) continue;
		groups.set(key, [...(groups.get(key) ?? []), tx]);
	}
	const byTx = new Map<Transaction, MerchantFold>();
	for (const [key, list] of groups) {
		if (list.length < min) continue;
		const rep = list.reduce((a, b) => (b.booking_date > a.booking_date ? b : a));
		const fold: MerchantFold = { key, rep, count: list.length, total: r2(list.reduce((a, t) => a + signedAmount(t), 0)) };
		for (const tx of list) byTx.set(tx, fold);
	}
	return byTx;
}

/** Rows once folded: a closed fold keeps only its latest row. */
export function foldedRows(rows: readonly Transaction[], byTx: ReadonlyMap<Transaction, MerchantFold>, open: ReadonlySet<string>): Transaction[] {
	return rows.filter((tx) => {
		const fold = byTx.get(tx);
		return !fold || fold.rep === tx || open.has(fold.key);
	});
}

// ---------- #325 Search digest ----------

export interface SearchDigest {
	count: number;
	/** Signed net of the counted rows. */
	net: number;
	/** Spending of the counted rows (positive). */
	spend: number;
	/** Calendar months from the first to the last spend, empty months included. */
	months: number;
	perMonth: number;
	biggest: { amount: number; date: string } | null;
	/** Latest booking date of the counted rows. */
	last: string | null;
}

const monthIndex = (iso: string) => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;

export function searchDigest(txs: readonly Transaction[], counted: (tx: Transaction) => boolean): SearchDigest {
	let net = 0;
	let spend = 0;
	let first = '';
	let lastSpend = '';
	let last: string | null = null;
	let biggest: SearchDigest['biggest'] = null;
	for (const tx of txs) {
		if (!counted(tx)) continue;
		const a = signedAmount(tx);
		net += a;
		if (!last || tx.booking_date > last) last = tx.booking_date;
		if (a >= 0) continue;
		spend -= a;
		if (!first || tx.booking_date < first) first = tx.booking_date;
		if (tx.booking_date > lastSpend) lastSpend = tx.booking_date;
		if (!biggest || -a > biggest.amount) biggest = { amount: r2(-a), date: tx.booking_date };
	}
	const months = first ? monthIndex(lastSpend) - monthIndex(first) + 1 : 0;
	return { count: txs.length, net: r2(net), spend: r2(spend), months, perMonth: months ? r2(spend / months) : 0, biggest, last };
}

// ---------- #324 Operations unseen at the last visit ----------

/** Short hash of a row key (FNV-1a, base 36): the seen set stays small with the data. */
export function keyHash(key: string): string {
	let h = 0x811c9dc5;
	for (let i = 0; i < key.length; i++) {
		h ^= key.charCodeAt(i);
		h = Math.imul(h, 0x01000193);
	}
	return (h >>> 0).toString(36);
}

/** Keys missing from the seen set; none when nothing was ever seen (first visit). */
export function unseenKeys(keys: Iterable<string>, seen: ReadonlySet<string> | null): Set<string> {
	const out = new Set<string>();
	if (!seen) return out;
	for (const k of keys) if (!seen.has(keyHash(k))) out.add(k);
	return out;
}

// ---------- #326 « Ce qui change » ----------

export interface MerchantChange {
	key: string;
	tx: Transaction;
	/** Spending of the month (positive). */
	amount: number;
	/** Spending of the compared month (positive). */
	previous: number;
}

export interface MonthChanges {
	month: string;
	previousMonth: string;
	/** Day the comparison stops at in both months (current month), null for whole months. */
	upTo: number | null;
	spend: number;
	previousSpend: number;
	fresh: MerchantChange[];
	up: MerchantChange[];
	gone: MerchantChange[];
}

/** A rise worth showing: at least this many euros and this share of the previous month. */
export const UP_MIN = { euros: 20, share: 0.25 } as const;
/** Bank days given to a usual merchant before it counts as gone this month. */
const GONE_GRACE_DAYS = 3;

export function shiftMonth(month: string, k: number): string {
	const i = monthIndex(`${month}-01`) + k;
	return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`;
}

/**
 * Merchants of `month` against the previous month: the new ones (never seen before the month), those
 * spending more (UP_MIN) and the usual ones gone (seen in 2 of the 3 months before, none this month).
 * The current month is compared up to today's day in both months, and a usual merchant counts as
 * gone only once its day of last time has passed.
 */
export function monthChanges(txs: readonly Transaction[], month: string, today: string, keyOf: (tx: Transaction) => string, counted: (tx: Transaction) => boolean): MonthChanges {
	const previousMonth = shiftMonth(month, -1);
	const upTo = today.slice(0, 7) === month ? dayOfMonth(today) : null;
	const window = new Set([month, previousMonth, shiftMonth(month, -2), shiftMonth(month, -3)]);
	const firstSeen = new Map<string, string>();
	const spendOf = new Map<string, Map<string, number>>();
	const lastTx = new Map<string, Map<string, Transaction>>();
	/** Previous months (whole) with spending, per merchant: who is usual. */
	const present = new Map<string, Set<string>>();
	let spend = 0;
	let previousSpend = 0;
	for (const tx of txs) {
		if (isPending(tx)) continue;
		const key = keyOf(tx);
		if (!key) continue;
		const day = tx.booking_date;
		if (!firstSeen.has(key) || day < firstSeen.get(key)!) firstSeen.set(key, day);
		const m = day.slice(0, 7);
		if (!window.has(m) || !counted(tx)) continue;
		if (m !== month && signedAmount(tx) < 0) present.set(key, (present.get(key) ?? new Set<string>()).add(m));
		if (upTo !== null && (m === month || m === previousMonth) && dayOfMonth(day) > upTo) {
			if (m === previousMonth) {
				const seen = lastTx.get(key) ?? new Map<string, Transaction>();
				if (!seen.get(m) || day > seen.get(m)!.booking_date) seen.set(m, tx);
				lastTx.set(key, seen);
			}
			continue;
		}
		const a = -signedAmount(tx);
		const months = spendOf.get(key) ?? new Map<string, number>();
		months.set(m, (months.get(m) ?? 0) + a);
		spendOf.set(key, months);
		const seen = lastTx.get(key) ?? new Map<string, Transaction>();
		if (!seen.get(m) || day > seen.get(m)!.booking_date) seen.set(m, tx);
		lastTx.set(key, seen);
		if (m === month) spend += a;
		else if (m === previousMonth) previousSpend += a;
	}
	const fresh: MerchantChange[] = [];
	const up: MerchantChange[] = [];
	const gone: MerchantChange[] = [];
	const before = [previousMonth, shiftMonth(month, -2), shiftMonth(month, -3)];
	for (const key of new Set([...spendOf.keys(), ...present.keys()])) {
		const months = spendOf.get(key) ?? new Map<string, number>();
		const amount = r2(months.get(month) ?? 0);
		const previous = r2(months.get(previousMonth) ?? 0);
		const seen = lastTx.get(key) ?? new Map<string, Transaction>();
		if (amount > 0) {
			const tx = seen.get(month)!;
			if (firstSeen.get(key)! >= `${month}-01`) fresh.push({ key, tx, amount, previous: 0 });
			else if (previous > 0 && amount - previous >= UP_MIN.euros && amount - previous >= previous * UP_MIN.share) up.push({ key, tx, amount, previous });
			continue;
		}
		if (months.has(month) || (present.get(key)?.size ?? 0) < 2) continue;
		const lastMonth = before.find((m) => seen.has(m));
		if (!lastMonth) continue;
		const tx = seen.get(lastMonth)!;
		if (upTo !== null && dayOfMonth(tx.booking_date) + GONE_GRACE_DAYS >= upTo) continue;
		gone.push({ key, tx, amount: 0, previous: r2(-signedAmount(tx)) });
	}
	fresh.sort((a, b) => b.amount - a.amount);
	up.sort((a, b) => b.amount - b.previous - (a.amount - a.previous));
	gone.sort((a, b) => b.previous - a.previous);
	return { month, previousMonth, upTo, spend: r2(spend), previousSpend: r2(previousSpend), fresh, up, gone };
}

// ---------- #332 Suspected duplicates ----------

/** Smallest debit worth flagging, and the days two copies may be apart. */
export const DUPLICATE = { minAmount: 5, days: 2 } as const;

/** Id of a pair, whatever its order. */
export const pairId = (a: string, b: string): string => (a < b ? `${a}+${b}` : `${b}+${a}`);

/**
 * Debits that look taken twice: same account, merchant and amount (DUPLICATE.minAmount and up),
 * booked at most DUPLICATE.days apart; each row in one pair at most, pairs said normal left out.
 * Every row of a pair maps to the other.
 */
export function suspectDuplicates(txs: readonly Transaction[], keyOf: (tx: Transaction) => string, idOf: (tx: Transaction) => string, dismissed: ReadonlySet<string>): Map<Transaction, Transaction> {
	const groups = new Map<string, Transaction[]>();
	for (const tx of txs) {
		if (tx.credit_debit_indicator !== 'DBIT' || isPending(tx) || tx.source === 'portage' || tx.source === 'cash') continue;
		const amount = -signedAmount(tx);
		const merchant = keyOf(tx);
		if (amount < DUPLICATE.minAmount || !merchant) continue;
		const g = `${tx.account ?? 'cm'}|${merchant}|${Math.round(amount * 100)}`;
		groups.set(g, [...(groups.get(g) ?? []), tx]);
	}
	const out = new Map<Transaction, Transaction>();
	for (const list of groups.values()) {
		if (list.length < 2) continue;
		list.sort((a, b) => a.booking_date.localeCompare(b.booking_date));
		for (let i = 0; i + 1 < list.length; i++) {
			const a = list[i]!;
			const b = list[i + 1]!;
			if (out.has(a)) continue;
			const gap = (Date.parse(`${b.booking_date}T12:00:00Z`) - Date.parse(`${a.booking_date}T12:00:00Z`)) / 86_400_000;
			if (gap > DUPLICATE.days || dismissed.has(pairId(idOf(a), idOf(b)))) continue;
			out.set(a, b);
			out.set(b, a);
		}
	}
	return out;
}

// ---------- #333 Merchant table ----------

export interface MerchantRow {
	key: string;
	/** Latest operation: label, mark and category of the line. */
	tx: Transaction;
	/** Counted debits. */
	count: number;
	/** Spending, refunds deducted (positive). */
	spend: number;
	average: number;
	last: string;
	/** Spending of the 12 months up to `today`'s, oldest first. */
	months: number[];
}

/**
 * One line per merchant that cost something under the filters and period (`txs`), with its last
 * 12 months taken from `history` (same filters, any period). Biggest spending first.
 */
export function merchantTable(txs: readonly Transaction[], history: readonly Transaction[], keyOf: (tx: Transaction) => string, counted: (tx: Transaction) => boolean, today: string): MerchantRow[] {
	const rows = new Map<string, MerchantRow>();
	for (const tx of txs) {
		if (!counted(tx)) continue;
		const key = keyOf(tx);
		if (!key) continue;
		const row = rows.get(key) ?? { key, tx, count: 0, spend: 0, average: 0, last: '', months: [] };
		const a = signedAmount(tx);
		row.spend -= a;
		if (a < 0) row.count++;
		if (tx.booking_date > row.last) {
			row.last = tx.booking_date;
			row.tx = tx;
		}
		rows.set(key, row);
	}
	const end = monthIndex(today);
	const months = new Map<string, number[]>();
	for (const tx of history) {
		const key = keyOf(tx);
		if (!rows.has(key) || !counted(tx) || !tx.booking_date) continue;
		const k = 11 - (end - monthIndex(tx.booking_date));
		if (k < 0 || k > 11) continue;
		const list = months.get(key) ?? Array.from({ length: 12 }, () => 0);
		list[k]! -= signedAmount(tx);
		months.set(key, list);
	}
	return [...rows.values()]
		.filter((r) => r.spend > 0.005 && r.count > 0)
		.map((r) => ({ ...r, spend: r2(r.spend), average: r2(r.spend / r.count), months: (months.get(r.key) ?? Array.from({ length: 12 }, () => 0)).map((v) => Math.max(0, r2(v))) }))
		.sort((a, b) => b.spend - a.spend);
}
