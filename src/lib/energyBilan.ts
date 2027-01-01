import { addDays, daysBetween, type Reading } from './linky';
import { expectedGas, splitGasDay, waterFactors, type HeatingSignature } from './gasUses';
import { MIN_R2, yearBeforeDay } from './weatherNormal';
import { STANDBY_MIN_NIGHTS, nightLows } from './standby';
import { isAway, type Absence } from './energyAbsences';
import { enoughPairs, priceOn, type DayRange, type EnergyPrices } from './energyExplorer';
import type { PlugDays } from './essentialExtras';
import type { MieleCycle } from './miele';

/**
 * « Bilan » of the explorer's range (pure): what was paid against what was consumed, the change
 * against a year before as measured steps (weather, standby, metered plugs, absences, then the rest),
 * the euros of that change split into volume and price, where the energy went (measured parts and
 * the rest) and the next steps. Every figure is measured, or labelled as an estimate or a rest;
 * an input short of 80 % of the days drops its figure.
 */

/** Share of the days an input must cover before its figure is shown. */
export const MIN_COVER = 0.8;

/** A metered plug: its daily Wh and, when logged, its half hours and its lowest half hour ever (W). */
export interface MeteredPlug extends PlugDays {
	hh?: Readonly<Record<string, readonly number[]>>;
	floor?: number | null;
}

/** Half hours of the night (0 h–6 h), as the standby's night lows. */
const NIGHT_SLOTS = 12;

/** What a plug draws in the night of `day` (W): its lowest logged half hour from 0 h to 6 h, else its floor; null when unknown. */
export function plugNight(plug: MeteredPlug, day: string): number | null {
	const night = plug.hh?.[day]?.slice(0, NIGHT_SLOTS);
	if (night && night.length === NIGHT_SLOTS && night.every((w) => w >= 0)) return Math.min(...night);
	return plug.floor != null && plug.floor >= 0 ? plug.floor : null;
}

/** Night low of `day` without the night draw of `plugs` (W, never below zero); null when a plug's is unknown. */
function nightWithout(low: number, plugs: readonly MeteredPlug[], day: string): number | null {
	let w = low;
	for (const plug of plugs) {
		const n = plugNight(plug, day);
		if (n === null) return null;
		w -= n;
	}
	return Math.max(0, w);
}

/** A debit of one energy, in its billing month. */
export interface PaidDebit {
	month: string;
	amount: number;
	oneOff: boolean;
}

/** Recurring debits of the months a range touches. */
export interface RangePaid {
	euros: number;
	/** Months with a recurring debit, and the days of the range they cover (compare the consumption over those). */
	months: string[];
	from: string;
	to: string;
	/** A month only partly in the range counted at its share of days. */
	prorated: boolean;
	/** One-off debits (settlements) of those months, left out of `euros`. */
	oneOffs: number;
}

const monthDays = (month: string) => daysBetween(`${month}-01`, addDays(`${nextMonth(month)}-01`, -1)) + 1;
const nextMonth = (month: string) => {
	const [y, m] = month.split('-').map(Number) as [number, number];
	return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
};

/**
 * Recurring debits of each billing month the range touches, a month partly inside counted at the
 * share of its days in the range, one-off debits (settlements) apart, over the run from the first
 * month with a debit of either kind to the last one (months not debited yet at either end left out,
 * `from`/`to` say which days); null without a debit, or with a month left undebited inside the run.
 */
export function rangePaid(debits: readonly PaidDebit[], range: DayRange): RangePaid | null {
	if (!range.from || range.from > range.to) return null;
	const months: { month: string; recurring: number; oneOffs: number; debited: boolean }[] = [];
	for (let month = range.from.slice(0, 7); month <= range.to.slice(0, 7); month = nextMonth(month)) {
		const of = debits.filter((d) => d.month === month);
		const recurring = of.filter((d) => !d.oneOff);
		months.push({ month, recurring: recurring.reduce((s, d) => s + d.amount, 0), oneOffs: of.filter((d) => d.oneOff).reduce((s, d) => s + d.amount, 0), debited: of.length > 0 });
	}
	const first = months.findIndex((m) => m.debited);
	const last = months.findLastIndex((m) => m.debited);
	if (first < 0 || months.slice(first, last + 1).some((m) => !m.debited)) return null;
	const run = months.slice(first, last + 1);
	const from = range.from > `${run[0]!.month}-01` ? range.from : `${run[0]!.month}-01`;
	const end = addDays(`${nextMonth(run.at(-1)!.month)}-01`, -1);
	const out: RangePaid = { euros: 0, months: run.map((m) => m.month), from, to: range.to < end ? range.to : end, prorated: false, oneOffs: 0 };
	for (const m of run) {
		const a = from > `${m.month}-01` ? from : `${m.month}-01`;
		const monthEnd = addDays(`${nextMonth(m.month)}-01`, -1);
		const share = (daysBetween(a, out.to < monthEnd ? out.to : monthEnd) + 1) / monthDays(m.month);
		if (share < 1) out.prorated = true;
		out.euros += m.recurring * share;
		out.oneOffs += m.oneOffs;
	}
	return out;
}

