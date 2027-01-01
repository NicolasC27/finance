import { addDays, addMonths, daysBetween, type Reading } from './linky';
import { DJU_BASE, degreeDays, expectedGas, splitGasDay, waterFactors, type HeatingSignature } from './gasUses';
import { median } from './forecast';
import { shortMonth } from './rangeCalendar';
import { MIN_R2, MONTH_MIN_DAYS, changes, weatherByRange, yearBeforeDay } from './weatherNormal';
import { nightLows, rangeStandby } from './standby';
import { stepOf, weekdayOf } from './energyCalendar';
import type { AbnormalDay } from './energyAbsences';

/**
 * Energy explorer of the Énergie page (pure): the daily rows of both energies with the outdoor
 * temperature on one time axis, the range figures, the presets and moves of the range brush, the
 * events laid on the axis, the weekday × half-hour grid of the load curve and the CSV export.
 * Only measured values, and weather-normalised figures when the signature explains MIN_R2 of
 * the spread.
 */

/** Degree days a range needs before its gas per degree day means something. */
export const MIN_DJU = 30;

/** Inclusive ISO days. */
export interface DayRange {
	from: string;
	to: string;
}

/** One day of the explorer: kWh of each energy and the same day a year before, mean °C (null: none). */
export interface DayRow {
	day: string;
	elec: number | null;
	gas: number | null;
	t: number | null;
	elecBefore: number | null;
	gasBefore: number | null;
}

/** Every day of `range`, in order. */
export function dayRows(elec: readonly Reading[], gas: readonly Reading[], temps: Readonly<Record<string, number>>, range: DayRange): DayRow[] {
	if (!range.from || !range.to || range.from > range.to) return [];
	const e = new Map(elec);
	const g = new Map(gas);
	const kwh = (by: Map<string, number>, day: string | null) => {
		const wh = day ? by.get(day) : undefined;
		return wh === undefined ? null : wh / 1000;
	};
	const out: DayRow[] = [];
	for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
		const before = yearBeforeDay(day);
		out.push({ day, elec: kwh(e, day), gas: kwh(g, day), t: temps[day] ?? null, elecBefore: kwh(e, before), gasBefore: kwh(g, before) });
	}
	return out;
}

/** Days of `range` clamped into `bounds`, at least `minDays` long when the bounds allow. */
export function clampRange(range: DayRange, bounds: DayRange, minDays = 1): DayRange {
	const span = daysBetween(bounds.from, bounds.to) + 1;
	const len = Math.min(span, Math.max(minDays, daysBetween(range.from, range.to) + 1));
	let from = range.from < bounds.from ? bounds.from : range.from > bounds.to ? bounds.to : range.from;
	let to = addDays(from, len - 1);
	if (to > bounds.to) {
		to = bounds.to;
		from = addDays(to, -(len - 1));
	}
	return { from, to };
}

/** The range moved by `days`, its length kept, held inside `bounds`. */
export function moveRange(range: DayRange, days: number, bounds: DayRange): DayRange {
	const len = daysBetween(range.from, range.to);
	let from = addDays(range.from, days);
	if (from < bounds.from) from = bounds.from;
	if (addDays(from, len) > bounds.to) from = addDays(bounds.to, -len);
	if (from < bounds.from) from = bounds.from;
	return { from, to: addDays(from, len) > bounds.to ? bounds.to : addDays(from, len) };
}

/** The range `factor` times as long around its middle (under 1 zooms in), `minDays` at least, inside `bounds`. */
export function zoomRange(range: DayRange, factor: number, bounds: DayRange, minDays = 7): DayRange {
	const len = daysBetween(range.from, range.to) + 1;
	const next = Math.max(minDays, Math.round(len * factor));
	const mid = addDays(range.from, Math.floor((len - 1) / 2));
	return clampRange({ from: addDays(mid, -Math.floor((next - 1) / 2)), to: addDays(mid, Math.ceil((next - 1) / 2)) }, bounds, minDays);
}

