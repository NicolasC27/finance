import type { CategoryId, Transaction } from './types';
import { signedAmount, spendAmount } from './data';
import { flowKind } from './flow';
import { merchantLabel } from './merchant';
import { daysInMonth, isBudgetFlow, wholeChangePct, type CatOf } from './totals';
import { inPeriod, periodBounds, periodDayIndex } from './period';
import { addDays } from './schedule';
import { isAwaitingStatement } from './freshness';
import type { EditorialSummary } from './report';

/**
 * « Fil du mois » of the home page (pure): one slot per day of a month, what was spent on the days
 * gone by, what is expected on the days to come, and the income of each.
 */

export interface RibbonEntry {
	label: string;
	/** Positive amount. */
	amount: number;
}

export interface RibbonDay {
	iso: string;
	day: number;
	/** Monday = 0 … Sunday = 6. */
	weekday: number;
	/** Day gone by (today included): it shows what happened. */
	past: boolean;
	today: boolean;
	/** Day gone by but after the last bank operation: « pas encore de relevé », not « aucune dépense ». */
	awaiting: boolean;
	/** Net spending of the day (refunds deducted, never below zero). */
	spent: number;
	/** Refunds above the day's spending (positive), so a refund-only day reads « remboursé ». */
	refunded: number;
	/** Spending operations of the day, biggest first. */
	spends: RibbonEntry[];
	/** Refunds of the day (positive amounts): the lines add up to the day total. */
	refunds: RibbonEntry[];
	/** Income received (past) or expected (future) that day. */
	income: RibbonEntry[];
	/** Debits expected that day (today and the days to come). */
	due: RibbonEntry[];
}

export interface RibbonInput {
	/** 'YYYY-MM', or a pay period key (period.ts): one slot per day of the period. */
	month: string;
	/** 'YYYY-MM-DD'. */
	today: string;
	txs: readonly Transaction[];
	catOf: CatOf;
	/** Expected debits (schedule). */
	due: readonly { date: string; label: string; amount?: number }[];
	/** Expected income (recurring credits). */
	expectedIncome: readonly { date: string; label: string; amount: number }[];
	/** Last bank operation ('YYYY-MM-DD'): the days after it are awaiting a statement. */
	lastData?: string;
}

const r2 = (n: number): number => Math.round(n * 100) / 100;
const pad = (n: number): string => String(n).padStart(2, '0');

export function buildRibbon(input: RibbonInput): RibbonDay[] {
	const { month, today } = input;
	const start = periodBounds(month)?.[0] ?? `${month}-01`;
	const days: RibbonDay[] = Array.from({ length: daysInMonth(month) }, (_, i) => {
		const iso = addDays(start, i);
		return {
			iso,
			day: Number(iso.slice(8, 10)),
			weekday: (new Date(`${iso}T12:00:00`).getDay() + 6) % 7,
			past: iso <= today,
			today: iso === today,
			awaiting: isAwaitingStatement(iso, input.lastData ?? '', today),
			spent: 0,
			refunded: 0,
			spends: [],
			refunds: [],
			income: [],
			due: []
		};
	});
	const at = (iso: string): RibbonDay | undefined => (inPeriod(month, iso) ? days[periodDayIndex(month, iso) - 1] : undefined);

	for (const tx of input.txs) {
		if (!isBudgetFlow(tx) || !tx.booking_date) continue;
		const day = at(tx.booking_date);
		if (!day || !day.past) continue;
		const cat: CategoryId = input.catOf(tx);
		const spend = spendAmount(tx, cat);
		if (spend !== null) {
			day.spent += spend;
			if (spend > 0) day.spends.push({ label: merchantLabel(tx.remittance_information), amount: r2(spend) });
			else if (spend < 0) day.refunds.push({ label: merchantLabel(tx.remittance_information), amount: r2(-spend) });
		} else if (flowKind(cat) === 'income' && signedAmount(tx) > 0) {
			day.income.push({ label: merchantLabel(tx.remittance_information), amount: r2(signedAmount(tx)) });
		}
	}
	for (const d of input.due) {
		const day = at(d.date);
		if (day && d.date >= today && (d.amount ?? 0) > 0) day.due.push({ label: d.label, amount: r2(d.amount!) });
	}
	for (const d of input.expectedIncome) {
		const day = at(d.date);
		if (day && !day.past) day.income.push({ label: d.label, amount: r2(d.amount) });
	}
	for (const day of days) {
		day.refunded = r2(Math.max(0, -day.spent));
		day.spent = r2(Math.max(0, day.spent));
		day.spends.sort((a, b) => b.amount - a.amount);
		day.refunds.sort((a, b) => b.amount - a.amount);
	}
	return days;
}

