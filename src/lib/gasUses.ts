import { addDays, type HomeEquipment, type Reading } from './linky';

/**
 * Gas per day against the outdoor temperature (degree-day method), in three parts: cooking (a daily
 * amount from the household size and the cooking appliances), hot water (a level scaled each day by
 * the cold-water temperature, which follows the outdoor mean of the last 30 days: colder water in
 * winter needs more gas) and heating growing with each degree below a threshold. Days far from the
 * fit (absences, a guest week) are left out of it once.
 */
export interface HeatingSignature {
	/** Mean kWh a day without heating (hot water and cooking) over the fitted days. */
	base: number;
	/** Hot water kWh a day at the mean cold-water temperature (see waterFactor). */
	water: number;
	/** Cooking kWh a day (from the household, not fitted). */
	cooking: number;
	/** Heating kWh a day per degree under the threshold. */
	slope: number;
	/** Mean outdoor °C under which the heating runs. */
	threshold: number;
	/** Share of the day-to-day spread the fit explains (0–1). */
	r2: number;
	days: number;
	/** Days left out of the fit, far from it (absences…). */
	outliers: number;
	/** People counted for the cooking (the one answered, else the French mean). */
	persons: number;
	/** Hot water is on gas (answered or not answered): its level follows the cold-water temperature. */
	gasWater: boolean;
}

/** Days with both a gas reading and a temperature needed, and the spread of temperatures (°C). */
const MIN_DAYS = 30;
const MIN_SPREAD = 8;
/** Hot water set point and yearly mean cold-water temperature (°C). */
const HOT = 50;
const COLD_MEAN = 12;
/** Mean household size in France (INSEE). */
export const DEFAULT_PERSONS = 2.2;
/** Gas hob kWh a year: a fixed part and a part per person (supplier averages, about 200 kWh for two). */
const HOB_BASE = 70;
const HOB_PER_PERSON = 55;
/** A gas oven beside the hob adds about half. */
const OVEN_FACTOR = 1.5;
/** Residuals beyond this many standard deviations leave the fit. */
const OUTLIER_SIGMAS = 2.5;

const sum = (v: readonly number[]) => v.reduce((s, x) => s + x, 0);

/** Gas days (Wh) paired with their mean temperature. */
export function gasPoints(gas: readonly Reading[], temps: Readonly<Record<string, number>>): { day: string; t: number; kwh: number }[] {
	return gas.filter(([d]) => temps[d] !== undefined).map(([day, wh]) => ({ day, t: temps[day]!, kwh: wh / 1000 }));
}

/** Cooking kWh a day on gas for a household: none unless the hob is on gas. */
export function cookingPerDay(home: HomeEquipment | undefined): number {
	const fuel = home?.cooking;
	if (fuel !== 'gas' && fuel !== 'mixed') return 0;
	const persons = home?.persons ?? DEFAULT_PERSONS;
	return ((HOB_BASE + HOB_PER_PERSON * persons) * (fuel === 'gas' ? OVEN_FACTOR : 1)) / 365;
}

/**
 * Hot water need of each day relative to the year mean: (set point − cold water) / (set point − mean
 * cold water), the cold water following the outdoor mean of the 30 days before (half of it plus 5.5 °C,
 * between 5 and 20 °C); 1 for a day without enough temperatures around.
 */
export function waterFactors(days: readonly string[], temps: Readonly<Record<string, number>>): Map<string, number> {
	const sorted = Object.keys(temps).sort();
	const values = sorted.map((d) => temps[d]!);
	const prefix = [0];
	for (const v of values) prefix.push(prefix.at(-1)! + v);
	const out = new Map<string, number>();
	for (const day of days) {
		const end = lowerBound(sorted, day);
		const start = lowerBound(sorted, addDays(day, -30));
		const n = end - start;
		if (n < 10) {
			out.set(day, 1);
			continue;
		}
		const mean = (prefix[end]! - prefix[start]!) / n;
		const cold = Math.min(20, Math.max(5, 0.5 * mean + 5.5));
		out.set(day, (HOT - cold) / (HOT - COLD_MEAN));
	}
	return out;
}