/** A ready-made range of the brush. */
export interface RangePreset {
	id: 'contract' | '30d' | 'winter' | 'month' | 'all';
	label: string;
	range: DayRange;
}

/**
 * Presets of the brush inside `bounds`: the contract year (when given), the last 30 days, the latest
 * winter (1 November to 31 March), the month of `today` (else the latest month read) and everything.
 */
export function rangePresets(bounds: DayRange, today: string, contract: DayRange | null, contractLabel = 'Année de régul'): RangePreset[] {
	if (!bounds.from || !bounds.to || bounds.from > bounds.to) return [];
	const last = bounds.to;
	const y = Number(last.slice(0, 4));
	const m = Number(last.slice(5, 7));
	const winterStart = m >= 11 ? `${y}-11-01` : `${y - 1}-11-01`;
	const month = today.slice(0, 7) <= last.slice(0, 7) ? today.slice(0, 7) : last.slice(0, 7);
	const raw: [RangePreset['id'], string, DayRange | null][] = [
		['contract', contractLabel, contract],
		['30d', '30 j', { from: addDays(last, -29), to: last }],
		['winter', 'Hiver', { from: winterStart, to: addDays(addMonths(winterStart, 5), -1) }],
		['month', 'Ce mois', { from: `${month}-01`, to: addDays(addMonths(`${month}-01`, 1), -1) }],
		['all', 'Tout', bounds]
	];
	const out: RangePreset[] = [];
	for (const [id, label, r] of raw) {
		if (!r) continue;
		const from = r.from < bounds.from ? bounds.from : r.from;
		const to = r.to > bounds.to ? bounds.to : r.to;
		if (from <= to) out.push({ id, label, range: { from, to } });
	}
	return out;
}

/** A price in force over [from, to] (an invoice's period). */
export interface PricePeriod {
	from: string;
	to: string;
	kwh: number;
	monthly: number;
}

/** Prices of one energy: the invoices' periods, and today's price for the days none covers. */
export interface EnergyPrices {
	periods: readonly PricePeriod[];
	current: { kwh: number; monthly: number } | null;
}

/** What a range consumed in euros. */
export interface RangeCost {
	euros: number;
	/** Euros of the kWh alone, subscription left out. */
	kwhEuros: number;
	/** Read days priced at the invoice covering them, and at today's price. */
	billedDays: number;
	currentDays: number;
	/** Subscription prorated over the calendar days from the first to the last read day (false: unknown, left out). */
	subscription: boolean;
	subscriptionDays: number;
}

/**
 * Euros of `range`: each read day's kWh at the invoice covering it (the latest one when two do),
 * else at today's price; the subscription prorated over the calendar days from the range's first
 * read day to its last, the days the kWh are priced on, left out when a day's is unknown or zero.
 * Null when a read day has no price.
 */
export function rangeCost(readings: readonly Reading[], range: DayRange, prices: EnergyPrices): RangeCost | null {
	if (!range.from || range.from > range.to) return null;
	const read = readings.filter(([d]) => d >= range.from && d <= range.to);
	if (!read.length) return null;
	const wh = new Map(read);
	const first = read.reduce((a, [d]) => (d < a ? d : a), read[0]![0]);
	const last = read.reduce((a, [d]) => (d > a ? d : a), read[0]![0]);
	let euros = 0;
	let subscription = 0;
	let known = true;
	let billedDays = 0;
	let currentDays = 0;
	for (let day = first; day <= last; day = addDays(day, 1)) {
		const p = priceOn(day, prices);
		const monthly = p?.monthly ?? 0;
		if (monthly > 0) subscription += (monthly * 12) / 365;
		else known = false;
		const v = wh.get(day);
		if (v === undefined) continue;
		if (!p) return null;
		euros += (v / 1000) * p.kwh;
		if (p === prices.current) currentDays++;
		else billedDays++;
	}
	return { euros: euros + (known ? subscription : 0), kwhEuros: euros, billedDays, currentDays, subscription: known, subscriptionDays: daysBetween(first, last) + 1 };
}

