import { MIN_HISTORY, medianOf } from './goalForecast';

/**
 * Typed envelope amounts (pure, testable): what a budget field accepts, the steps of its arrows, the
 * average offered next to it, and how the rows are grouped.
 */

export const STEP = 10;
export const BIG_STEP = 50;
export const MAX_BUDGET = 100_000;

const toCents = (n: number) => Math.round(n * 100) / 100;

/**
 * Amount read from a budget field: « 120 », « 120,50 », « 1 200 € », empty for no budget, or relative
 * to `current` with a leading « + » or « - ». Null when it is not an amount. Kept within 0 and MAX_BUDGET.
 */
export function parseBudgetInput(text: string, current: number): number | null {
	const clean = text.replace(/[\s€]/g, '').replace(',', '.').replace('−', '-');
	if (clean === '') return 0;
	if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(clean)) return null;
	const n = Number(clean);
	const value = /^[+-]/.test(clean) ? current + n : n;
	return toCents(Math.min(Math.max(value, 0), MAX_BUDGET));
}

/** Text of an amount in its field: nothing for no budget, cents only when there are some. */
export function budgetText(amount: number): string {
	return amount > 0 ? amount.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : '';
}

/** Next round value above (direction 1) or below (-1): 123 goes to 130 or 120, 120 to 130 or 110. */
export function stepBudget(amount: number, direction: 1 | -1, big: boolean): number {
	const step = big ? BIG_STEP : STEP;
	const next = direction > 0 ? Math.floor(amount / step + 1e-9) * step + step : Math.ceil(amount / step - 1e-9) * step - step;
	return Math.min(Math.max(next, 0), MAX_BUDGET);
}

/** Average spending of the months given, rounded up to 10 €; null under three months or without spending. */
export function averageBudget(trend: readonly number[]): number | null {
	if (trend.length < 3) return null;
	const average = trend.reduce((s, v) => s + Math.max(0, v), 0) / trend.length;
	return average > 0 ? Math.ceil(average / STEP - 1e-9) * STEP : null;
}

/** Budget after a ruler drag of `dx` pixels: 1 px = 1 €, whatever the envelope. */
export function dragBudget(start: number, dx: number): number {
	return Math.min(Math.max(Math.round(start + dx), 0), MAX_BUDGET);
}

export interface Magnet {
	amount: number;
	label: string;
}

const MAGNET_RADIUS = 2;

/** The nearest notch within 2 € takes the value. */
export function magnetize(value: number, magnets: readonly Magnet[]): { value: number; magnet: Magnet | null } {
	const nearest = [...magnets].sort((a, b) => Math.abs(a.amount - value) - Math.abs(b.amount - value))[0];
	return nearest && Math.abs(nearest.amount - value) <= MAGNET_RADIUS ? { value: nearest.amount, magnet: nearest } : { value, magnet: null };
}

export interface RulerMark {
	amount: number;
	/** Pixels from the needle. */
	x: number;
	major: boolean;
}

/** Graduations around `value`, one every 10 €, numbered every 50 €, within `halfWidth` pixels of the needle. */
export function rulerMarks(value: number, halfWidth: number): RulerMark[] {
	const out: RulerMark[] = [];
	const first = Math.max(0, Math.ceil((value - halfWidth) / STEP) * STEP);
	for (let amount = first; amount <= Math.min(value + halfWidth, MAX_BUDGET); amount += STEP) out.push({ amount, x: amount - value, major: amount % BIG_STEP === 0 });
	return out;
}

const NEEDLE_ROOM = 112;
const NOTCH_GAP = 64;

/** Notches to name on the ruler: on it, clear of the needle's readout and of each other, nearest first. */
export function visibleNotches(magnets: readonly Magnet[], value: number, halfWidth: number): (Magnet & { x: number })[] {
	const out: (Magnet & { x: number })[] = [];
	const near = magnets.map((m) => ({ ...m, x: m.amount - value })).sort((a, b) => Math.abs(a.x) - Math.abs(b.x));
	for (const m of near) {
		const clear = Math.abs(m.x) >= NEEDLE_ROOM && Math.abs(m.x) <= halfWidth - 24 && out.every((o) => Math.abs(o.x - m.x) >= NOTCH_GAP);
		if (clear) out.push(m);
	}
	return out;
}

export interface Replay {
	/** Oldest first: was the month's spending within the amount? */
	months: boolean[];
	held: number;
}

/** An amount tried on the last complete months; null under three months. */
export function replayBudget(trend: readonly number[], amount: number): Replay | null {
	if (trend.length < 3) return null;
	const months = trend.map((spent) => spent <= amount);
	return { months, held: months.filter(Boolean).length };
}

/** Change of an envelope once it is a transfer: what it takes from the other envelope cannot exceed that envelope. */
export function transferDelta(delta: number, otherBudget: number): number {
	return Math.min(delta, otherBudget);
}

/** Months to reach a goal at the median saving, before and after an envelope changes by `delta`; null without four months or a positive saving. */
export function goalShift(remaining: number, history: readonly number[], delta: number): { before: number; after: number; gained: number } | null {
	if (history.length < MIN_HISTORY || remaining <= 0) return null;
	const median = medianOf(history);
	const next = median - delta;
	if (median <= 0 || next <= 0) return null;
	const before = Math.ceil(remaining / median);
	const after = Math.ceil(remaining / next);
	return { before, after, gained: before - after };
}

export interface ProposalRow {
	id: string;
	trend: readonly number[];
	daily: boolean;
	current: number;
}

const FLOOR_SHARE = 0.5;

/**
 * Proposed amounts: each envelope at its average, the everyday ones reduced together (to half at
 * most) when the total goes over `ceiling`. Envelopes without history keep their budget; lines
 * already at the proposed amount are left out.
 */
export function proposeBudgets(rows: readonly ProposalRow[], ceiling: number | null): Record<string, number> {
	const sized = rows.map((r) => ({ ...r, amount: averageBudget(r.trend) }));
	const total = sized.reduce((s, r) => s + (r.amount ?? r.current), 0);
	const dailySum = sized.reduce((s, r) => s + (r.daily ? (r.amount ?? 0) : 0), 0);
	const factor = ceiling !== null && total > ceiling && dailySum > 0 ? Math.max(FLOOR_SHARE, 1 - (total - ceiling) / dailySum) : 1;
	const out: Record<string, number> = {};
	for (const r of sized) {
		if (r.amount === null) continue;
		const amount = r.daily && factor < 1 ? Math.ceil((r.amount * factor) / STEP - 1e-9) * STEP : r.amount;
		if (amount !== r.current) out[r.id] = amount;
	}
	return out;
}

export interface EnvelopeGroup<T> {
	id: 'daily' | 'other';
	label: string;
	items: T[];
}

/** Everyday envelopes first, then the others, each in its given order; a group without envelope is left out. */
export function groupEnvelopes<T extends { id: string }>(items: readonly T[], daily: ReadonlySet<string>): EnvelopeGroup<T>[] {
	const groups: EnvelopeGroup<T>[] = [
		{ id: 'daily', label: 'Au quotidien', items: items.filter((c) => daily.has(c.id)) },
		{ id: 'other', label: 'Autres enveloppes', items: items.filter((c) => !daily.has(c.id)) }
	];
	return groups.filter((g) => g.items.length > 0);
}
