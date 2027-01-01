import { addDays } from './linky';

/**
 * Standby hunter: what the home draws when nobody uses anything (box, fridge, devices on standby),
 * read as the lowest half hour of each night (0 h–6 h) on the load curve. It runs every hour of the
 * year, so a few watts weigh; a sudden step up means something was left on.
 */

/** Half hours of the night read: 0 h to 6 h. */
const NIGHT_SLOTS = 12;
/** kWh a year of one watt drawn all the time (8 760 h / 1 000). */
export const KWH_YEAR_PER_WATT = 8.76;

/** Lowest half hour (W) of each night with its six hours all read, by day, oldest first. */
export function nightLows(curve: Readonly<Record<string, readonly number[]>>): [day: string, watts: number][] {
	return Object.keys(curve)
		.sort()
		.flatMap((d): [string, number][] => {
			const night = curve[d]!.slice(0, NIGHT_SLOTS);
			return night.length === NIGHT_SLOTS && night.every((w) => w >= 0) ? [[d, Math.min(...night)]] : [];
		});
}

/** Nights averaged for the standby, and fewest needed. */
export const STANDBY_NIGHTS = 30;
export const STANDBY_MIN_NIGHTS = 7;

/** Mean standby (W) of the latest STANDBY_NIGHTS nights (calendar window), null under a week of nights. */
export function standbyWatts(lows: readonly [string, number][]): { watts: number; nights: number } | null {
	const last = lows.at(-1);
	if (!last) return null;
	const from = addDays(last[0], -(STANDBY_NIGHTS - 1));
	const recent = lows.filter(([d]) => d >= from);
	if (recent.length < STANDBY_MIN_NIGHTS) return null;
	return { watts: mean(recent.map(([, w]) => w)), nights: recent.length };
}

/** Mean standby (W) of the nights of [from, to], the same night lows as standbyWatts; null under `minNights`. */
export function rangeStandby(lows: readonly [string, number][], from: string, to: string, minNights = STANDBY_MIN_NIGHTS): { watts: number; nights: number } | null {
	const inside = lows.filter(([d]) => d >= from && d <= to);
	if (!inside.length || inside.length < minNights) return null;
	return { watts: mean(inside.map(([, w]) => w)), nights: inside.length };
}

/**
 * A rise counts when the last 7 nights are both 25 W and 15 % above the 30 before. The night low
 * of a home moves by about ten watts from one night to the next (a fridge cycling, a box
 * updating): 25 W on a week's mean is beyond that noise and is a real device left on (a lamp, a
 * games console, an old freezer), worth about 45 €/year; the 15 % keeps a large standby, where
 * 25 W is ordinary, quiet.
 */
export const DRIFT_WATTS = 25;
export const DRIFT_SHARE = 0.15;
const RECENT_NIGHTS = 7;
const BEFORE_NIGHTS = 30;

export interface StandbyDrift {
	/** Mean of the last 7 nights and of the 30 before (W), and the rise. */
	recent: number;
	before: number;
	rise: number;
	/** First night of the step (the latest run of nights above the midpoint). */
	since: string;
}

/** Rise of the standby over the last week against the month before; null without one (or without 5 + 20 nights). */
export function standbyDrift(lows: readonly [string, number][]): StandbyDrift | null {
	const last = lows.at(-1);
	if (!last) return null;
	const recentFrom = addDays(last[0], -(RECENT_NIGHTS - 1));
	const beforeFrom = addDays(recentFrom, -BEFORE_NIGHTS);
	const recent = lows.filter(([d]) => d >= recentFrom);
	const before = lows.filter(([d]) => d >= beforeFrom && d < recentFrom);
	if (recent.length < 5 || before.length < 20) return null;
	const r = mean(recent.map(([, w]) => w));
	const b = mean(before.map(([, w]) => w));
	const rise = r - b;
	if (rise < DRIFT_WATTS || rise < b * DRIFT_SHARE) return null;
	const mid = b + rise / 2;
	let since = last[0];
	for (let i = recent.length - 1; i >= 0 && recent[i]![1] >= mid; i--) since = recent[i]![0];
	return { recent: r, before: b, rise, since };
}

/**
 * The standby to show: once a rise is found (standbyDrift), the level of the last 7 nights and the
 * rise; otherwise the mean of the latest STANDBY_NIGHTS nights. Null under a week of nights.
 */
export function currentStandby(lows: readonly [string, number][]): { watts: number; nights: number; drift: StandbyDrift | null } | null {
	const drift = standbyDrift(lows);
	if (drift) return { watts: drift.recent, nights: lows.filter(([d]) => d >= addDays(lows.at(-1)![0], -(RECENT_NIGHTS - 1))).length, drift };
	const s = standbyWatts(lows);
	return s ? { ...s, drift: null } : null;
}

const mean = (xs: readonly number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;

/**
 * kWh a year of a period's « Veille et froid » (`kwh` over `days`): the risen standby (`now`, W, from
 * `since`) when the period reaches that step and it draws more than the period's own mean, else that
 * mean carried to a year; `risen` tells which.
 */
export function standbyYear(kwh: number, days: number, now: { watts: number; since: string } | null, to: string): { kwh: number; risen: boolean } {
	const own = days > 0 ? (kwh / days) * 365 : 0;
	const risen = !!now && to >= now.since && days > 0 && now.watts > (kwh * 1000) / (days * 24);
	return risen ? { kwh: now!.watts * KWH_YEAR_PER_WATT, risen } : { kwh: own, risen };
}
