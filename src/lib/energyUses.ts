import { isOffPeak, type HomeEquipment } from './linky';

export type Use = 'base' | 'water' | 'heating' | 'cooking' | 'washing' | 'plugs' | 'misc';

/** Stacking order, bottom first. */
export const USES: readonly Use[] = ['base', 'water', 'heating', 'washing', 'plugs', 'cooking', 'misc'];

export const USE_LABELS: Record<Use, string> = {
	base: 'Veille et froid',
	water: 'Eau chaude',
	heating: 'Chauffage',
	washing: 'Lavage',
	plugs: 'Prises mesurées',
	cooking: 'Cuisine',
	misc: 'Reste'
};

export interface UseSplit {
	/** Average W of each use per half hour (48 values each). */
	slots: Record<Use, number[]>;
	/** kWh of each use over the days. */
	kwh: Record<Use, number>;
	days: number;
	/** Electric water heater: answered, else found on the curve. */
	water: boolean;
	/** Days whose washing comes from measured appliance cycles (Miele) instead of the curve shape. */
	measuredDays: number;
	/** The `plugs` use appliance by appliance: kWh over the days and average W per half hour. */
	plugs: PlugShare[];
}

/** One metered plug on a day: W of its logged half hours (null when none) and its energy. */
export interface PlugDay {
	id: string;
	name: string;
	slots: readonly number[] | null;
	kwh: number;
}

export interface PlugShare {
	id: string;
	name: string;
	kwh: number;
	slots: number[];
}

/**
 * Average W per half hour of the day (local clock) drawn by logged appliance cycles, each cycle's
 * kWh spread evenly over its run; null when no cycle with kWh overlaps the day.
 */
export function measuredLoads(cycles: readonly { start: string; end: string; kwh: number | null; approximate?: boolean }[], day: string): number[] | null {
	const dayStart = new Date(`${day}T00:00:00`).getTime();
	const dayEnd = dayStart + 48 * 1_800_000;
	const out = zeros();
	let any = false;
	for (const c of cycles) {
		const a = Date.parse(c.start);
		const b = Date.parse(c.end);
		if (c.kwh === null || c.approximate || !(b > a) || b <= dayStart || a >= dayEnd) continue;
		any = true;
		for (let i = 0; i < 48; i++) {
			const s = dayStart + i * 1_800_000;
			const overlap = Math.min(b, s + 1_800_000) - Math.max(a, s);
			if (overlap > 0) out[i] = out[i]! + ((c.kwh * overlap) / (b - a)) * 2000;
		}
	}
	return any ? out : null;
}

/** Remaining W read as lighting, screens and small appliances before a meal or a wash counts. */
const MISC_FLOOR = 250;
/** A heater or water heater block starts at this many W above the standby. */
const WATER_MIN = 1200;
const WATER_MAX = 3000;
const WASH_MIN = 700;
const WASH_MAX = 2200;
/** Meal half hours: 11 h–14 h and 18 h–21 h 30. */
const MEALS = new Set([22, 23, 24, 25, 26, 27, 36, 37, 38, 39, 40, 41, 42]);
const COOKING_CAP: Record<NonNullable<HomeEquipment['cooking']>, number> = { electric: 3000, mixed: 1800, gas: 0, other: 0 };

const zeros = () => Array.from({ length: 48 }, () => 0);
const emptyUses = <T>(make: () => T): Record<Use, T> => ({ base: make(), water: make(), heating: make(), washing: make(), plugs: make(), cooking: make(), misc: make() });

/** Off-peak runs of two half hours or more at WATER_MIN above the standby, midnight crossed: the water heater. */
function waterRuns(rest: readonly number[], offPeak: [number, number]): number[] {
	const out: number[] = [];
	let run: number[] = [];
	const start = Math.max(0, Array.from({ length: 48 }, (_, i) => i).findIndex((i) => !isOffPeak(i, offPeak)));
	for (let k = 0; k <= 48; k++) {
		const i = (start + k) % 48;
		if (k < 48 && isOffPeak(i, offPeak) && rest[i]! >= WATER_MIN) run.push(i);
		else {
			if (run.length >= 2) out.push(...run);
			run = [];
		}
	}
	return out;
}

/** Runs of `min` half hours or more at WASH_MIN, the meal half hours excluded: a wash cycle. */
function washRuns(rest: readonly number[], min: number): number[] {
	const out: number[] = [];
	let run: number[] = [];
	for (let i = 0; i <= 48; i++) {
		if (i < 48 && !MEALS.has(i) && rest[i]! >= WASH_MIN) run.push(i);
		else {
			if (run.length >= min) out.push(...run);
			run = [];
		}
	}
	return out;
}

