import type { BracketLine } from './incomeTax';

/** Pure geometry of the income tax page: the tax against the withholding, the scale as a ruler, the fiscal year as a timeline, and the months as bars. */

export interface BalanceBars {
	tax: number;
	paid: number;
	coming: number;
	gapFrom: number;
	gapWidth: number;
	/** Bar left short by the difference. */
	shorter: 'tax' | 'withheld' | null;
}

/** Widths in % of the longer of the two amounts; a negative tax (credit above it) draws no bar. */
export function balanceBars(tax: number, paid: number, coming: number): BalanceBars {
	const due = Math.max(0, tax);
	const withheld = paid + coming;
	const scale = Math.max(due, withheld);
	if (!(scale > 0)) return { tax: 0, paid: 0, coming: 0, gapFrom: 0, gapWidth: 0, shorter: null };
	const share = (n: number) => (n / scale) * 100;
	return {
		tax: share(due),
		paid: share(paid),
		coming: share(coming),
		gapFrom: share(Math.min(due, withheld)),
		gapWidth: share(Math.abs(due - withheld)),
		shorter: due === withheld ? null : due < withheld ? 'tax' : 'withheld'
	};
}

export interface RulerStep extends BracketLine {
	/** Part of this bracket the income fills, 0 to 1. */
	fill: number;
}

export interface BracketRuler {
	steps: RulerStep[];
	/** Position of the income in % of the ruler, each bracket taking the same width. */
	marker: number;
	/** Next bracket and the income per part left before it. */
	next: { rate: number; gap: number } | null;
}

/** The scale drawn with equal steps; the open top bracket counts as half filled once reached. */
export function bracketRuler(brackets: readonly BracketLine[], quotient: number): BracketRuler {
	const fillOf = (b: BracketLine) => {
		if (quotient <= b.from) return 0;
		if (b.to === null) return 0.5;
		return Math.min(1, (quotient - b.from) / (b.to - b.from));
	};
	const steps = brackets.map((b) => ({ ...b, fill: fillOf(b) }));
	const index = Math.max(0, brackets.findIndex((b) => b.to === null || quotient < b.to));
	const marker = steps.length ? ((index + steps[index]!.fill) / steps.length) * 100 : 0;
	const after = brackets[index + 1];
	return { steps, marker, next: after ? { rate: after.rate, gap: Math.max(0, after.from - quotient) } : null };
}

export type FiscalStepId = 'income' | 'return' | 'notice' | 'settlement';

export interface FiscalStep {
	id: FiscalStepId;
	/** Start and end in % of the two years drawn (income year, then the year after). */
	from: number;
	to: number;
	/** Over, running today, the first one still ahead, or further ahead. */
	state: 'done' | 'now' | 'next' | 'later';
}

export interface FiscalTimeline {
	steps: FiscalStep[];
	/** Today in % of the two years, null outside them. */
	today: number | null;
}

/** Usual dates of each step, as MM-DD (the three after the income year fall in the next year). */
const FISCAL_DATES = { returnFrom: '04-10', returnTo: '06-05', noticeFrom: '07-25', noticeTo: '08-31', settlementFrom: '09-25', settlementTo: '12-27' } as const;

const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** A day as a share (%) of the 24 months starting on 1 January of `year`. */
function fiscalShare(iso: string, year: number): number {
	const y = Number(iso.slice(0, 4));
	const m = Number(iso.slice(5, 7));
	const d = Number(iso.slice(8, 10));
	return (((y - year) * 12 + (m - 1) + (d - 1) / daysInMonth(y, m)) / 24) * 100;
}

/**
 * The life of an income year over two calendar years: the income and its withholding, the return
 * (April to June), the notice (summer, with the refund when there is one) and, when a balance is
 * due, its settlement from September (`instalments` debits, to December when there are several).
 */
export function fiscalTimeline(year: number, today: string, instalments: number): FiscalTimeline {
	const next = year + 1;
	const spans: { id: FiscalStepId; start: string; end: string }[] = [
		{ id: 'income', start: `${year}-01-01`, end: `${year}-12-31` },
		{ id: 'return', start: `${next}-${FISCAL_DATES.returnFrom}`, end: `${next}-${FISCAL_DATES.returnTo}` },
		{ id: 'notice', start: `${next}-${FISCAL_DATES.noticeFrom}`, end: `${next}-${FISCAL_DATES.noticeTo}` }
	];
	if (instalments > 0) spans.push({ id: 'settlement', start: `${next}-${FISCAL_DATES.settlementFrom}`, end: instalments > 1 ? `${next}-${FISCAL_DATES.settlementTo}` : `${next}-09-30` });
	const firstAhead = spans.find((s) => today < s.start)?.id ?? null;
	const steps = spans.map((s): FiscalStep => ({ id: s.id, from: fiscalShare(s.start, year), to: s.id === 'income' ? 50 : fiscalShare(s.end, year), state: today > s.end ? 'done' : today >= s.start ? 'now' : s.id === firstAhead ? 'next' : 'later' }));
	const at = fiscalShare(today, year);
	return { steps, today: at >= 0 && at <= 100 ? at : null };
}

export interface MonthBar {
	/** 1 to 12. */
	month: number;
	/** Read on a payslip, estimated (projected or missing), or nothing known for the month. */
	kind: 'read' | 'estimated' | 'empty';
	/** Height in % of the tallest mark. */
	height: number;
	/** Lowest or highest payslip of the year, when a range is drawn from them. */
	mark?: 'low' | 'high';
}

export interface MonthBars {
	/** Twelve bars, January first. */
	bars: MonthBar[];
	/** Income before the first payslip, flat over the months it covers (the first `span` ones); null without such months. */
	before: { span: number; height: number; estimated: boolean } | null;
}

/** The year's net taxable income month by month, the tallest mark at 100 %. */
export function monthBars(
	months: readonly { month: string; taxable: number; projected: boolean; missing?: boolean }[],
	before: { taxable: number; estimated: boolean },
	range: { lowestMonth: string; highestMonth: string } | null
): MonthBars {
	const span = months.length ? Number(months[0]!.month.slice(5, 7)) - 1 : 0;
	const level = span > 0 && before.taxable > 0 ? before.taxable / span : 0;
	const top = Math.max(level, ...months.map((m) => m.taxable));
	const share = (n: number) => (top > 0 ? Math.round((Math.max(0, n) / top) * 1000) / 10 : 0);
	const bars = Array.from({ length: 12 }, (_, i): MonthBar => {
		const id = String(i + 1).padStart(2, '0');
		const m = months.find((x) => x.month.slice(5, 7) === id);
		if (!m) return { month: i + 1, kind: 'empty', height: 0 };
		const mark = range && range.lowestMonth !== range.highestMonth ? (m.month === range.lowestMonth ? 'low' : m.month === range.highestMonth ? 'high' : undefined) : undefined;
		return { month: i + 1, kind: m.projected || m.missing ? 'estimated' : 'read', height: share(m.taxable), ...(mark ? { mark } : {}) };
	});
	return { bars, before: level > 0 ? { span, height: share(level), estimated: before.estimated } : null };
}