/** Price in force on `day`: the invoice covering it (the latest one when two do), else today's unless `invoicedOnly`. */
export function priceOn(day: string, prices: EnergyPrices, invoicedOnly = false): PricePeriod | EnergyPrices['current'] {
	let found: PricePeriod | null = null;
	for (const p of prices.periods) if (day >= p.from && day <= p.to && (!found || p.from >= found.from)) found = p;
	return found ?? (invoicedOnly ? null : prices.current);
}

/** kWh price of an off-peak offer weighted by the kWh measured in each period (null without kWh). */
export function weightedPrice(days: readonly { kwh: number; offPeak: number }[], peak: number, offPeak: number): number | null {
	const total = days.reduce((s, d) => s + d.kwh, 0);
	if (!(total > 0)) return null;
	const off = days.reduce((s, d) => s + d.offPeak, 0);
	return (off * offPeak + (total - off) * peak) / total;
}

/** Figures of one energy over a range. */
export interface EnergyFigures {
	kwh: number;
	/** Days read in the range, and the last one. */
	days: number;
	last: string;
	perDay: number;
	/** Euros consumed (null without a price). */
	cost: RangeCost | null;
	/** Against the same days a year before, both read (null under 80 % of the days paired). */
	change: number | null;
	/** The same at equal weather (null unless the signature is reliable); `change` is then over the same days. */
	normal: number | null;
	/** Days `change` (and `normal`) compare. */
	paired: number;
	/** Highest day. */
	peak: { day: string; kwh: number } | null;
}

/** Paired days a change needs: a week, and 80 % of the read days. */
export const enoughPairs = (paired: number, days: number) => paired >= Math.max(MONTH_MIN_DAYS, 0.8 * days);

/**
 * Figures of one energy over `range` (null without a read day). With a reliable signature, the raw
 * change and the change at equal weather compare the same paired days; both need enoughPairs.
 */
export function energyFigures(
	readings: readonly Reading[],
	range: DayRange,
	opts: { prices?: EnergyPrices | null; sig?: HeatingSignature | null; temps?: Readonly<Record<string, number>> } = {}
): EnergyFigures | null {
	const wh = new Map(readings);
	let kwh = 0;
	let days = 0;
	let last = '';
	let now = 0;
	let before = 0;
	let paired = 0;
	let peak: EnergyFigures['peak'] = null;
	for (const [day, v] of readings) {
		if (day < range.from || day > range.to) continue;
		kwh += v / 1000;
		days++;
		last = day;
		if (!peak || v / 1000 > peak.kwh) peak = { day, kwh: v / 1000 };
		const b = yearBeforeDay(day);
		const was = b ? wh.get(b) : undefined;
		if (was === undefined) continue;
		now += v / 1000;
		before += was / 1000;
		paired++;
	}
	if (!days) return null;
	const cost = opts.prices ? rangeCost(readings, range, opts.prices) : null;
	const weather = opts.sig && opts.sig.r2 >= MIN_R2 && opts.temps ? weatherByRange(readings, opts.temps, opts.sig, range.from, range.to, 1) : null;
	const both = weather && enoughPairs(weather.days, days) ? changes(weather) : null;
	if (both) return { kwh, days, last, perDay: kwh / days, cost, change: both.raw, normal: both.normal, paired: weather!.days, peak };
	const change = enoughPairs(paired, days) && before > 0 ? now / before - 1 : null;
	return { kwh, days, last, perDay: kwh / days, cost, change, normal: null, paired, peak };
}

/** Outdoor figures over a range: mean °C, heating degree days (base DJU_BASE). */
export interface WeatherFigures {
	mean: number;
	dju: number;
	days: number;
	/** Heating gas per degree day over the days with a gas reading and a temperature (null without it). */
	heating: GasPerDju | null;
}

