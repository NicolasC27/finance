import type { CategoryId, Transaction } from './types';
import { isComputedEntry, isPending, signedAmount } from './data';
import { isWealthLine } from './scope';
import { flowKind } from './flow';
import { daysBetween } from './schedule';
import { inPeriod, isCurrentPeriod, periodDayIndex, periodDays } from './period';

/**
 * Monthly totals: the SINGLE source of income / spending for every page (Dashboard, Budget,
 * Rapport, Insights, Transactions). Pure module.
 *
 * Convention per CATEGORY (not per sign):
 * - income: signed amount (a cheque deposited then reversed cancels out);
 * - spending: −signed amount (a credit in a spending category is a refund, deducted from the
 *   envelope);
 * - outside the flows: pending operations, wealth lines (Kraken/Natixis) and the 'Épargne &
 *   transferts' category.
 * Before the 2026-10-03 review the Rapport counted by sign, so a large reversed cheque made its
 * spending several times higher than the Budget's.
 */

export type CatOf = (tx: Transaction) => CategoryId;

/** Operation counted in the budget flows: confirmed and outside wealth. */
export function isBudgetFlow(tx: Transaction): boolean {
	return !isPending(tx) && !isWealthLine(tx);
}

export interface MonthTotals {
	income: number;
	expenses: number;
	net: number;
	/** Net savings / income, in % (null without income). */
	savingsRate: number | null;
	/** Operations counted (income + spending + transfers of the month). */
	count: number;
	/** Net spending per spending category. */
	byCategory: Map<CategoryId, number>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Totals of a 'YYYY-MM' month, or of a pay period (period.ts). `upToDay` caps at that day of the
 * period (inclusive): 'to date' comparison of a current month with the previous one.
 */
export function monthTotals(txs: Transaction[], monthKey: string, catOf: CatOf, upToDay?: number | null): MonthTotals {
	let income = 0;
	let expenses = 0;
	let count = 0;
	const byCategory = new Map<CategoryId, number>();
	for (const tx of txs) {
		if (!isBudgetFlow(tx) || !inPeriod(monthKey, tx.booking_date)) continue;
		if (upToDay && periodDayIndex(monthKey, tx.booking_date) > upToDay) continue;
		count++;
		const cat = catOf(tx);
		const kind = flowKind(cat);
		if (kind === 'income') income += signedAmount(tx);
		else if (kind === 'expense') {
			const spend = -signedAmount(tx);
			expenses += spend;
			byCategory.set(cat, (byCategory.get(cat) ?? 0) + spend);
		}
	}
	income = r2(income);
	expenses = r2(expenses);
	for (const [k, v] of byCategory) byCategory.set(k, r2(v));
	return {
		income,
		expenses,
		net: r2(income - expenses),
		savingsRate: income > 0 ? Math.round(((income - expenses) / income) * 1000) / 10 : null,
		count,
		byCategory
	};
}

/** Number of days of a 'YYYY-MM' month or of a pay period (0 for an invalid key). */
export function daysInMonth(monthKey: string): number {
	return periodDays(monthKey);
}

/**
 * Last operation date of the budget scope ('' if none); computed entries (portage dated at the end
 * of the month, a cash spend typed today or ahead) are not bank data dates.
 */
export function lastFlowDate(txs: Transaction[]): string {
	let last = '';
	for (const tx of txs) if (isBudgetFlow(tx) && !isComputedEntry(tx) && tx.booking_date > last) last = tx.booking_date;
	return last;
}

/** Missing days tolerated at the end of a month before calling it incomplete (export of the 30th out of 31: complete). */
const END_OF_MONTH_SLACK = 3;

/** Days without a new bank operation after which the data is called old (« relevé au JJ/MM »). */
export const STALE_AFTER_DAYS = 5;

/**
 * Cut-off day of an INCOMPLETE month, null if it is complete:
 * - current calendar month → today's day, or the last day seen when the data is older than
 *   STALE_AFTER_DAYS (an import of the 5th read on the 20th compares at the 5th);
 * - last month of data that stops clearly before the end of the month (more than 3 missing days)
 *   → last day seen.
 * Used for 'to date' comparisons (3 Oct. against 3 Sept., not against the whole of September) and
 * to exclude the partial month from trends.
 */
export function monthCutoffDay(monthKey: string, lastDataIso: string, todayIso: string): number | null {
	const days = daysInMonth(monthKey);
	if (!days) return null;
	if (isCurrentPeriod(monthKey, todayIso)) {
		const stale = inPeriod(monthKey, lastDataIso) && daysBetween(lastDataIso, todayIso) > STALE_AFTER_DAYS;
		const d = periodDayIndex(monthKey, stale ? lastDataIso : todayIso);
		return d < days ? d : null;
	}
	if (lastDataIso && inPeriod(monthKey, lastDataIso)) {
		const d = periodDayIndex(monthKey, lastDataIso);
		return d < days - END_OF_MONTH_SLACK ? d : null;
	}
	return null;
}

export interface MonthSpend {
	/** Net spending over the expense categories (refunds deducted): THE « dépensé » of every page. */
	total: number;
	/** Net spending per expense category (negative when refunds exceed spending). */
	byCategory: Map<CategoryId, number>;
	/** Refunds above the spending of their category, summed (positive). */
	refunded: number;
}

/**
 * Spent amount of a 'YYYY-MM' month, the single definition shared by Accueil (KPIs, donut,
 * insights), Budget (summary, waterfall, envelopes) and the month ribbon.
 */
export function monthSpend(txs: Transaction[], monthKey: string, catOf: CatOf, upToDay?: number | null): MonthSpend {
	const t = monthTotals(txs, monthKey, catOf, upToDay);
	let refunded = 0;
	for (const v of t.byCategory.values()) if (v < 0) refunded -= v;
	return { total: t.expenses, byCategory: t.byCategory, refunded: r2(refunded) };
}

/** Budget of the month: envelopes of the expense categories only (income or savings keys ignored). */
export function expenseBudgetTotal(budgets: Partial<Record<CategoryId, number>>): number {
	let total = 0;
	for (const [id, v] of Object.entries(budgets)) if (flowKind(id as CategoryId) === 'expense' && (v ?? 0) > 0) total += v!;
	return r2(total);
}

/** Change from `previous` to `current` in WHOLE percent (hero and KPI show the same number), null without a base. */
export function wholeChangePct(previous: number, current: number): number | null {
	if (!Number.isFinite(previous) || previous === 0) return null;
	return Math.max(-999, Math.min(999, Math.round(((current - previous) / Math.abs(previous)) * 100)));
}

/**
 * Cumulative spending day by day for a month (length = days of the month), per-category
 * convention: a refund makes the curve go down.
 */
export function dailyCumulativeSpend(txs: Transaction[], monthKey: string, catOf: CatOf): number[] {
	const days = daysInMonth(monthKey);
	if (!days) return [];
	const byDay = new Array<number>(days).fill(0);
	for (const tx of txs) {
		if (!isBudgetFlow(tx) || !inPeriod(monthKey, tx.booking_date)) continue;
		if (flowKind(catOf(tx)) !== 'expense') continue;
		const d = periodDayIndex(monthKey, tx.booking_date);
		if (d >= 1 && d <= days) byDay[d - 1]! -= signedAmount(tx);
	}
	let runningTotal = 0;
	return byDay.map((v) => r2((runningTotal += v)));
}
