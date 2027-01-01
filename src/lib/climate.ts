/**
 * Room climate history (pure module, testable with tsx), in two keys sized for what they serve:
 * - recent (`budget:maison-climate-recent`): every reading of the last 26 hours, one per sensor and
 *   minute, for today's min/max and the 24 h sparkline. Rewritten at each poll, so it stays small
 *   (~290 points a sensor).
 * - archive (`budget:maison-climate`): hourly means for 400 days, written once an hour closes. An
 *   hour is enough for a daily mean indoor temperature (Énergie's heating model) and for seasons;
 *   five-minute points kept a year would weigh ~2 MB a sensor for nothing more.
 * Values are stored as integers: tenths of °C and whole %RH (the sensors' own precision).
 */

/** A recent point: minutes since the epoch, tenths of °C, %RH (null when not measured). */
export type ClimatePoint = [number, number | null, number | null];

export type RecentClimate = Record<string, ClimatePoint[]>;

/** Per sensor and local day: 48 numbers, hour by hour tenths of °C then %RH (null when missing). */
export type ClimateArchive = Record<string, Record<string, (number | null)[]>>;

export const RECENT_MINUTES = 26 * 60;
export const ARCHIVE_DAYS = 400;
const HOUR_MS = 3_600_000;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar day (YYYY-MM-DD) of a time in ms. */
export function localDay(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Start of the local day of a time in ms. */
export function dayStart(ms: number): number {
	const d = new Date(ms);
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}

const int = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : null);

/** Stored recent points, invalid entries dropped. */
export function sanitizeRecent(raw: unknown): RecentClimate {
	const out: RecentClimate = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [id, list] of Object.entries(raw as Record<string, unknown>)) {
		if (!Array.isArray(list)) continue;
		const points = list.filter((p): p is unknown[] => Array.isArray(p) && p.length === 3 && Number.isInteger(p[0])).map((p): ClimatePoint => [p[0] as number, int(p[1]), int(p[2])]);
		if (points.length) out[id] = points;
	}
	return out;
}

/** Stored archive, invalid days dropped. */
export function sanitizeArchive(raw: unknown): ClimateArchive {
	const out: ClimateArchive = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [id, days] of Object.entries(raw as Record<string, unknown>)) {
		if (!days || typeof days !== 'object' || Array.isArray(days)) continue;
		const kept: Record<string, (number | null)[]> = {};
		for (const [day, v] of Object.entries(days as Record<string, unknown>)) if (DAY_RE.test(day) && Array.isArray(v) && v.length === 48) kept[day] = v.map(int);
		if (Object.keys(kept).length) out[id] = kept;
	}
	return out;
}

/** A sensor reading as a recent point. */
export function toPoint(r: { temperature: number | null; humidity: number | null; at: number }): ClimatePoint {
	return [Math.floor(r.at / 60_000), r.temperature === null ? null : Math.round(r.temperature * 10), r.humidity === null ? null : Math.round(r.humidity)];
}

/**
 * Recent points with new ones added (one per sensor and minute, the newer wins), sorted and cut to
 * the last RECENT_MINUTES before `now`.
 */
export function addPoints(recent: RecentClimate, fresh: Readonly<Record<string, readonly ClimatePoint[]>>, now: number): RecentClimate {
	const from = Math.floor(now / 60_000) - RECENT_MINUTES;
	const out: RecentClimate = {};
	for (const id of new Set([...Object.keys(recent), ...Object.keys(fresh)])) {
		const byMinute = new Map<number, ClimatePoint>();
		for (const p of recent[id] ?? []) byMinute.set(p[0], p);
		for (const p of fresh[id] ?? []) byMinute.set(p[0], p);
		const points = [...byMinute.values()].filter((p) => p[0] >= from).sort((a, b) => a[0] - b[0]);
		if (points.length) out[id] = points;
	}
	return out;
}

const mean = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);

/**
 * Archive with the hourly means of every hour the recent points cover whole (started inside the
 * window and over before `now`); `changed` says whether anything moved, so the key is written only
 * then. Days older than ARCHIVE_DAYS are dropped.
 */
