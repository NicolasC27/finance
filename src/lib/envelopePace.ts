import type { CategoryId } from './types';
import { daysInMonth } from './totals';
import { dataFreshness, isPartialMonth } from './freshness';
import { VACATION_ELIGIBLE } from './categories';
import { isCurrentPeriod, periodBounds, periodDayIndex, periodStartsAfter } from './period';

/**
 * Daily pace of the variable envelopes (pure): what can still be spent per day until the end of the
 * running month, the real daily average of a finished month, and the pace mark of a variable
 * envelope's bar. Plain arithmetic on the budgets and the month's spending; nothing is given when
 * the bank data is too old for the running month, or stops before the end of a finished one.
 */

/**
 * Envelopes spent day by day: the variable spending a holiday absorbs (VACATION_ELIGIBLE) without
 * the car, whose envelope also holds the loan and the insurance (a holiday only moves its fuel and
 * tolls for the same reason).
 */
export const PACE_ENVELOPES: ReadonlySet<CategoryId> = new Set([...VACATION_ELIGIBLE].filter((c) => c !== 'voiture'));

export type MonthPace =
	| {
			kind: 'allowance';
			/** Whole euros a day, rounded down (never promises more than is left). */
			perDay: number;
			/** What is left in the variable envelopes (≥ 0). */
			left: number;
			/** Days to the end of the month, today included. */
			daysLeft: number;
			/** Last day of the month (« jusqu'au 30 »). */
			lastDay: number;
			/** Last day of the period (ISO): a pay period ends on another month's day. */
			lastDate: string;
	  }
	| {
			kind: 'average';
			/** Whole euros a day, rounded. */
			perDay: number;
			/** Net variable spending of the month (≥ 0). */
			spent: number;
			days: number;
	  };

export interface PaceInput {
	/** 'YYYY-MM' shown. */
	month: string;
	/** 'YYYY-MM-DD'. */
	today: string;
	/** Last bank operation ('' without data). */
	lastDataIso: string;
	budgets: Partial<Record<CategoryId, number>>;
	/** Net spending of the month per category (negative when refunds exceed it). */
	spent: ReadonlyMap<CategoryId, number>;
	/** Variable envelopes (PACE_ENVELOPES). */
	variable: ReadonlySet<CategoryId>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Budget and net spending summed over the variable envelopes. */
export function variableTotals(budgets: Partial<Record<CategoryId, number>>, spent: ReadonlyMap<CategoryId, number>, variable: ReadonlySet<CategoryId>): { budget: number; spent: number } {
	let budget = 0;
	let total = 0;
	for (const id of variable) {
		budget += Math.max(0, budgets[id] ?? 0);
		total += spent.get(id) ?? 0;
	}
	return { budget: r2(budget), spent: r2(total) };
}

/**
 * Pace of the month: for the running month with fresh data, what is left in the variable envelopes
 * divided by the days left (today included); for a finished month fully covered by the data, the
 * real daily average of the variable spending; null otherwise (future month, old data, no variable
 * budget for the running month).
 */
export function monthPace(input: PaceInput): MonthPace | null {
	const days = daysInMonth(input.month);
	if (!days) return null;
	const totals = variableTotals(input.budgets, input.spent, input.variable);
	if (isCurrentPeriod(input.month, input.today)) {
		const fresh = dataFreshness(input.lastDataIso, input.today);
		if (!fresh || fresh.stale || totals.budget <= 0) return null;
		const daysLeft = days - periodDayIndex(input.month, input.today) + 1;
		const left = r2(Math.max(0, totals.budget - totals.spent));
		const lastDate = periodBounds(input.month)![1];
		return { kind: 'allowance', perDay: Math.floor(left / daysLeft), left, daysLeft, lastDay: Number(lastDate.slice(8, 10)), lastDate };
	}
	if (periodStartsAfter(input.month, input.today) || !input.lastDataIso || isPartialMonth(input.month, input.lastDataIso, input.today)) return null;
	const spent = Math.max(0, totals.spent);
	return { kind: 'average', perDay: Math.round(spent / days), spent, days };
}

/** Spending expected by the end of `day` if the envelope were spent evenly over the month (€). */
export function paceMark(budget: number, day: number, days: number): number {
	if (budget <= 0 || days <= 0) return 0;
	return r2((budget * Math.min(Math.max(day, 0), days)) / days);
}
