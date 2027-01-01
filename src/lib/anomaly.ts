/**
 * Unusual amount of a recurring debit (pure, testable): a bill whose last occurrence left its
 * usual range, while the envelope may still look fine. Baseline = the previous occurrences (median
 * and MAD); the last one is unusual when it deviates by more than 10 % AND more than 2.5 MAD. Below
 * four occurrences nothing is said (reliability bar). Two equal amounts in a row are a new price,
 * not a spike: that is « Ce qui change » on the schedule page.
 */

export interface AnomalySource {
	/** Commitment id (`debit:<key>`), the one the schedule items carry in `series`. */
	series: string;
	label: string;
	/** Occurrences on the statements, any order; amounts positive. */
	occurrences: readonly { date: string; amount: number }[];
}

export interface Anomaly {
	series: string;
	label: string;
	/** Last occurrence. */
	date: string;
	amount: number;
	/** Usual amount: median of the previous occurrences. */
	usual: number;
	/** Relative gap to the usual amount (+0.44 = 44 % above). */
	deviation: number;
	/** Previous occurrences behind the baseline. */
	count: number;
}

export const ANOMALY_MIN_OCCURRENCES = 4;
export const ANOMALY_MIN_PCT = 0.1;
export const ANOMALY_MAD_FACTOR = 2.5;
/** Two amounts within this share of each other are the same price. */
const SAME_PRICE = 0.02;

const r2 = (n: number) => Math.round(n * 100) / 100;

export function median(values: readonly number[]): number {
	if (values.length === 0) return 0;
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Median absolute deviation around `center`. */
export function mad(values: readonly number[], center = median(values)): number {
	return median(values.map((v) => Math.abs(v - center)));
}

/** The last occurrence judged against the previous ones; null when usual, uncertain or a new price. */
export function detectAnomaly(source: AnomalySource): Anomaly | null {
	const sorted = [...source.occurrences].filter((o) => o.amount > 0).sort((a, b) => a.date.localeCompare(b.date));
	if (sorted.length < ANOMALY_MIN_OCCURRENCES) return null;
	const last = sorted[sorted.length - 1]!;
	const previous = sorted.slice(0, -1);
	const before = previous[previous.length - 1]!;
	if (Math.abs(last.amount - before.amount) <= SAME_PRICE * before.amount) return null;
	const amounts = previous.map((o) => o.amount);
	const usual = median(amounts);
	if (usual <= 0) return null;
	const gap = Math.abs(last.amount - usual);
	if (gap <= ANOMALY_MIN_PCT * usual || gap <= ANOMALY_MAD_FACTOR * mad(amounts, usual)) return null;
	return { series: source.series, label: source.label, date: last.date, amount: r2(last.amount), usual: r2(usual), deviation: r2((last.amount - usual) / usual), count: previous.length };
}

/** Every unusual last amount, the largest gaps first. */
export function detectAnomalies(sources: readonly AnomalySource[]): Anomaly[] {
	return sources.flatMap((s) => detectAnomaly(s) ?? []).sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation) || a.label.localeCompare(b.label, 'fr'));
}

/** What an acknowledgement covers: this series at this amount (a new spike alerts again). */
export function anomalyKey(a: Pick<Anomaly, 'series' | 'amount'>): string {
	return `${a.series}@${a.amount}`;
}

/** « +44 % » / « −18 % ». */
export function deviationText(deviation: number): string {
	const pct = Math.round(Math.abs(deviation) * 100);
	return `${deviation > 0 ? '+' : '−'}${pct} %`;
}
