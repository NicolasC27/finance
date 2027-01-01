/**
 * Carry of an envelope across months (pure). An envelope is `monthly` (reset each month, the
 * historical behaviour), `rolling` (what is left, or overspent, moves to the next month) or a
 * `pot` (a sinking fund: the monthly amount piles up and the spending draws from the pile).
 * Both carrying modes share one chain: available(month) = budget + Σ (budget − spent) over the
 * months since the mode was chosen, before `month`. The pot only reads differently (its balance
 * is the headline, the accumulation is named). Months without data count as unspent.
 */

export type EnvelopeMode = 'monthly' | 'rolling' | 'pot';

export interface EnvelopeSetting {
	mode: EnvelopeMode;
	/** First month carried ('YYYY-MM'): the month shown when the mode was chosen. */
	since: string;
}

export interface EnvelopeCarry {
	mode: EnvelopeMode;
	/** Amount carried into the month (negative after overspending), 0 for a monthly envelope. */
	carry: number;
	/** What the month may spend: budget + carry (never below 0 for the gauge, see `available`). */
	available: number;
	/** Months carried before this one (0 when the mode starts this month). */
	months: number;
	/** Budget added to the pile since the mode started, this month included (pot wording). */
	accumulated: number;
	/** Total spent since the mode started, before this month. */
	spentBefore: number;
	since: string | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const MONTH_RE = /^\d{4}-\d{2}$/;

/** The month after a 'YYYY-MM' key. */
export function nextMonth(key: string): string {
	const [y, m] = key.split('-').map(Number) as [number, number];
	return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** Months from `from` to `to`, `to` excluded (empty when `to` ≤ `from`). */
export function monthsBefore(from: string, to: string): string[] {
	const out: string[] = [];
	if (!MONTH_RE.test(from) || !MONTH_RE.test(to)) return out;
	for (let m = from; m < to; m = nextMonth(m)) out.push(m);
	return out;
}

/** Carry of `month` for an envelope; `spentOf` gives the net spending of a month (0 when unknown). */
export function envelopeCarry(setting: EnvelopeSetting | undefined, budget: number, month: string, spentOf: (month: string) => number): EnvelopeCarry {
	const base = Math.max(0, budget);
	if (!setting || setting.mode === 'monthly' || !MONTH_RE.test(month) || month < setting.since) {
		return { mode: 'monthly', carry: 0, available: base, months: 0, accumulated: base, spentBefore: 0, since: null };
	}
	const months = monthsBefore(setting.since, month);
	let spentBefore = 0;
	for (const m of months) spentBefore += spentOf(m);
	spentBefore = r2(spentBefore);
	const carry = r2(base * months.length - spentBefore);
	return {
		mode: setting.mode,
		carry,
		available: r2(base + carry),
		months: months.length,
		accumulated: r2(base * (months.length + 1)),
		spentBefore,
		since: setting.since
	};
}

/** Budgets of a month with their carry applied (the map every total reads instead of the raw budgets). */
export function availableBudgets<K extends string>(
	budgets: Readonly<Partial<Record<K, number>>>,
	settings: Readonly<Partial<Record<K, EnvelopeSetting>>>,
	month: string,
	spentOf: (id: K, month: string) => number
): Partial<Record<K, number>> {
	const out: Partial<Record<K, number>> = {};
	for (const [id, budget] of Object.entries(budgets) as [K, number | undefined][]) {
		if (!budget || budget <= 0) continue;
		const setting = settings[id];
		out[id] = setting && setting.mode !== 'monthly' ? envelopeCarry(setting, budget, month, (m) => spentOf(id, m)).available : budget;
	}
	return out;
}

/** Earliest month a carrying envelope starts from, null when every envelope is monthly. */
export function earliestSince<K extends string>(settings: Readonly<Partial<Record<K, EnvelopeSetting>>>): string | null {
	let earliest: string | null = null;
	for (const s of Object.values(settings) as (EnvelopeSetting | undefined)[]) {
		if (!s || s.mode === 'monthly' || !MONTH_RE.test(s.since)) continue;
		if (earliest === null || s.since < earliest) earliest = s.since;
	}
	return earliest;
}

export const MODE_LABELS: Readonly<Record<EnvelopeMode, string>> = {
	monthly: 'Mensuelle',
	rolling: 'Reportée',
	pot: 'Cagnotte'
};
