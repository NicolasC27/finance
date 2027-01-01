import { addDays } from './linky';
import type { PlugHistory } from './meross';
import type { PlugDay } from './energyUses';

/**
 * How a metered plug's appliance runs (pure module, testable with tsx): hours on per day and its
 * power while on, from the half hours the app logged (only while it ran, so only well covered days
 * count); its cost since January and by outdoor temperature, from the daily Wh the plug counts itself.
 */

/** A half hour this far above the plug's own floor (its standby) counts as running. */
export const RUN_W = 30;
/** Half hours of a day the app must have logged for the day to count (out of 48). */
export const COVERED_SLOTS = 40;
/** Covered days needed before hours and €/h are shown. */
export const MIN_RUN_DAYS = 5;
/** Days needed in an outdoor band before its cost per day is shown. */
export const MIN_BAND_DAYS = 3;
/** Outdoor bands (°C, lower bounds) for the cost by temperature. */
export const TEMP_BANDS = [-Infinity, 15, 20, 24, 28] as const;

export interface RunStats {
	/** Covered days counted (last `window` days). */
	days: number;
	hoursPerDay: number;
	/** Mean W of the running half hours; null when it never ran on those days. */
	wattsOn: number | null;
}

/** Lowest half hour the app logged for the plug (its standby); null before any. */
export function plugFloor(h: PlugHistory): number | null {
	let floor = Infinity;
	for (const row of Object.values(h.hh)) for (const w of row) if (w >= 0 && w < floor) floor = w;
	return floor === Infinity ? null : floor;
}

/**
 * The listed plugs on `day`, together and one by one (`by`): `slots`, the W of their logged half
 * hours (unlogged ones at 0), null when none was logged; `kwh`, their energy, from each plug's own
 * daily count when it has one, else from its logged half hours. Null when no plug knows that day.
 */
export function plugDayUse(log: Readonly<Record<string, PlugHistory>>, plugs: readonly { uuid: string; name: string }[], day: string): { slots: number[] | null; kwh: number; by: PlugDay[] } | null {
	const by: PlugDay[] = [];
	for (const { uuid, name } of plugs) {
		const h = log[uuid];
		if (!h || by.some((p) => p.id === uuid)) continue;
		const row = h.hh[day] ?? [];
		const any = row.some((w) => w >= 0);
		const wh = h.d[day];
		const counted = wh !== undefined && Number.isFinite(wh) && wh >= 0 ? wh / 1000 : null;
		if (counted === null && !any) continue;
		const slots = any ? row.map((w) => Math.max(0, w)) : null;
		by.push({ id: uuid, name, slots, kwh: counted ?? (slots ?? []).reduce((s, w) => s + w / 2000, 0) });
	}
	if (!by.length) return null;
	const placed = by.filter((p) => p.slots);
	return {
		slots: placed.length ? Array.from({ length: 48 }, (_, i) => placed.reduce((s, p) => s + p.slots![i]!, 0)) : null,
		kwh: by.reduce((s, p) => s + p.kwh, 0),
		by
	};
}

/** Hours on per covered day and the power while on, over the `window` days before `today`. */
export function runStats(h: PlugHistory, today: string, window = 30): RunStats | null {
	const floor = plugFloor(h);
	if (floor === null) return null;
	let days = 0;
	let on = 0;
	let wattSum = 0;
	for (let k = 1; k <= window; k++) {
		const row = h.hh[addDays(today, -k)];
		if (!row || row.filter((w) => w >= 0).length < COVERED_SLOTS) continue;
		days++;
		for (const w of row)
			if (w >= floor + RUN_W) {
				on++;
				wattSum += w;
			}
	}
	if (days < MIN_RUN_DAYS) return null;
	return { days, hoursPerDay: on / 2 / days, wattsOn: on ? wattSum / on : null };
}

/** € counted by the plug from January 1st of `today`'s year to yesterday, the days counted and the first of them. */
export function yearCost(h: PlugHistory, today: string, price: number): { euros: number; days: number; first: string } | null {
	const from = `${today.slice(0, 4)}-01-01`;
	const days = Object.entries(h.d).filter(([d, wh]) => d >= from && d < today && Number.isFinite(wh) && wh >= 0);
	if (!days.length || price <= 0) return null;
	return { euros: days.reduce((s, [, wh]) => s + (wh / 1000) * price, 0), days: days.length, first: days.map(([d]) => d).sort()[0]! };
}

/** Mean € per day by outdoor band (bands with MIN_BAND_DAYS days or more), coldest first. */
export function costByTemp(h: PlugHistory, temps: Readonly<Record<string, number>>, today: string, price: number): { from: number; to: number; euros: number; days: number }[] {
	if (price <= 0) return [];
	const sums = TEMP_BANDS.map(() => ({ wh: 0, days: 0 }));
	for (const [d, wh] of Object.entries(h.d)) {
		const t = temps[d];
		if (d >= today || t === undefined || !Number.isFinite(wh) || wh < 0) continue;
		const k = TEMP_BANDS.findLastIndex((b) => t >= b);
		sums[k]!.wh += wh;
		sums[k]!.days++;
	}
	return TEMP_BANDS.flatMap((from, k) => (sums[k]!.days >= MIN_BAND_DAYS ? [{ from, to: TEMP_BANDS[k + 1] ?? Infinity, euros: (sums[k]!.wh / 1000 / sums[k]!.days) * price, days: sums[k]!.days }] : []));
}
