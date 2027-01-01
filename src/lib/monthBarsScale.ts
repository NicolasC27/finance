/**
 * Vertical range of the monthly savings bars: set by the complete months (and the thin second series),
 * so a running month (salary in, most spending still to come) cannot stretch the scale and flatten the
 * others. A partial month beyond the range is drawn cut at its edge (`clipped`); when every month is
 * partial the range covers them all.
 */
export interface BarScale {
	min: number;
	max: number;
}

export function barScale(values: readonly number[], secondary: readonly number[], partial: readonly number[]): BarScale {
	const kept = values.filter((_, i) => !partial.includes(i));
	const base = kept.length > 0 ? [...kept, ...secondary] : [...values, ...secondary];
	return { min: Math.min(0, ...base), max: Math.max(0, ...base) };
}

/** Value drawn for a bar: inside the range. */
export function clampToScale(value: number, scale: BarScale): number {
	return Math.min(scale.max, Math.max(scale.min, value));
}

/** True when the bar's value lies beyond the range and is drawn cut. */
export function clipped(value: number, scale: BarScale): boolean {
	return value > scale.max || value < scale.min;
}