/** Net spending of the days gone by: the month's « dépensé » to date (same rule as monthSpend). */
export function ribbonSpent(days: readonly RibbonDay[]): number {
	return r2(days.reduce((s, d) => s + (d.past ? d.spent - d.refunded : 0), 0));
}

/** Debits expected on a day. */
export function dueTotal(day: RibbonDay): number {
	return day.due.reduce((s, e) => s + e.amount, 0);
}

/** Amount of the tallest tick: the heaviest day, spent then expected (1 when the month is empty). */
export function ribbonScale(days: readonly RibbonDay[]): number {
	return Math.max(1, ...days.map((d) => (d.past ? d.spent : 0) + dueTotal(d)));
}

/** Index of the last day gone by (-1 when the whole month is to come): where this month's line ends. */
export function ribbonLastPast(days: readonly RibbonDay[]): number {
	return days.reduce((last, d, i) => (d.past ? i : last), -1);
}

/** A cumulative series read at a day (0-based): a shorter month answers with its last day; null without a value. */
export function cumulativeAt(values: readonly number[] | null | undefined, index: number): number | null {
	if (!values || values.length === 0 || index < 0) return null;
	return values[Math.min(index, values.length - 1)] ?? null;
}

export interface RibbonReading {
	/** This month's cumulative spending at the end of the day; null on a day to come. */
	cumulative: number | null;
	/** The previous month's cumulative spending at the same day; null without a previous month. */
	previous: number | null;
	/** This month minus the previous one at the same day (negative: less spent); null when either is missing. */
	gap: number | null;
}

/**
 * What the two lines of the month chart say on a day (0-based index): cumulative spending of this
 * month and of the previous one at the same day (dailyCumulativeSpend series), and their difference.
 */
export function ribbonReading(days: readonly RibbonDay[], cumulative: readonly number[], previous: readonly number[] | null, index: number): RibbonReading {
	const current = days[index]?.past ? cumulativeAt(cumulative, index) : null;
	const before = cumulativeAt(previous, index);
	return { cumulative: current, previous: before, gap: current !== null && before !== null ? r2(current - before) : null };
}

/**
 * Staircase of a cumulative series over the day slots, as [x in days, value] points: flat across a
 * day and rising at the centre of the next one, right above that day's tick. `upto` days are drawn
 * (a missing value carries the last one, a negative total sits on the baseline); `edge` runs the
 * last step on to that x (the right edge of a month that is over).
 */
export function ribbonStairs(values: readonly number[], upto: number, edge?: number): [number, number][] {
	const points: [number, number][] = [[0, 0]];
	let level = 0;
	for (let i = 0; i < upto; i++) {
		points.push([i + 0.5, level]);
		level = Math.max(0, values[i] ?? level);
		points.push([i + 0.5, level]);
	}
	if (edge !== undefined && upto > 0 && edge > upto - 0.5) points.push([edge, level]);
	return points;
}

/**
 * The hero sentence read at a day of the month chart: the summary with the spending cut at that
 * day (1-based) and compared with the previous month cut at the same day, as the sentence does at
 * rest for the cut-off day. A plain (« sober ») summary and a missing reading come back unchanged.
 */
export function summaryAtDay(summary: EditorialSummary | null, reading: { day: number; spent: number; previous: number | null; previousName: string } | null): EditorialSummary | null {
	if (!summary || summary.sober || !reading) return summary;
	const change = reading.previous !== null && reading.previous > 0 ? wholeChangePct(reading.previous, reading.spent) : null;
	return {
		...summary,
		expenses: reading.spent,
		cutoffDay: reading.day,
		closed: false,
		savings: null,
		variation: change !== null ? { pct: Math.abs(change), down: reading.spent <= reading.previous!, prevMonthName: reading.previousName } : null
	};
}