/** A day of the range read this year and a year before (kWh), with the weather's part of the gap. */
export interface DayPair {
	day: string;
	before: string;
	now: number;
	was: number;
	/** What the signature expects this day minus the day a year before (null: no reliable signature). */
	weather: number | null;
}

/**
 * Days of `range` read both years, as the explorer's « Un an avant »: with a reliable signature the
 * days with a temperature on both sides (and their weather gap), else every pair; null when the pairs
 * miss 80 % of the read days or a week.
 */
export function yearPairs(readings: readonly Reading[], range: DayRange, sig: HeatingSignature | null = null, temps: Readonly<Record<string, number>> = {}): DayPair[] | null {
	const wh = new Map(readings);
	const read = readings.filter(([d]) => d >= range.from && d <= range.to);
	const plain: [string, string][] = [];
	for (const [day] of read) {
		const before = yearBeforeDay(day);
		if (before && wh.has(before)) plain.push([day, before]);
	}
	const make = (list: [string, string][], weather: boolean): DayPair[] => {
		const factors = weather ? waterFactors(list.flat(), temps) : new Map<string, number>();
		const model = (d: string) => expectedGas(sig!, temps[d]!, factors.get(d));
		return list.map(([day, before]) => ({ day, before, now: wh.get(day)! / 1000, was: wh.get(before)! / 1000, weather: weather ? model(day) - model(before) : null }));
	};
	if (sig && sig.r2 >= MIN_R2) {
		const withT = plain.filter(([d, b]) => temps[d] !== undefined && temps[b] !== undefined);
		if (enoughPairs(withT.length, read.length)) return make(withT, true);
	}
	return enoughPairs(plain.length, read.length) && plain.length ? make(plain, false) : null;
}

export type StepId = 'weather' | 'standby' | 'plugs' | 'absences';

/** A measured step of the change (kWh, positive: more this year). */
export interface BridgeStep {
	id: StepId;
	kwh: number;
	/** Days or nights it was measured on. */
	days: number;
	/** The plugs one by one (plugs step only), largest change first. */
	by?: { name: string; kwh: number; days: number }[];
}

/** From the year before to this year over the same days: measured steps, then the rest. */
export interface YearBridge {
	before: number;
	now: number;
	days: number;
	steps: BridgeStep[];
	/** What the steps leave unexplained. */
	rest: number;
}

/**
 * The change over `pairs` in measured steps: the weather (the signature's gap, every pair); the
 * absences (pairs away one year and not the other: their whole gap beyond the weather); on the other
 * pairs, the standby (mean gap of the night lows × 24 h, nights both years on 80 % of those days,
 * each night without what the counted plugs drew in it, so a plug's rise is not counted twice) and
 * each metered plug (its own daily counts, days counted both years; with a standby step, only the
 * plugs whose night draw is known on those nights). Steps without their input are left out.
 */
