import { localDay } from './climate';
import { mean } from './forecast';
import { expectedGas, waterFactors, type HeatingSignature } from './gasUses';
import type { DayCost } from './energyGlance';
import { addDays, type Reading } from './linky';
import type { MieleCycle } from './miele';

/**
 * Small measured facts around the essential view's days (pure module, testable with tsx): what
 * explains a costly day, the gas a reliable heating signature expects for each day's weather, the
 * recent indoor temperature and the last week against the same week a year before (gas at equal
 * weather). Nothing is inferred: a fact without its data is left out.
 */

/** A day's energy this much over its own usual (the 7 days before, or the gas the weather explains) is painted amber, when a measured cause explains it. */
export const HIGH_DAY = 1.5;
/** Day of the month from which a month is carried to its end at the mean of its read days. */
export const MONTH_END_FROM = 10;

/** Outdoor gap (°C) worth naming as the cause of a costly gas day. */
export const REASON_COLDER = 2;
/** Smallest Miele cycle named (kWh). */
export const REASON_CYCLE_KWH = 0.3;
/** A plug is named when its day is this much over its own usual, and by at least REASON_PLUG_WH. */
export const REASON_PLUG_RATIO = 1.3;
export const REASON_PLUG_WH = 300;

export interface PlugDays {
	name: string;
	/** Wh per day. */
	days: Readonly<Record<string, number>>;
}

