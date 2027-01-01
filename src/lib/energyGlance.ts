import { addDays, type Reading } from './linky';
import { daysInMonth } from './rangeCalendar';

/**
 * Cost of the latest read day of a meter, at a glance (pure, testable with tsx): the day's kWh
 * times the price per kWh, the subscription kept apart, and the week before it for the bars.
 */

/** Meters read longer ago than this are not shown: the figure would no longer be « yesterday ». */
export const GLANCE_MAX_AGE_DAYS = 4;

export interface DayGlance {
	day: string;
	kwh: number;
	/** kWh × price; null without a known price. */
	euros: number | null;
	/** Subscription share of one day (monthly × 12 / 365), apart from `euros`. */
	subscription: number | null;
	/** kWh of the seven days ending on `day`, oldest first (null: not read). */
	week: (number | null)[];
	/** Mean kWh of the read days of `week`. */
	weekMean: number;
}

export function dayGlance(readings: readonly Reading[], today: string, price: { kwh: number; monthly: number } | null): DayGlance | null {
	const last = readings.at(-1);
	if (!last || last[0] < addDays(today, -GLANCE_MAX_AGE_DAYS) || last[0] >= today) return null;
	const byDay = new Map(readings.slice(-14).map(([d, wh]) => [d, wh / 1000]));
	const week = Array.from({ length: 7 }, (_, i) => byDay.get(addDays(last[0], i - 6)) ?? null);
	const read = week.filter((x): x is number => x !== null);
	const kwh = last[1] / 1000;
	return {
		day: last[0],
		kwh,
		euros: price && price.kwh > 0 ? kwh * price.kwh : null,
		subscription: price && price.monthly > 0 ? (price.monthly * 12) / 365 : null,
		week,
		weekMean: read.reduce((a, b) => a + b, 0) / read.length
	};
}

/** Consumption cost of one day per energy (€); null: not read, or no price for it. */
export interface DayCost {
	day: string;
	gas: number | null;
	elec: number | null;
}

/** Cost of each of the `days` days ending on `end` (included), oldest first. */
export function dailyCosts(gas: readonly Reading[], elec: readonly Reading[], prices: { gas: number | null; elec: number | null }, end: string, days: number): DayCost[] {
	const index = (readings: readonly Reading[]) => new Map(readings.slice(-(days + 7)).map(([d, wh]) => [d, wh / 1000]));
	const g = index(gas);
	const e = index(elec);
	const cost = (kwh: number | undefined, price: number | null) => (kwh === undefined || price === null || price <= 0 ? null : kwh * price);
	return Array.from({ length: days }, (_, i) => {
		const day = addDays(end, i - days + 1);
		return { day, gas: cost(g.get(day), prices.gas), elec: cost(e.get(day), prices.elec) };
	});
}

export interface Essentials {
	/** Latest day every priced meter has read (at most GLANCE_MAX_AGE_DAYS old). */
	day: string;
	total: number;
	gas: number | null;
	elec: number | null;
	/** Mean total of the complete days among the 7 before `day`; null with fewer than 3 of them. */
	usual: number | null;
	/** total / usual − 1. */
	change: number | null;
	/** Cost from the 1st of `day`'s month to `day`, and the days it counts. */
	month: { total: number; days: number };
}

/** The day to show and how it compares, from `rows` (dailyCosts, oldest first); `meters`: the energies that have a price and readings. */
export function essentials(rows: readonly DayCost[], meters: { gas: boolean; elec: boolean }, today: string): Essentials | null {
	if (!meters.gas && !meters.elec) return null;
	const complete = (r: DayCost) => (!meters.gas || r.gas !== null) && (!meters.elec || r.elec !== null);
	const totalOf = (r: DayCost) => (r.gas ?? 0) + (r.elec ?? 0);
	const at = rows.findLastIndex((r) => complete(r) && r.day < today);
	const row = rows[at];
	if (!row || row.day < addDays(today, -GLANCE_MAX_AGE_DAYS)) return null;
	const before = rows.slice(Math.max(0, at - 7), at).filter(complete).map(totalOf);
	const usual = before.length >= 3 ? before.reduce((a, b) => a + b, 0) / before.length : null;
	const total = totalOf(row);
	const monthRows = rows.slice(0, at + 1).filter((r) => r.day.slice(0, 7) === row.day.slice(0, 7) && complete(r));
	return {
		day: row.day,
		total,
		gas: meters.gas ? row.gas : null,
		elec: meters.elec ? row.elec : null,
		usual,
		change: usual !== null && usual > 0 ? total / usual - 1 : null,
		month: { total: monthRows.reduce((s, r) => s + totalOf(r), 0), days: monthRows.length }
	};
}

