/**
 * Pure SVG geometry shared by the hand-made charts (testable outside the browser).
 */

/**
 * Bar anchored on a baseline with only its far end rounded (data end), radius capped by half the
 * width and by the bar length. `yBase` is the baseline, `yEnd` the value end (above or below).
 */
export function barPath(x: number, width: number, yBase: number, yEnd: number, radius = 4): string {
	const h = Math.abs(yEnd - yBase);
	if (h < 0.01 || width <= 0) return '';
	const r = Math.max(0, Math.min(radius, width / 2, h));
	const up = yEnd < yBase;
	const s = up ? 1 : -1;
	const x0 = x;
	const x1 = x + width;
	const f = (n: number) => Math.round(n * 100) / 100;
	return [
		`M${f(x0)},${f(yBase)}`,
		`L${f(x0)},${f(yEnd + s * r)}`,
		`Q${f(x0)},${f(yEnd)} ${f(x0 + r)},${f(yEnd)}`,
		`L${f(x1 - r)},${f(yEnd)}`,
		`Q${f(x1)},${f(yEnd)} ${f(x1)},${f(yEnd + s * r)}`,
		`L${f(x1)},${f(yBase)}`,
		'Z'
	].join(' ');
}

/** Relative change (%) between two values, null when the reference is zero or the sign flips (meaningless then). */
export function changePct(previous: number, current: number): number | null {
	if (!Number.isFinite(previous) || previous === 0 || previous * current < 0) return null;
	return Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
}

/**
 * Index of the series whose point at `index` is closest to `y` (pixels), or null when none is
 * within `maxDistance`. Used to focus a curve under the pointer.
 */
export function nearestSeries(ys: readonly (readonly number[])[], index: number, y: number, maxDistance = 18): number | null {
	let best: number | null = null;
	let bestD = maxDistance;
	ys.forEach((s, k) => {
		const v = s[index];
		if (v === undefined) return;
		const d = Math.abs(v - y);
		if (d <= bestD) {
			bestD = d;
			best = k;
		}
	});
	return best;
}

/**
 * Element-wise interpolation of two number arrays. A length change cannot be interpolated
 * meaningfully, so it jumps straight to the target.
 */
export function interpolateArrays(a: readonly number[], b: readonly number[]): (t: number) => number[] {
	if (a.length !== b.length) return () => [...b];
	return (t) => b.map((v, i) => a[i]! + (v - a[i]!) * t);
}

const MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'short', timeZone: 'UTC' });

/** Under this slot width (px) only every other day number is written. */
export const DAY_NUMBER_MIN_SLOT = 18;
/** Under this slot width the numbers beside a « 1 nov. » give it room. */
export const MONTH_LABEL_MIN_SLOT = 30;

/**
 * Day number written under each of `days` (« 1 nov. » on the 1st of a month, and with `monthAtStart`
 * on the first day too unless a 1st follows within two days), null where left out: every other one in
 * slots under DAY_NUMBER_MIN_SLOT (counted from the 1st, else from `last`, the latest read day), and
 * the neighbours of a day with its month in slots under MONTH_LABEL_MIN_SLOT.
 */
export function dayNumbers(days: readonly string[], slot: number, last: number, monthAtStart = false): (string | null)[] {
	const firstAt = days.findIndex((d) => d.endsWith('-01'));
	const startLabel = monthAtStart && !(firstAt >= 0 && firstAt <= 2);
	const withMonth = (i: number) => (days[i]?.endsWith('-01') ?? false) || (startLabel && i === 0);
	const anchor = firstAt >= 0 ? firstAt : last;
	return days.map((day, i) => {
		const n = String(Number(day.slice(8, 10)));
		if (withMonth(i)) return `${n} ${MONTH.format(new Date(`${day}T12:00:00Z`))}`;
		if (slot < DAY_NUMBER_MIN_SLOT && (((i - anchor) % 2) + 2) % 2 !== 0) return null;
		if (slot < MONTH_LABEL_MIN_SLOT && (withMonth(i - 1) || withMonth(i + 1))) return null;
		return n;
	});
}

/**
 * Height of each of `temps` between `top` and `bottom` on a round scale (5 °C steps, 10 °C past a
 * 20 °C range, at least 10 °C tall), null where unknown; with the scale's ends (°C) and ticks, coldest first.
 */
export function tempScale(temps: readonly (number | null)[], top: number, bottom: number): { ys: (number | null)[]; lo: number; hi: number; ticks: { y: number; label: string }[] } | null {
	const known = temps.filter((t): t is number => t !== null);
	if (known.length < 2) return null;
	const min = Math.min(...known);
	const max = Math.max(...known);
	const step = max - min > 20 ? 10 : 5;
	let lo = Math.floor(min / step) * step;
	let hi = Math.ceil(max / step) * step;
	while (hi - lo < 10) {
		if (max - lo < hi - min) lo -= step;
		else hi += step;
	}
	const yOf = (t: number) => bottom - ((t - lo) / (hi - lo)) * (bottom - top);
	const ticks = [];
	for (let t = lo; t <= hi; t += step) ticks.push({ y: yOf(t), label: `${t}°` });
	return { ys: temps.map((t) => (t === null ? null : yOf(t))), lo, hi, ticks };
}

/**
 * Monotone cubic pieces through `points` (one « M…C… » per gap, as d3's curveMonotoneX): smooth, yet
 * never above or below its two ends, so the curve shows no temperature that was not measured.
 */
export function smoothPieces(points: readonly { x: number; y: number }[]): string[] {
	const n = points.length;
	if (n < 2) return [];
	const h = points.slice(1).map((p, i) => p.x - points[i]!.x);
	const s = points.slice(1).map((p, i) => (p.y - points[i]!.y) / (h[i] || 1));
	const m = points.map((_, i) => {
		if (i === 0 || i === n - 1) return 0;
		const p = (s[i - 1]! * h[i]! + s[i]! * h[i - 1]!) / (h[i - 1]! + h[i]!);
		return (Math.sign(s[i - 1]!) + Math.sign(s[i]!)) * Math.min(Math.abs(s[i - 1]!), Math.abs(s[i]!), 0.5 * Math.abs(p)) || 0;
	});
	if (n > 2) {
		m[0] = (3 * s[0]! - m[1]!) / 2;
		m[n - 1] = (3 * s[n - 2]! - m[n - 2]!) / 2;
	} else m[0] = m[1] = s[0]!;
	const f = (v: number) => Math.round(v * 10) / 10;
	return h.map((dx, i) => {
		const a = points[i]!;
		const b = points[i + 1]!;
		const t = dx / 3;
		return `M${f(a.x)},${f(a.y)}C${f(a.x + t)},${f(a.y + t * m[i]!)} ${f(b.x - t)},${f(b.y - t * m[i + 1]!)} ${f(b.x)},${f(b.y)}`;
	});
}