export function closeHours(archive: ClimateArchive, recent: RecentClimate, now: number): { archive: ClimateArchive; changed: boolean } {
	const windowStart = now - RECENT_MINUTES * 60_000;
	const out: ClimateArchive = Object.fromEntries(Object.entries(archive).map(([id, days]) => [id, { ...days }]));
	let changed = false;
	for (const [id, points] of Object.entries(recent)) {
		const hours = new Map<number, { t: number[]; h: number[] }>();
		for (const [m, t, h] of points) {
			const start = Math.floor((m * 60_000) / HOUR_MS) * HOUR_MS;
			if (start < windowStart || start + HOUR_MS > now) continue;
			const bucket = hours.get(start) ?? { t: [], h: [] };
			if (t !== null) bucket.t.push(t);
			if (h !== null) bucket.h.push(h);
			hours.set(start, bucket);
		}
		for (const [start, b] of hours) {
			const day = localDay(start);
			const slot = new Date(start).getHours();
			const row = [...((out[id] ??= {})[day] ?? Array.from({ length: 48 }, () => null))];
			const t = mean(b.t);
			const h = mean(b.h);
			if (row[slot * 2] === t && row[slot * 2 + 1] === h) continue;
			row[slot * 2] = t;
			row[slot * 2 + 1] = h;
			out[id]![day] = row;
			changed = true;
		}
	}
	const oldest = localDay(now - ARCHIVE_DAYS * 86_400_000);
	for (const days of Object.values(out))
		for (const day of Object.keys(days))
			if (day < oldest) {
				delete days[day];
				changed = true;
			}
	return { archive: out, changed };
}

export interface DayExtremes {
	tMin: number | null;
	tMax: number | null;
	hMin: number | null;
	hMax: number | null;
}

/** Lowest and highest °C and %RH of the points between two times (ms); null without a point. */
export function extremes(points: readonly ClimatePoint[], from: number, to: number): DayExtremes | null {
	const inside = points.filter((p) => p[0] * 60_000 >= from && p[0] * 60_000 < to);
	if (!inside.length) return null;
	const t = inside.map((p) => p[1]).filter((x): x is number => x !== null);
	const h = inside.map((p) => p[2]).filter((x): x is number => x !== null);
	return { tMin: t.length ? Math.min(...t) / 10 : null, tMax: t.length ? Math.max(...t) / 10 : null, hMin: h.length ? Math.min(...h) : null, hMax: h.length ? Math.max(...h) : null };
}

/** Points of the last 24 hours before `now`. */
export function last24h(points: readonly ClimatePoint[], now: number): ClimatePoint[] {
	const from = Math.floor((now - 86_400_000) / 60_000);
	return points.filter((p) => p[0] >= from);
}

/** Mean °C of a sensor on a day from its hourly means; null with fewer than 12 hours known. */
export function sensorDayMean(archive: ClimateArchive, id: string, day: string): number | null {
	const row = archive[id]?.[day];
	if (!row) return null;
	const temps = row.filter((_, i) => i % 2 === 0).filter((x): x is number => x !== null);
	return temps.length >= 12 ? Math.round(temps.reduce((s, x) => s + x, 0) / temps.length) / 10 : null;
}

/**
 * Daily mean indoor temperature (°C, one decimal): the mean of the indoor sensors that know at
 * least 12 hours of that day, outdoor sensors left out; null when none does. For Énergie's
 * heating model (degree days against the real indoor temperature).
 */
export function dailyIndoorMean(archive: ClimateArchive, day: string, outdoor: ReadonlySet<string> = new Set()): number | null {
	const means = Object.keys(archive)
		.filter((id) => !outdoor.has(id))
		.map((id) => sensorDayMean(archive, id, day))
		.filter((x): x is number => x !== null);
	return means.length ? Math.round((means.reduce((s, x) => s + x, 0) / means.length) * 10) / 10 : null;
}