export function yearBridge(
	pairs: readonly DayPair[],
	opts: { curve?: Readonly<Record<string, readonly number[]>>; plugs?: readonly MeteredPlug[]; absences?: readonly Absence[] } = {}
): YearBridge | null {
	if (!pairs.length) return null;
	const before = pairs.reduce((s, p) => s + p.was, 0);
	const now = pairs.reduce((s, p) => s + p.now, 0);
	const steps: BridgeStep[] = [];
	if (pairs[0]!.weather !== null) steps.push({ id: 'weather', kwh: pairs.reduce((s, p) => s + (p.weather ?? 0), 0), days: pairs.length });
	const absences = opts.absences ?? [];
	const away = (d: string) => absences.length > 0 && isAway(d, absences);
	const same = pairs.filter((p) => away(p.day) === away(p.before));
	const apart = pairs.filter((p) => away(p.day) !== away(p.before));
	const counted = (opts.plugs ?? []).map((plug) => ({ plug, pairs: same.filter((p) => plug.days[p.day]! >= 0 && plug.days[p.before]! >= 0) })).filter((c) => c.pairs.length);
	const lows = opts.curve ? new Map(nightLows(opts.curve)) : new Map<string, number>();
	const both = same.filter((p) => lows.has(p.day) && lows.has(p.before));
	const standbyOn = same.length > 0 && both.length >= Math.max(STANDBY_MIN_NIGHTS, MIN_COVER * same.length);
	const kept = standbyOn ? counted.filter((c) => c.pairs.every((p) => !both.includes(p) || (plugNight(c.plug, p.day) !== null && plugNight(c.plug, p.before) !== null))) : counted;
	if (standbyOn) {
		const on = (p: DayPair) => kept.filter((c) => c.pairs.includes(p)).map((c) => c.plug);
		const gap = both.reduce((s, p) => s + nightWithout(lows.get(p.day)!, on(p), p.day)! - nightWithout(lows.get(p.before)!, on(p), p.before)!, 0) / both.length;
		steps.push({ id: 'standby', kwh: (gap * 24 * same.length) / 1000, days: both.length });
	}
	if (kept.length) {
		const by = kept.map(({ plug, pairs: list }) => ({ name: plug.name, kwh: list.reduce((s, p) => s + (plug.days[p.day]! - plug.days[p.before]!) / 1000, 0), days: list.length }));
		steps.push({ id: 'plugs', kwh: by.reduce((s, p) => s + p.kwh, 0), days: Math.max(...by.map((p) => p.days)), by: by.sort((a, b) => Math.abs(b.kwh) - Math.abs(a.kwh)) });
	}
	if (apart.length) steps.push({ id: 'absences', kwh: apart.reduce((s, p) => s + p.now - p.was - (p.weather ?? 0), 0), days: apart.length });
	return { before, now, days: pairs.length, steps, rest: now - before - steps.reduce((s, x) => s + x.kwh, 0) };
}

/** Euros of the change against a year before, split into volume and price. */
export interface EuroSplit {
	delta: number;
	/** kWh gap at last year's price, and this year's kWh at the price gap. */
	volume: number;
	price: number;
	/** Mean kWh price of each side. */
	priceBefore: number;
	priceNow: number;
}

/**
 * Δ€ = (kWh now − kWh before) × price before + kWh now × (price now − price before), the kWh of each
 * day at the price in force that day (this year: an invoice, else today's; a year before: an invoice
 * only), subscription left out; null when a day of either side has no price.
 */
export function euroSplit(pairs: readonly DayPair[], prices: EnergyPrices | null): EuroSplit | null {
	if (!prices || !pairs.length) return null;
	let kNow = 0;
	let kBefore = 0;
	let eNow = 0;
	let eBefore = 0;
	for (const p of pairs) {
		const a = priceOn(p.day, prices);
		const b = priceOn(p.before, prices, true);
		if (!a || !b) return null;
		kNow += p.now;
		kBefore += p.was;
		eNow += p.now * a.kwh;
		eBefore += p.was * b.kwh;
	}
	if (!(kNow > 0) || !(kBefore > 0)) return null;
	const priceBefore = eBefore / kBefore;
	const priceNow = eNow / kNow;
	return { delta: eNow - eBefore, volume: (kNow - kBefore) * priceBefore, price: kNow * (priceNow - priceBefore), priceBefore, priceNow };
}

/** A part of the range's energy (kWh); `estimate`: from the signature, not a meter. */
export interface UsePart {
	id: string;
	label: string;
	kwh: number;
	estimate?: boolean;
	/** Cycles or days it adds up (tooltip). */
	count?: number;
}

/** Where the range's energy went: parts, and the rest they leave. */
export interface UseParts {
	total: number;
	days: number;
	parts: UsePart[];
	rest: number;
}

/** Named plugs before « autres prises ». */
export const TOP_PLUGS = 3;

/**
 * Electricity of the range in disjoint measured parts: each metered plug counted on 80 % of the read
 * days (the TOP_PLUGS largest, then « autres prises »); the standby, the mean night low without those
 * plugs' own night draw (their logged night low, else their floor) × 24 h on every read day, nights on
 * 80 % of them, a plug whose night draw is unknown then left to the rest; the Miele cycles with a
 * measured kWh and exact hours (kept even when the machine sits on a metered plug, which cannot be
 * told); then the rest. Null when the parts make under 2 % of the meter or exceed it.
 */
