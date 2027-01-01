import { yearBeforeDay, type HomeEquipment, type Reading } from './linky';
import { DJU_BASE, expectedGas, heatingSignature, waterFactors, type HeatingSignature } from './gasUses';
import type { EnergyInsight } from './energyInsights';

/**
 * Consumption compared with the same days a year before at equal weather (degree-day method): the
 * heating signature tells what last year's days would have used at this year's temperatures, so a
 * milder winter no longer passes for a saving. Gas always; electricity when the heating is electric.
 */

/** Change under which the comparison reads as stable (model noise, a few absent days). */
export const WEATHER_NOISE = 0.03;
/** Paired days a month needs for its own line, and a period for its insight. */
export const MONTH_MIN_DAYS = 7;
export const PERIOD_MIN_DAYS = 14;
/** Share of the day-to-day spread the signature must explain before it corrects anything. */
export const MIN_R2 = 0.8;

export interface WeatherComparison {
	/** kWh measured on the paired days. */
	kwh: number;
	/** kWh of the same days a year before. */
	before: number;
	/** The same days a year before brought to this year's temperatures: before + model(this year) − model(last year). */
	adjusted: number;
	days: number;
	/** Heating degree days (base DJU_BASE) of the paired days, this year and a year before. */
	dju: number;
	djuBefore: number;
}

const sum = (v: readonly number[]) => v.reduce((s, x) => s + x, 0);

export { yearBeforeDay };

/** kWh a day the signature expects at a mean temperature `t` (`factor`: the day's waterFactor). */
export const expectedDay = expectedGas;


/**
 * Each month's days paired with the same days a year before, both read and with a temperature: their
 * kWh and the year before's kWh corrected by the signature for the temperature gap (hot water too,
 * through the cold-water factor). Months under MONTH_MIN_DAYS paired days are left out.
 */
export function weatherByMonth(readings: readonly Reading[], temps: Readonly<Record<string, number>>, sig: HeatingSignature): Map<string, WeatherComparison> {
	const out = pairedComparisons(readings, temps, sig, () => true, (day) => day.slice(0, 7));
	for (const [month, m] of out) if (m.days < MONTH_MIN_DAYS) out.delete(month);
	return out;
}

/**
 * The days [from, to] paired with the same days a year before, as weatherByMonth does for a month
 * (null under `minDays` paired days).
 */
export function weatherByRange(readings: readonly Reading[], temps: Readonly<Record<string, number>>, sig: HeatingSignature, from: string, to: string, minDays = MONTH_MIN_DAYS): WeatherComparison | null {
	const c = pairedComparisons(readings, temps, sig, (day) => day >= from && day <= to, () => '').get('');
	return c && c.days >= minDays ? c : null;
}

/** Read days kept by `keep`, paired with a year before, both with a temperature, summed by `group`. */
function pairedComparisons(readings: readonly Reading[], temps: Readonly<Record<string, number>>, sig: HeatingSignature, keep: (day: string) => boolean, group: (day: string) => string): Map<string, WeatherComparison> {
	const wh = new Map(readings);
	const pairs: [string, string][] = [];
	for (const [day] of readings) {
		if (!keep(day)) continue;
		const before = yearBeforeDay(day);
		if (before && wh.has(before) && temps[day] !== undefined && temps[before] !== undefined) pairs.push([day, before]);
	}
	const factors = waterFactors(pairs.flat(), temps);
	const model = (d: string) => expectedDay(sig, temps[d]!, factors.get(d));
	const out = new Map<string, WeatherComparison>();
	for (const [day, before] of pairs) {
		const key = group(day);
		const m = out.get(key) ?? { kwh: 0, before: 0, adjusted: 0, days: 0, dju: 0, djuBefore: 0 };
		const was = wh.get(before)! / 1000;
		m.kwh += wh.get(day)! / 1000;
		m.before += was;
		m.adjusted += was + model(day) - model(before);
		m.days++;
		m.dju += Math.max(0, DJU_BASE - temps[day]!);
		m.djuBefore += Math.max(0, DJU_BASE - temps[before]!);
		out.set(key, m);
	}
	return out;
}

/** Comparisons of several months added up (null when none). */
export function combineComparisons(list: readonly WeatherComparison[]): WeatherComparison | null {
	if (!list.length) return null;
	const add = (k: keyof WeatherComparison) => sum(list.map((c) => c[k]));
	return { kwh: add('kwh'), before: add('before'), adjusted: add('adjusted'), days: add('days'), dju: add('dju'), djuBefore: add('djuBefore') };
}