/** Heating gas of some days over their own degree days. */
export interface GasPerDju {
	/** Gas minus the signature's hot water and cooking of each day (kWh). */
	kwh: number;
	dju: number;
	days: number;
	perDju: number;
}

/**
 * Outdoor figures of `range` (null without a temperature). The heating gas per degree day takes the
 * days with both a gas reading and a temperature: their gas minus the signature's non-heating part
 * of each day, over the degree days of those same days; only with a signature explaining MIN_R2 of
 * the spread and MIN_DJU degree days.
 */
export function weatherFigures(temps: Readonly<Record<string, number>>, range: DayRange, gas: readonly Reading[] = [], sig: HeatingSignature | null = null): WeatherFigures | null {
	const list: number[] = [];
	const g = new Map(gas);
	const gasDays: string[] = [];
	for (let day = range.from; day <= range.to; day = addDays(day, 1)) {
		const t = temps[day];
		if (t === undefined) continue;
		list.push(t);
		if (g.has(day)) gasDays.push(day);
	}
	if (!list.length) return null;
	return { mean: list.reduce((s, t) => s + t, 0) / list.length, dju: degreeDays(list), days: list.length, heating: sig && sig.r2 >= MIN_R2 ? heatingPerDju(gasDays, g, temps, sig) : null };
}

/** Heating gas per degree day of `days`: the heating part of splitGasDay, as the Bilan's gas parts (see weatherFigures). */
function heatingPerDju(days: readonly string[], gas: ReadonlyMap<string, number>, temps: Readonly<Record<string, number>>, sig: HeatingSignature): GasPerDju | null {
	const factors = waterFactors(days, temps);
	let kwh = 0;
	let dju = 0;
	for (const day of days) {
		kwh += splitGasDay(gas.get(day)! / 1000, temps[day]!, sig, factors.get(day)).heating;
		dju += Math.max(0, DJU_BASE - temps[day]!);
	}
	return dju >= MIN_DJU && kwh > 0 ? { kwh, dju, days: days.length, perDju: kwh / dju } : null;
}

/** Half width of the expected gas band when the signature's spread cannot be read, and its floor (kWh). */
export const BAND_TOLERANCE = 0.15;
export const BAND_MIN_KWH = 1;
/** Days the spread needs, and the bounds it is kept in. */
const SPREAD_MIN_DAYS = 30;
const SPREAD_BOUNDS = [0.08, 0.4] as const;

/**
 * Relative spread of the gas around the signature: two robust standard deviations (1.4826 × the
 * median absolute deviation) of (kWh − expected) / expected over the read days with a temperature,
 * kept within SPREAD_BOUNDS; null under SPREAD_MIN_DAYS days.
 */
export function signatureTolerance(gas: readonly Reading[], temps: Readonly<Record<string, number>>, sig: HeatingSignature): number | null {
	const days = gas.filter(([d]) => temps[d] !== undefined);
	if (days.length < SPREAD_MIN_DAYS) return null;
	const factors = waterFactors(
		days.map(([d]) => d),
		temps
	);
	const r = days.map(([d, wh]) => {
		const e = expectedGas(sig, temps[d]!, factors.get(d));
		return (wh / 1000 - e) / Math.max(e, BAND_MIN_KWH);
	});
	const mid = median(r);
	const sigma = 1.4826 * median(r.map((x) => Math.abs(x - mid)));
	return Math.min(SPREAD_BOUNDS[1], Math.max(SPREAD_BOUNDS[0], 2 * sigma));
}

/** Gas a day's temperature calls for: the signature's kWh, the band around it, and whether the day went above. */
export interface ExpectedGasDay {
	expected: number;
	lo: number;
	hi: number;
	above: boolean;
}