/** A complete day of load curve: 48 half hours, none missing. */
export const validDay = (d: readonly number[]) => d.length === 48 && d.every((w) => w >= 0);

const median = (v: readonly number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;
const dayKwh = (d: readonly number[]) => d.reduce((s, w) => s + w, 0) / 2000;
/** Half hours of the window that keeps heating (a sustained load) and drops appliance spikes. */
const HEAT_WINDOW = 4;

/**
 * Typical day without heating, per half hour the median of the warm days: the calendar months of
 * the history using the least per day (10 curve days at least, within 15 % of the lowest), else
 * the lowest third of the days once days away (under half the median day) are left out. Null
 * unless heating is answered electric, or with under 7 usable days.
 */
export function heatingReference(curve: Readonly<Record<string, readonly number[]>>, home: HomeEquipment): number[] | null {
	if (home.heating !== 'electric') return null;
	const byMonth = new Map<string, (readonly number[])[]>();
	for (const [day, d] of Object.entries(curve)) {
		if (!validDay(d)) continue;
		const list = byMonth.get(day.slice(0, 7));
		if (list) list.push(d);
		else byMonth.set(day.slice(0, 7), [d]);
	}
	const months = [...byMonth.values()].filter((l) => l.length >= 10).map((l) => ({ l, kwh: l.reduce((s, d) => s + dayKwh(d), 0) / l.length }));
	const lowest = Math.min(...months.map((m) => m.kwh));
	let warm = months.filter((m) => m.kwh <= lowest * 1.15).flatMap((m) => m.l);
	if (warm.length < 14) {
		const all = [...byMonth.values()].flat();
		const typical = median(all.map(dayKwh));
		const present = all.filter((d) => dayKwh(d) >= typical / 2).sort((a, b) => dayKwh(a) - dayKwh(b));
		warm = present.slice(0, Math.max(7, Math.ceil(present.length / 3)));
	}
	if (warm.length < 7) return null;
	return Array.from({ length: 48 }, (_, i) => median(warm.map((d) => d[i]!)));
}

/** Sustained part of a day's excess: an opening (min then max over HEAT_WINDOW each side), capped by the excess. */
function sustained(excess: readonly number[]): number[] {
	const over = (v: readonly number[], i: number, pick: (a: number, b: number) => number) => {
		let out = v[i]!;
		for (let k = Math.max(0, i - HEAT_WINDOW); k <= Math.min(47, i + HEAT_WINDOW); k++) out = pick(out, v[k]!);
		return out;
	};
	const eroded = excess.map((_, i) => over(excess, i, Math.min));
	return excess.map((w, i) => Math.min(w, over(eroded, i, Math.max)));
}

/**
 * Estimated uses of complete days of load curve (48 W values each), the way Hello Watt reads a
 * curve: an electric water heater is the off-peak block above the day's lowest half hour; electric
 * heating, when `warm` (heatingReference) is given, is the sustained load above the warm days'
 * profile (spikes of a few hours stay with the appliances); of what is left, the day's lowest half
 * hour all day long is standby and cold (fridge, freezer, boxes); cooking is the meal half hours
 * above a misc floor, capped by the cooking answer; washing is a long block outside meals, or, on a
 * day with `measured` appliance loads (measuredLoads, same order as `days`), those loads taken before
 * cooking; the rest is lighting, screens and small appliances. The appliances on metered plugs
 * (`plugs`, same order as `days`: `slots` the W of their logged half hours, `kwh` their energy that
 * day) are measured: their logged W come off the curve first, before anything is read in it (the
 * day's lowest half hour losing at most the plugs' own lowest); the part of their energy with
 * unknown hours comes off the rest, in the totals only (the half hours show what was measured).
 * Each half hour's uses add up to the
 * measured W. Without `guess`, only what is measured or answered is split out (standby, a water
 * heater answered electric, electric heating, measured appliance cycles): meal and wash shapes stay
 * in the rest.
 */
export function splitUses(
	days: readonly (readonly number[])[],
	offPeak: [number, number],
	home: HomeEquipment,
	warm?: readonly number[] | null,
	measured?: readonly (readonly number[] | null | undefined)[],
	guess = true,
	plugs?: readonly ({ slots: readonly number[] | null; kwh: number; by?: readonly PlugDay[] } | null | undefined)[]
): UseSplit | null {
	const okIdx = days.map((_, k) => k).filter((k) => validDay(days[k]!));
	const ok = okIdx.map((k) => days[k]!);
	if (!ok.length) return null;
	const water = home.hotWater ? home.hotWater === 'electric' : guess && ok.filter((d) => waterRuns(d.map((w) => w - Math.min(...d)), offPeak).length).length * 2 >= ok.length;
	const cap = COOKING_CAP[home.cooking ?? 'mixed'];
	const minWash = home.dishwasher || home.dryer ? 2 : 3;
	const slots = emptyUses(zeros);
	const kwh = emptyUses(() => 0);
	let measuredDays = 0;
	const shares = new Map<string, PlugShare>();
	for (const [n, d] of ok.entries()) {
		const own = measured?.[okIdx[n]!] ?? null;
		const uses = emptyUses(zeros);
		const left = [...d];
		const plug = plugs?.[okIdx[n]!] ?? null;
		const placedBy = new Map<string, number[]>((plug?.by ?? []).map((p) => [p.id, zeros()]));
		if (plug?.slots) {
			const keep = Math.max(0, Math.min(...d) - Math.min(...plug.slots));
			for (let i = 0; i < 48; i++) {
				uses.plugs[i] = Math.max(0, Math.min(plug.slots[i]!, left[i]! - keep));
				left[i] = left[i]! - uses.plugs[i]!;
				const ratio = plug.slots[i]! > 0 ? uses.plugs[i]! / plug.slots[i]! : 0;
				for (const p of plug.by ?? []) if (p.slots) placedBy.get(p.id)![i] = Math.max(0, p.slots[i]!) * ratio;
			}
		}
		const low = Math.min(...left);
		if (water)
			for (const i of waterRuns(left.map((w) => w - low), offPeak)) {
				uses.water[i] = Math.min(left[i]! - low, WATER_MAX);
				left[i] = left[i]! - uses.water[i]!;
			}
		if (warm) {
			uses.heating = sustained(left.map((w, i) => Math.max(0, w - warm[i]!)));
			uses.heating.forEach((w, i) => (left[i] = left[i]! - w));
		}
		const base = Math.min(...left);
		const rest = left.map((w) => w - base);
		uses.base = rest.map(() => base);
		if (own) {
			measuredDays++;
			for (let i = 0; i < 48; i++) {
				uses.washing[i] = Math.min(own[i]!, rest[i]!);
				rest[i] = rest[i]! - uses.washing[i]!;
			}
		}
		for (const i of guess ? MEALS : []) {
			uses.cooking[i] = Math.min(Math.max(0, rest[i]! - MISC_FLOOR), cap);
			rest[i] = rest[i]! - uses.cooking[i]!;
		}
		for (const i of own || !guess ? [] : washRuns(rest, minWash)) {
			uses.washing[i] = Math.min(rest[i]! - MISC_FLOOR, WASH_MAX);
			rest[i] = rest[i]! - uses.washing[i]!;
		}
		uses.misc = rest;
		const day = emptyUses(() => 0);
		for (const u of USES)
			uses[u].forEach((w, i) => {
				slots[u][i] = slots[u][i]! + w / ok.length;
				day[u] += w / 2000;
			});
		const unplaced = Math.min(day.misc, Math.max(0, (plug?.kwh ?? 0) - day.plugs));
		day.misc -= unplaced;
		day.plugs += unplaced;
		const each = (plug?.by ?? []).map((p) => ({ p, placed: placedBy.get(p.id)!, left: Math.max(0, p.kwh - placedBy.get(p.id)!.reduce((s, w) => s + w / 2000, 0)) }));
		const eachLeft = each.reduce((s, o) => s + o.left, 0);
		for (const o of each) {
			const share = shares.get(o.p.id) ?? { id: o.p.id, name: o.p.name, kwh: 0, slots: zeros() };
			share.kwh += o.placed.reduce((s, w) => s + w / 2000, 0) + (eachLeft > 0 ? (unplaced * o.left) / eachLeft : 0);
			o.placed.forEach((w, i) => (share.slots[i] = share.slots[i]! + w / ok.length));
			shares.set(o.p.id, share);
		}
		for (const u of USES) kwh[u] += day[u];
	}
	return { slots, kwh, days: ok.length, water, measuredDays, plugs: [...shares.values()].sort((a, b) => b.kwh - a.kwh) };
}
