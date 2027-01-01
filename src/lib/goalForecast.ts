/**
 * When a savings goal is reached, with odds (pure). The last months of net savings are resampled
 * with replacement (bootstrap) for many runs; each run piles the drawn months up until the
 * remainder is covered, and the months needed across the runs give the 10 / 50 / 90 % dates and
 * the chance of reaching the target before a given month. Nothing is said under MIN_HISTORY
 * months: a date drawn from three months would read as a fact.
 */

export const MIN_HISTORY = 4;
export const DEFAULT_RUNS = 2000;
/** Months simulated at most: beyond, the run counts as « not reached ». */
export const DEFAULT_HORIZON = 120;

export interface GoalForecast {
	/** Months from now at which 10 % / 50 % / 90 % of the runs had reached the target (Infinity: not within the horizon). */
	p10: number;
	p50: number;
	p90: number;
	/** Share of the runs that reached the target within the horizon, 0..1. */
	reached: number;
	/** Months of history the draw rests on. */
	basis: number;
	/** Median monthly saving of the history. */
	median: number;
	/** Chance of reaching the target within `months` months, 0..1. */
	chanceWithin: (months: number) => number;
}

/** Deterministic 32-bit generator (tests, reproducible cards). */
export function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

function quantile(sorted: readonly number[], q: number): number {
	if (sorted.length === 0) return Infinity;
	return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]!;
}

export function medianOf(values: readonly number[]): number {
	const s = [...values].sort((a, b) => a - b);
	const mid = Math.floor(s.length / 2);
	return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Forecast of `remaining` € to save, from `history` (net savings per month, oldest first).
 * null under MIN_HISTORY months. A remainder already covered reads as reached now (0 months).
 */
export function forecastGoal(remaining: number, history: readonly number[], options: { runs?: number; horizon?: number; rng?: () => number } = {}): GoalForecast | null {
	if (history.length < MIN_HISTORY) return null;
	const runs = options.runs ?? DEFAULT_RUNS;
	const horizon = options.horizon ?? DEFAULT_HORIZON;
	const rng = options.rng ?? Math.random;
	const median = medianOf(history);
	if (remaining <= 0) {
		return { p10: 0, p50: 0, p90: 0, reached: 1, basis: history.length, median, chanceWithin: () => 1 };
	}
	const needed: number[] = [];
	for (let r = 0; r < runs; r++) {
		let piled = 0;
		let months = Infinity;
		for (let m = 1; m <= horizon; m++) {
			piled += history[Math.floor(rng() * history.length)]!;
			if (piled >= remaining) {
				months = m;
				break;
			}
		}
		needed.push(months);
	}
	needed.sort((a, b) => a - b);
	const finite = needed.filter((m) => m !== Infinity);
	return {
		p10: quantile(needed, 0.1),
		p50: quantile(needed, 0.5),
		p90: quantile(needed, 0.9),
		reached: finite.length / runs,
		basis: history.length,
		median,
		chanceWithin: (months: number) => needed.filter((m) => m <= months).length / runs
	};
}

/** Whole months from `from` (YYYY-MM-DD) to `to` (YYYY-MM-DD), the month of `to` included; 0 when past. */
export function monthsUntil(from: string, to: string): number {
	const [fy, fm] = from.split('-').map(Number) as [number, number];
	const [ty, tm] = to.split('-').map(Number) as [number, number];
	return Math.max(0, (ty - fy) * 12 + (tm - fm));
}

/** The 'YYYY-MM' key `months` months after the month of `from` (YYYY-MM-DD). */
export function monthKeyAfter(from: string, months: number): string {
	const [y, m] = from.split('-').map(Number) as [number, number];
	const total = y * 12 + (m - 1) + months;
	return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}