/** Next yearly settlement of one energy: `amount` positive to pay, negative refunded; `detail`: how it is reckoned. */
export interface Regul {
	id: 'gas' | 'elec';
	amount: number;
	/** Share of the cost the instalments pay. */
	cover: number;
	/** Estimated cost of the settled year and what its instalments pay (€). */
	cost: number;
	planned: number;
	/** Instalments in that year (the schedule's length, else 12). */
	instalments: number;
	due: string | null;
	/** The due month was set by hand. */
	dueSet?: boolean;
	detail: string;
}

/**
 * Due day of a settlement whose month (1–12) is set by hand: the derived day when it falls in that
 * month from today on, else that month's `day` (the usual debit day, clamped to the month; the 1st
 * without one) at its next occurrence from today on (next year once this month's has gone).
 */
export function regulDueInMonth(month: number, today: string, derived: string | null, day: number | null): string {
	if (derived && derived >= today && derived <= addDays(today, 366) && Number(derived.slice(5, 7)) === month) return derived;
	const on = (year: number) => {
		const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
		return `${year}-${String(month).padStart(2, '0')}-${String(Math.min(Math.max(day ?? 1, 1), length)).padStart(2, '0')}`;
	};
	const year = Number(today.slice(0, 4));
	return on(year) >= today ? on(year) : on(year + 1);
}

/** Each value's own usual level: the mean of the known values among the 7 before it; null with fewer than 3. */
export function baselines(values: readonly (number | null | undefined)[]): (number | null)[] {
	return values.map((_, i) => {
		const known = values.slice(Math.max(0, i - 7), i).filter((v): v is number => typeof v === 'number');
		return known.length >= 3 ? known.reduce((a, b) => a + b, 0) / known.length : null;
	});
}

/** A settlement under this many euros reads as a fair instalment. */
export const REGUL_FAIR = 20;
/** A settlement to pay is flagged when it is this big, or due within REGUL_SOON_DAYS. */
export const REGUL_BIG = 100;
export const REGUL_SOON_DAYS = 15;

/** How a settlement reads: fair, refunded, to pay and worth a flag (big or close), or to pay plainly. */
export function regulTone(amount: number, due: string | null, today: string): 'fair' | 'refund' | 'alert' | 'plain' {
	if (Math.abs(amount) < REGUL_FAIR) return 'fair';
	if (amount < 0) return 'refund';
	return amount >= REGUL_BIG || (due !== null && due <= addDays(today, REGUL_SOON_DAYS)) ? 'alert' : 'plain';
}

/**
 * A settlement building up month by month on `months` (YYYY-MM): from `from`, the contract year's
 * first day, each month's read kWh at `rate` plus the subscription `sub` (prorated to the month's
 * days from `from` to the last reading), less its whole `instalmentOf`, added up. A month without
 * readings still counts its subscription and instalment. Null before `from`'s month and after the
 * last reading's.
 */
export function settlementPath(months: readonly string[], daily: readonly Reading[], from: string, rate: number, sub: number, instalmentOf: (month: string) => number | null): (number | null)[] {
	const kwh = new Map<string, number>();
	let last = '';
	for (const [d, wh] of daily) {
		if (d < from || !(wh >= 0)) continue;
		kwh.set(d.slice(0, 7), (kwh.get(d.slice(0, 7)) ?? 0) + wh / 1000);
		if (d > last) last = d;
	}
	let running = 0;
	return months.map((month) => {
		if (!last || month < from.slice(0, 7) || month > last.slice(0, 7)) return null;
		const first = month === from.slice(0, 7) ? Number(from.slice(8, 10)) : 1;
		const end = month === last.slice(0, 7) ? Number(last.slice(8, 10)) : daysInMonth(month);
		running += (kwh.get(month) ?? 0) * rate + (sub * (end - first + 1)) / daysInMonth(month) - (instalmentOf(month) ?? 0);
		return running;
	});
}