export function elecParts(
	readings: readonly Reading[],
	range: DayRange,
	opts: { curve?: Readonly<Record<string, readonly number[]>>; plugs?: readonly MeteredPlug[]; cycles?: readonly MieleCycle[] } = {}
): UseParts | null {
	const read = readings.filter(([d]) => d >= range.from && d <= range.to);
	if (!read.length) return null;
	const total = read.reduce((s, [, wh]) => s + wh / 1000, 0);
	const nights = opts.curve ? nightLows(opts.curve).filter(([d]) => d >= range.from && d <= range.to) : [];
	const standbyOn = nights.length >= Math.max(STANDBY_MIN_NIGHTS, Math.ceil(MIN_COVER * read.length));
	const metered: { plug: MeteredPlug; part: UsePart }[] = [];
	for (const plug of opts.plugs ?? []) {
		let kwh = 0;
		let days = 0;
		for (const [d] of read) {
			const wh = plug.days[d];
			if (!(wh! >= 0)) continue;
			kwh += wh! / 1000;
			days++;
		}
		if (days < MIN_COVER * read.length || !(kwh > 0)) continue;
		if (standbyOn && nights.some(([d]) => plugNight(plug, d) === null)) continue;
		metered.push({ plug, part: { id: `plug:${plug.name}`, label: plug.name, kwh, count: days } });
	}
	metered.sort((a, b) => b.part.kwh - a.part.kwh);
	const parts: UsePart[] = [];
	if (standbyOn) {
		const watts = nights.reduce((s, [d, w]) => s + nightWithout(w, metered.map((m) => m.plug), d)!, 0) / nights.length;
		parts.push({ id: 'standby', label: 'veille', kwh: (watts * 24 * read.length) / 1000, count: nights.length });
	}
	parts.push(...metered.slice(0, TOP_PLUGS).map((m) => m.part));
	const others = metered.slice(TOP_PLUGS);
	if (others.length) parts.push({ id: 'plugs-other', label: 'autres prises', kwh: others.reduce((s, m) => s + m.part.kwh, 0), count: others.length });
	const cycles = (opts.cycles ?? []).filter((c) => c.kwh !== null && !c.approximate && c.start.slice(0, 10) >= range.from && c.start.slice(0, 10) <= range.to);
	if (cycles.length) parts.push({ id: 'miele', label: 'Miele', kwh: cycles.reduce((s, c) => s + c.kwh!, 0), count: cycles.length });
	const sum = parts.reduce((s, p) => s + p.kwh, 0);
	if (sum < total * 0.02 || sum > total) return null;
	return { total, days: read.length, parts, rest: total - sum };
}

/**
 * Gas of the range as heating and « eau chaude + cuisine » (never apart) by the signature, on the
 * read days with a temperature; the days without one are the rest. Null without a reliable signature
 * or when temperatures miss 20 % of the read days.
 */
export function gasParts(readings: readonly Reading[], range: DayRange, temps: Readonly<Record<string, number>>, sig: HeatingSignature | null): UseParts | null {
	if (!sig || sig.r2 < MIN_R2) return null;
	const read = readings.filter(([d]) => d >= range.from && d <= range.to);
	const withT = read.filter(([d]) => temps[d] !== undefined);
	if (!read.length || withT.length < MIN_COVER * read.length) return null;
	const factors = waterFactors(
		withT.map(([d]) => d),
		temps
	);
	let heating = 0;
	let other = 0;
	for (const [d, wh] of withT) {
		const s = splitGasDay(wh / 1000, temps[d]!, sig, factors.get(d));
		heating += s.heating;
		other += s.water + s.cooking;
	}
	const total = read.reduce((s, [, wh]) => s + wh / 1000, 0);
	return {
		total,
		days: read.length,
		parts: [
			{ id: 'heating', label: 'chauffage', kwh: heating, estimate: true, count: withT.length },
			{ id: 'water', label: 'eau chaude + cuisine', kwh: other, estimate: true, count: withT.length }
		],
		rest: Math.max(0, total - heating - other)
	};
}

/** A next step the page judged reliable, with the euros a year it is worth. */
export interface NextStep {
	id: string;
	energy: 'elec' | 'gas';
	text: string;
	euros: number;
	title: string;
}

/** The instalment that would cover the year, against the current one (the settlement it avoids in `title`). */
export interface FairInstalment {
	energy: 'elec' | 'gas';
	fair: number;
	current: number;
	title: string;
}

/** The `max` next steps of `energy` worth the most a year (a euro at least). */
export function nextSteps(list: readonly NextStep[], energy: 'elec' | 'gas', max = 3): NextStep[] {
	return list
		.filter((s) => s.energy === energy && s.euros >= 1)
		.sort((a, b) => b.euros - a.euros)
		.slice(0, max);
}