/**
 * Least-squares fit of kWh − cooking = water × waterFactor + slope × max(0, threshold − T), the
 * threshold tried every half degree from 12 to 20 °C, both parts kept non-negative; then once more
 * without the days beyond 2.5 standard deviations. Null under MIN_DAYS paired days, a spread under
 * MIN_SPREAD °C, or no heating seen.
 */
export function heatingSignature(gas: readonly Reading[], temps: Readonly<Record<string, number>>, home?: HomeEquipment): HeatingSignature | null {
	const pts = gasPoints(gas, temps);
	if (pts.length < MIN_DAYS) return null;
	const ts = pts.map((p) => p.t);
	if (Math.max(...ts) - Math.min(...ts) < MIN_SPREAD) return null;
	const gasWater = home?.hotWater === undefined || home.hotWater === 'gas';
	const factors = waterFactors(
		pts.map((p) => p.day),
		temps
	);
	const f = pts.map((p) => (gasWater ? factors.get(p.day)! : 1));
	const summer = pts.filter((p) => p.t >= 20).map((p) => p.kwh).sort((a, b) => a - b);
	const cap = summer.length >= 10 ? 0.5 * summer[Math.floor(summer.length / 2)]! : Infinity;
	const cooking = Math.min(cookingPerDay(home), cap);
	const persons = home?.persons ?? DEFAULT_PERSONS;
	const ys = pts.map((p) => p.kwh);
	const first = fitOn(pts.map((_, i) => i), ys, ts, f, cooking);
	if (!first) return null;
	const residuals = pts.map((_, i) => ys[i]! - predict(first, ts[i]!, f[i]!, cooking));
	const sigma = Math.sqrt(sum(residuals.map((r) => r * r)) / residuals.length);
	const kept = pts.map((_, i) => i).filter((i) => Math.abs(residuals[i]!) <= OUTLIER_SIGMAS * sigma);
	const best = kept.length >= MIN_DAYS && kept.length < pts.length ? (fitOn(kept, ys, ts, f, cooking) ?? first) : first;
	const used = best === first ? pts.map((_, i) => i) : kept;
	const my = sum(used.map((i) => ys[i]!)) / used.length;
	const sst = sum(used.map((i) => (ys[i]! - my) ** 2));
	const sse = sum(used.map((i) => (ys[i]! - predict(best, ts[i]!, f[i]!, cooking)) ** 2));
	return {
		base: cooking + best.water * (sum(used.map((i) => f[i]!)) / used.length),
		water: best.water,
		cooking,
		slope: best.slope,
		threshold: best.threshold,
		r2: sst ? Math.max(0, 1 - sse / sst) : 0,
		days: used.length,
		outliers: pts.length - used.length,
		persons,
		gasWater
	};
}

type Fit = { water: number; slope: number; threshold: number };

const predict = (fit: Fit, t: number, f: number, cooking: number) => cooking + fit.water * f + fit.slope * Math.max(0, fit.threshold - t);

/** Best non-negative fit over the threshold grid on the days `idx`. */
function fitOn(idx: readonly number[], ys: readonly number[], ts: readonly number[], f: readonly number[], cooking: number): Fit | null {
	let best: Fit | null = null;
	let bestSse = Infinity;
	for (let threshold = 12; threshold <= 20; threshold += 0.5) {
		let a11 = 0;
		let a12 = 0;
		let a22 = 0;
		let b1 = 0;
		let b2 = 0;
		for (const i of idx) {
			const x1 = f[i]!;
			const x2 = Math.max(0, threshold - ts[i]!);
			const y = ys[i]! - cooking;
			a11 += x1 * x1;
			a12 += x1 * x2;
			a22 += x2 * x2;
			b1 += x1 * y;
			b2 += x2 * y;
		}
		if (!a22) continue;
		const det = a11 * a22 - a12 * a12;
		let water = det ? (b1 * a22 - b2 * a12) / det : 0;
		let slope = det ? (a11 * b2 - a12 * b1) / det : b2 / a22;
		if (water < 0) {
			water = 0;
			slope = b2 / a22;
		} else if (slope < 0) {
			slope = 0;
			water = a11 ? b1 / a11 : 0;
		}
		if (slope <= 0) continue;
		let sse = 0;
		for (const i of idx) sse += (ys[i]! - cooking - water * f[i]! - slope * Math.max(0, threshold - ts[i]!)) ** 2;
		if (sse < bestSse) {
			bestSse = sse;
			best = { water, slope, threshold };
		}
	}
	return best;
}