/**
 * The expected gas of each row with a temperature (null for the others): the signature's kWh for
 * that day, ± `tolerance` of it (BAND_MIN_KWH at least); `above` when the day's gas passed the band.
 */
export function expectedBand(rows: readonly DayRow[], temps: Readonly<Record<string, number>>, sig: HeatingSignature, tolerance = BAND_TOLERANCE): (ExpectedGasDay | null)[] {
	const factors = waterFactors(
		rows.filter((r) => r.t !== null).map((r) => r.day),
		temps
	);
	return rows.map((r) => {
		if (r.t === null) return null;
		const expected = expectedGas(sig, r.t, factors.get(r.day));
		const half = Math.max(tolerance * expected, BAND_MIN_KWH);
		return { expected, lo: Math.max(0, expected - half), hi: expected + half, above: r.gas !== null && r.gas > expected + half };
	});
}

export type EventKind = 'debit' | 'settlement' | 'invoice' | 'holiday' | 'cycle' | 'abnormal';

/** Something that happened on the time axis (a day, or a span for holidays). */
export interface ExplorerEvent {
	kind: EventKind;
	from: string;
	to: string;
	energy?: 'elec' | 'gas';
	label: string;
	value: string;
}

export interface EventInput {
	debits: readonly { date: string; amount: number; energy: 'elec' | 'gas'; oneOff: boolean }[];
	invoices: readonly { date: string; from: string; to: string; total: number; kwh: number; energy: 'elec' | 'gas' }[];
	holidays: readonly { label: string; start: string; end: string }[];
	cycles: readonly { start: string; name: string; program: string; kwh: number | null }[];
	abnormal: readonly AbnormalDay[];
}

/** Formats of the event values (euros masked in privacy mode). */
export interface EventFormat {
	money: (n: number) => string;
	kwh: (n: number) => string;
	day: (d: string) => string;
}

const ENERGY = { elec: 'élec.', gas: 'gaz' } as const;

/** The events of every source, by first day. */
export function explorerEvents(input: EventInput, fmt: EventFormat): ExplorerEvent[] {
	const out: ExplorerEvent[] = [];
	for (const d of input.debits) out.push({ kind: d.oneOff ? 'settlement' : 'debit', from: d.date, to: d.date, energy: d.energy, label: `${d.oneOff ? 'Régul.' : 'Prélèvement'} ${ENERGY[d.energy]}`, value: fmt.money(d.amount) });
	for (const i of input.invoices) out.push({ kind: 'invoice', from: i.date, to: i.date, energy: i.energy, label: `Facture ${ENERGY[i.energy]}`, value: `${fmt.money(i.total)} · ${fmt.kwh(i.kwh)} · ${fmt.day(i.from)} → ${fmt.day(i.to)}` });
	for (const h of input.holidays) out.push({ kind: 'holiday', from: h.start, to: h.end, label: h.label || 'Vacances', value: `${daysBetween(h.start, h.end) + 1} j` });
	for (const c of input.cycles) out.push({ kind: 'cycle', from: c.start.slice(0, 10), to: c.start.slice(0, 10), label: c.name, value: [c.program, c.kwh !== null ? fmt.kwh(c.kwh) : ''].filter(Boolean).join(' · ') });
	for (const a of input.abnormal) out.push({ kind: 'abnormal', from: a.day, to: a.day, energy: a.energy, label: `Jour hors norme ${ENERGY[a.energy]}`, value: `${fmt.kwh(a.kwh)} (+${fmt.kwh(a.excess)})` });
	return out.sort((a, b) => a.from.localeCompare(b.from) || a.kind.localeCompare(b.kind));
}