const kwhText = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kWh`;

/** The 7 values before `day` that exist, oldest first. */
function before(day: string, of: (d: string) => number | undefined): number[] {
	return Array.from({ length: 7 }, (_, i) => of(addDays(day, i - 7))).filter((v): v is number => typeof v === 'number');
}

/** kWh of the Miele cycles per appliance name and local day. */
export type CycleDays = ReadonlyMap<string, ReadonlyMap<string, number>>;

/** The Miele cycles' kWh per appliance name and local day (built once for all the days asked), cycles without kWh left out. */
export function cycleDays(cycles: readonly MieleCycle[]): CycleDays {
	const out = new Map<string, Map<string, number>>();
	for (const c of cycles) {
		const at = Date.parse(c.start);
		if (c.kwh === null || !Number.isFinite(at)) continue;
		const d = localDay(at);
		const of = out.get(c.name) ?? new Map<string, number>();
		of.set(d, (of.get(d) ?? 0) + c.kwh);
		out.set(c.name, of);
	}
	return out;
}

/** Measured causes of a costly day, biggest first, two at most, an appliance named once (a Miele and a plug of the same name); `cycles` from cycleDays. */
export function dayReasons(day: string, energy: 'gas' | 'elec', data: { temps: Readonly<Record<string, number>>; cycles: CycleDays; plugs: readonly PlugDays[] }): string[] {
	if (energy === 'gas') {
		const t = data.temps[day];
		const usual = before(day, (d) => data.temps[d]);
		if (t === undefined || usual.length < 3) return [];
		const gap = mean(usual) - t;
		return gap >= REASON_COLDER ? [`${Math.round(gap)} °C plus froid que d’habitude`] : [];
	}
	const out: [number, string, string][] = [];
	for (const [name, of] of data.cycles) {
		const kwh = of.get(day) ?? 0;
		const extra = kwh - mean(Array.from({ length: 7 }, (_, i) => of.get(addDays(day, i - 7)) ?? 0));
		if (kwh >= REASON_CYCLE_KWH && extra >= REASON_CYCLE_KWH) out.push([extra * 1000, `${name} ${kwhText(kwh)}`, name.trim().toLowerCase()]);
	}
	for (const p of data.plugs) {
		const wh = p.days[day];
		const usual = before(day, (d) => p.days[d]);
		if (wh === undefined || usual.length < 3) continue;
		const extra = wh - mean(usual);
		if (extra >= REASON_PLUG_WH && wh > mean(usual) * REASON_PLUG_RATIO) out.push([extra, `${p.name} +${kwhText(extra / 1000)}`, p.name.trim().toLowerCase()]);
	}
	const named = new Set<string>();
	return out
		.sort((a, b) => b[0] - a[0])
		.filter(([, , name]) => !named.has(name) && !!named.add(name))
		.slice(0, 2)
		.map(([, t]) => t);
}

/**
 * The 7 days ending on `end` against a year before, both at today's prices (consumption only):
 * electricity against the same weekdays 52 weeks before (its 14 days read); gas only through
 * `gasWeather`, the same dates a year before brought to this week's temperatures by a reliable
 * heating signature (weatherByRange). Null when neither energy compares.
 */
export function lastYearWeek(
	elec: readonly Reading[],
	prices: { gas: number | null; elec: number | null },
	end: string,
	gasWeather: { kwh: number; adjusted: number; days: number } | null = null
): { now: number; then: number; change: number; energies: ('gas' | 'elec')[] } | null {
	let now = 0;
	let then = 0;
	const energies: ('gas' | 'elec')[] = [];
	if (prices.gas && prices.gas > 0 && gasWeather && gasWeather.days >= 7 && gasWeather.adjusted > 0) {
		now += gasWeather.kwh * prices.gas;
		then += gasWeather.adjusted * prices.gas;
		energies.push('gas');
	}
	const price = prices.elec;
	if (price && price > 0 && elec.length) {
		const by = new Map(elec.slice(-400).map(([d, wh]) => [d, wh]));
		const week = (from: string) => {
			const wh = Array.from({ length: 7 }, (_, i) => by.get(addDays(from, i)));
			return wh.every((x) => x !== undefined) ? (wh as number[]).reduce((s, x) => s + (x / 1000) * price, 0) : null;
		};
		const a = week(addDays(end, -6));
		const b = week(addDays(end, -6 - 364));
		if (a !== null && b !== null) {
			now += a;
			then += b;
			energies.push('elec');
		}
	}
	return energies.length && then > 0 ? { now, then, change: now / then - 1, energies } : null;
}

/**
 * Gas kWh a (reliable) heating signature expects on each of `days` at its mean outdoor temperature,
 * with that day's hot water factor, and the temperature; days without one are left out.
 */
export function expectedGasDays(days: readonly string[], temps: Readonly<Record<string, number>>, sig: HeatingSignature): Map<string, { kwh: number; t: number }> {
	const known = days.filter((d) => temps[d] !== undefined);
	const factors = waterFactors(known, temps);
	return new Map(known.map((d) => [d, { kwh: expectedGas(sig, temps[d]!, factors.get(d)), t: temps[d]! }]));
}

/** Mean indoor °C of the `days` days before `today` that have one (`of`, e.g. indoorMean), one decimal; null with fewer than `min` of them. */
export function recentIndoor(of: (day: string) => number | null, today: string, days = 7, min = 3): { mean: number; days: number } | null {
	const known = Array.from({ length: days }, (_, i) => of(addDays(today, -1 - i))).filter((t): t is number => t !== null);
	return known.length >= min ? { mean: Math.round(mean(known) * 10) / 10, days: known.length } : null;
}

/**
 * With a reliable heating signature, a gas day HIGH_DAY times over what the weather explains is its
 * own measured cause: « +62 % vs attendu à 9 °C » (`expected`: the signature's cost at its mean
 * temperature `t`); null under that.
 */
export function gasWeatherReason(euros: number, expected: { euros: number; t: number }): string | null {
	if (!(expected.euros > 0) || euros < expected.euros * HIGH_DAY) return null;
	return `+${Math.round((euros / expected.euros - 1) * 100)} % vs attendu à ${Math.round(expected.t)} °C`;
}

/**
 * A month's cost carried to its end at the mean of its read days (`total` over `days`, the latest on
 * `day`): the rough month end of an energy without a weather model; null before MONTH_END_FROM or
 * with fewer than MONTH_END_FROM − 2 read days.
 */
export function monthEndFromMean(day: string, total: number, days: number): number | null {
	if (Number(day.slice(8, 10)) < MONTH_END_FROM || days < MONTH_END_FROM - 2) return null;
	const length = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0)).getUTCDate();
	return (total / days) * length;
}

/** What the read days of a month cost, consumption only (no subscription, settlement nor forecast). */
export interface MonthConsumed {
	/** YYYY-MM. */
	month: string;
	/** Last day counted (the latest read day). */
	to: string;
	/** Sum per energy; null for an energy not shown. */
	gas: number | null;
	elec: number | null;
	total: number;
	/** Days from the 1st to `to` an energy shown has not read. */
	missing: number;
}

/**
 * The plain sum of the daily consumption costs from the 1st of `to`'s month to `to` (included),
 * each energy of `meters` on its read days; null when nothing of that month is read.
 */
export function monthConsumed(rows: readonly DayCost[], meters: { gas: boolean; elec: boolean }, to: string): MonthConsumed | null {
	const month = to.slice(0, 7);
	const by = new Map(rows.map((r) => [r.day, r]));
	const energies = (['gas', 'elec'] as const).filter((e) => meters[e]);
	const sums = { gas: 0, elec: 0 };
	const seen = { gas: false, elec: false };
	let read = 0;
	let missing = 0;
	for (let day = `${month}-01`; day <= to; day = addDays(day, 1)) {
		const r = by.get(day);
		let gap = false;
		for (const e of energies) {
			const v = r?.[e] ?? null;
			if (v === null) gap = true;
			else {
				sums[e] += v;
				seen[e] = true;
				read++;
			}
		}
		if (gap) missing++;
	}
	if (!read) return null;
	return { month, to, gas: seen.gas ? sums.gas : null, elec: seen.elec ? sums.elec : null, total: sums.gas + sums.elec, missing };
}