export interface GasDaySplit {
	heating: number;
	water: number;
	cooking: number;
}

/**
 * Heating, hot water and cooking of one gas day (`factor`: its waterFactor): at or above the
 * threshold everything is hot water and cooking; below it they come first at their expected level,
 * shared in proportion when the day has less.
 */
export function splitGasDay(kwh: number, t: number, sig: HeatingSignature, factor = 1): GasDaySplit {
	const water = sig.water * (sig.gasWater ? factor : 1);
	const expected = water + sig.cooking;
	const base = t >= sig.threshold ? kwh : Math.min(kwh, expected);
	const cooking = t >= sig.threshold ? Math.min(sig.cooking, kwh) : expected ? (base * sig.cooking) / expected : 0;
	return { heating: kwh - base, water: base - cooking, cooking };
}

/** Gas kWh the signature expects on a day at mean °C `t` (`factor`: its waterFactor). */
export function expectedGas(sig: HeatingSignature, t: number, factor = 1): number {
	return sig.cooking + sig.water * (sig.gasWater ? factor : 1) + sig.slope * Math.max(0, sig.threshold - t);
}

/** Heating, hot water and cooking kWh of each month of gas readings, days without temperature left out. */
export function gasMonthUses(gas: readonly Reading[], temps: Readonly<Record<string, number>>, sig: HeatingSignature): Map<string, GasDaySplit> {
	const out = new Map<string, GasDaySplit>();
	const days = gas.filter(([d]) => temps[d] !== undefined).map(([d]) => d);
	const factors = waterFactors(days, temps);
	for (const [day, wh] of gas) {
		if (temps[day] === undefined) continue;
		const s = splitGasDay(wh / 1000, temps[day], sig, factors.get(day));
		const m = out.get(day.slice(0, 7)) ?? { heating: 0, water: 0, cooking: 0 };
		m.heating += s.heating;
		m.water += s.water;
		m.cooking += s.cooking;
		out.set(day.slice(0, 7), m);
	}
	return out;
}

/**
 * Heating kWh a year saved by 1 °C less indoors (the threshold one degree lower), over the last
 * year of temperatures before `today` (scaled to 365 days when shorter; null under 300 days).
 */
export function oneDegreeSaving(sig: HeatingSignature, temps: Readonly<Record<string, number>>, today: string): number | null {
	const year = Object.entries(temps).filter(([d]) => d < today && d >= `${Number(today.slice(0, 4)) - 1}${today.slice(4)}`);
	if (year.length < 300) return null;
	const degrees = sum(year.map(([, t]) => Math.min(1, Math.max(0, sig.threshold - t))));
	return (sig.slope * degrees * 365) / year.length;
}

/** Base of the heating degree days (°C, the French convention). */
export const DJU_BASE = 18;

/** Heating degree days (base DJU_BASE) of some daily mean temperatures. */
export function degreeDays(temps: readonly number[]): number {
	return sum(temps.map((t) => Math.max(0, DJU_BASE - t)));
}

/** Index of the first key not below `day` in sorted keys. */
function lowerBound(sorted: readonly string[], day: string): number {
	let lo = 0;
	let hi = sorted.length;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (sorted[mid]! < day) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}