/** Load curve of a range by weekday and half hour. */
export interface WeekGrid {
	/** Mean W of each weekday (Monday first) and half hour; null without a day. */
	cells: (number | null)[][];
	/** Mean W of each half hour over every day. */
	profile: number[];
	/** Highest half hour of the mean day. */
	profileMax: { slot: number; watts: number };
	/** Highest half hour actually read in the range. */
	peak: { day: string; slot: number; watts: number };
	/** Mean of the night lows (0 h–6 h) of the range, as the page's standby (null under a week of nights). */
	standby: number | null;
	days: number;
	max: number;
}

/** Weekday × half-hour means of the complete curve days in `range` (null without one). */
export function weekGrid(curve: Readonly<Record<string, readonly number[]>>, range: DayRange): WeekGrid | null {
	const sums = Array.from({ length: 7 }, () => ({ n: 0, w: new Array<number>(48).fill(0) }));
	const all = new Array<number>(48).fill(0);
	const kept: Record<string, readonly number[]> = {};
	let peak: WeekGrid['peak'] | null = null;
	let days = 0;
	for (const [day, v] of Object.entries(curve)) {
		if (day < range.from || day > range.to || v.length !== 48 || v.some((w) => !(w >= 0))) continue;
		const s = sums[weekdayOf(day)]!;
		s.n++;
		for (let i = 0; i < 48; i++) {
			s.w[i]! += v[i]!;
			all[i]! += v[i]!;
			if (!peak || v[i]! > peak.watts || (v[i]! === peak.watts && day < peak.day)) peak = { day, slot: i, watts: v[i]! };
		}
		kept[day] = v;
		days++;
	}
	if (!days || !peak) return null;
	const cells = sums.map((s) => (s.n ? s.w.map((w) => w / s.n) : new Array<number | null>(48).fill(null)));
	const max = Math.max(1, ...cells.flat().filter((w): w is number => w !== null));
	const profile = all.map((w) => w / days);
	const top = profile.reduce((b, w, i) => (w > profile[b]! ? i : b), 0);
	return { cells, profile, profileMax: { slot: top, watts: profile[top]! }, peak, standby: rangeStandby(nightLows(kept), range.from, range.to)?.watts ?? null, days, max };
}

/** Hourly means of a weekday × half-hour row (each pair of half hours; null when either is missing). */
export function hourly(row: readonly (number | null)[]): (number | null)[] {
	return Array.from({ length: row.length / 2 }, (_, h) => {
		const a = row[2 * h];
		const b = row[2 * h + 1];
		return a == null || b == null ? null : (a + b) / 2;
	});
}

/** Step (0 … STEPS − 1) of `watts` on a scale from the standby to the peak, as the calendar's shades. */
export function heatStep(watts: number, standby: number, peak: number): number {
	return stepOf(watts, peak, Math.min(standby, peak));
}

/** Title of a range: « 1 → 27 oct. 2026 », « 3 sept. → 27 oct. 2026 », « 1 nov. 2025 → 27 oct. 2026 ». */
export function rangeLabel(from: string, to: string): string {
	const day = (d: string) => Number(d.slice(8));
	const month = (d: string) => shortMonth.format(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, 1));
	const end = `${day(to)} ${month(to)} ${to.slice(0, 4)}`;
	if (from === to) return end;
	if (from.slice(0, 7) === to.slice(0, 7)) return `${day(from)} → ${end}`;
	if (from.slice(0, 4) === to.slice(0, 4)) return `${day(from)} ${month(from)} → ${end}`;
	return `${day(from)} ${month(from)} ${from.slice(0, 4)} → ${end}`;
}

const decimal = (n: number | null, digits: number) => (n === null ? '' : n.toFixed(digits).replace('.', ','));

/** CSV of the rows (semicolons, decimal commas, as a French spreadsheet opens it). */
export function rangeCsv(rows: readonly DayRow[]): string {
	const lines = ['date;électricité (kWh);gaz (kWh);température (°C)'];
	for (const r of rows) lines.push([r.day, decimal(r.elec, 3), decimal(r.gas, 3), decimal(r.t, 1)].join(';'));
	return `${lines.join('\n')}\n`;
}