/** Raw change (kwh / before − 1) and change at equal weather (kwh / adjusted − 1); null without a base. */
export function changes(c: WeatherComparison): { raw: number; normal: number } | null {
	return c.before > 0 && c.adjusted > 0 ? { raw: c.kwh / c.before - 1, normal: c.kwh / c.adjusted - 1 } : null;
}

/**
 * Signature of the daily electricity against the temperature, for a home heated by electricity
 * (null otherwise): no gas cooking nor gas hot water in it, so the base is the whole non-heating use.
 */
export function electricSignature(readings: readonly Reading[], temps: Readonly<Record<string, number>>, home: HomeEquipment): HeatingSignature | null {
	if (home.heating !== 'electric') return null;
	return heatingSignature(readings, temps, { ...home, cooking: 'electric', hotWater: 'electric' });
}

/** kWh of the last 365 days of readings (scaled to a year when fewer days were read; null under 300). */
export function yearKwh(readings: readonly Reading[]): number | null {
	const last = readings.slice(-365);
	return last.length >= 300 ? (sum(last.map(([, wh]) => wh)) / 1000) * (365 / last.length) : null;
}

const pct = (n: number) => {
	const p = Math.round(Math.abs(n) * 100);
	return p === 0 ? '0 %' : `${n > 0 ? '+' : '−'}${p} %`;
};

/** Short tooltip value of a month: « +4 % (brut +12 %) ». */
export function changeLabel(c: WeatherComparison): string | null {
	const ch = changes(c);
	return ch ? `${pct(ch.normal)} (brut ${pct(ch.raw)})` : null;
}

export interface WeatherInsightInput {
	energy: 'gas' | 'elec';
	comparison: WeatherComparison | null;
	sig: HeatingSignature;
	/** Price of a kWh (null: no euros). */
	price: number | null;
	/** kWh of the last year, for the euros a year at stake. */
	year: number | null;
	/** Formats euros (masked in privacy mode). */
	money: (n: number) => string;
}

/**
 * Insight of the period against the same days a year before at equal weather: warn when the use
 * rose beyond WEATHER_NOISE, good when it fell, info when stable; euros a year at stake = the last
 * year's kWh × the share the use changed by × the price. Null under PERIOD_MIN_DAYS paired days or
 * with a signature explaining under MIN_R2 of the spread.
 */
export function weatherInsight({ energy, comparison: c, sig, price, year, money }: WeatherInsightInput): EnergyInsight | null {
	if (!c || c.days < PERIOD_MIN_DAYS || sig.r2 < MIN_R2) return null;
	const ch = changes(c);
	if (!ch) return null;
	const name = energy === 'gas' ? 'Gaz' : 'Électricité';
	const tone = ch.normal > WEATHER_NOISE ? 'warn' : ch.normal < -WEATHER_NOISE ? 'good' : 'info';
	const stake = tone !== 'info' && price && year ? Math.abs(year * (ch.normal / (1 + ch.normal)) * price) : undefined;
	const text =
		tone === 'info'
			? `${name} stable à météo égale (${pct(ch.normal)}, brut ${pct(ch.raw)})`
			: `${name} à météo égale : ${pct(ch.normal)} (brut ${pct(ch.raw)})`;
	const kwh = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} kWh`;
	const dec = (n: number, digits: number) => n.toLocaleString('fr-FR', { maximumFractionDigits: digits });
	const colder = c.dju > c.djuBefore ? 'plus froids' : 'plus doux';
	const detail = [
		`${c.days} jours de la période comparés aux mêmes jours un an avant : ${kwh(c.kwh)} contre ${kwh(c.before)} (brut ${pct(ch.raw)}).`,
		`Ces jours ont été ${colder} cette année (${dec(c.dju, 0)} DJU contre ${dec(c.djuBefore, 0)}, base ${DJU_BASE} °C).`,
		`La signature ${energy === 'gas' ? 'du gaz' : 'de l’électricité'} (${dec(sig.slope, 1)} kWh par degré sous ${dec(sig.threshold, 1)} °C, ${dec(sig.base, 1)} kWh/j hors chauffage, R² ${dec(sig.r2, 2)}) ramène l’an passé aux températures de cette année : ${kwh(c.adjusted)} attendus, d’où ${pct(ch.normal)} à météo égale.`,
		stake !== undefined ? `Enjeu sur un an : ${kwh(year! * Math.abs(ch.normal / (1 + ch.normal)))} à ${dec(price!, 4)} €/kWh ≈ ${money(stake)}.` : ''
	]
		.filter(Boolean)
		.join(' ');
	return { id: `weather-${energy}`, tone, text, detail, ...(stake !== undefined ? { euros: stake } : {}) };
}
