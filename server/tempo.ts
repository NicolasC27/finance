import { parseTempoDays, seasonEnd, tempoSeasons, type TempoColour } from '../src/lib/tempo.ts';

/**
 * Tempo day colours through the local server, so the browser never calls another site. One call
 * per season (1 September → 31 August) to api-couleur-tempo.fr, without key or account, nothing
 * sent but the season asked. A finished season never changes and is kept a month; the running one
 * is asked again after three hours (tomorrow's colour comes out late in the morning). A failed call
 * falls back on the stale season; calls time out after 8 seconds.
 */

const SOURCE = 'https://www.api-couleur-tempo.fr/api/joursTempo';
const TIMEOUT_MS = 8_000;
const RUNNING_MS = 3 * 3_600_000;
const FINISHED_MS = 30 * 24 * 3_600_000;
/** Longest range asked at once (about two years and two months). */
const MAX_RANGE_DAYS = 800;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

const cache = new Map<string, { at: number; days: Record<string, TempoColour> }>();

/** Start and end days of a forward range of MAX_RANGE_DAYS at most, or null. */
export function cleanTempoRange(start: unknown, end: unknown): { start: string; end: string } | null {
	if (typeof start !== 'string' || typeof end !== 'string' || !ISO_DAY.test(start) || !ISO_DAY.test(end) || start > end) return null;
	const span = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000;
	return Number.isFinite(span) && span <= MAX_RANGE_DAYS ? { start, end } : null;
}

async function season(name: string, now: number): Promise<Record<string, TempoColour>> {
	const hit = cache.get(name);
	const today = new Date(now).toISOString().slice(0, 10);
	const ttl = seasonEnd(name) < today ? FINISHED_MS : RUNNING_MS;
	if (hit && now - hit.at < ttl) return hit.days;
	try {
		const res = await fetch(`${SOURCE}?periode=${name}`, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
		if (!res.ok) throw new Error(`couleurs Tempo : HTTP ${res.status}`);
		const days = parseTempoDays(await res.json());
		cache.set(name, { at: now, days });
		return days;
	} catch (e) {
		if (hit) return hit.days;
		throw e;
	}
}

/** Known Tempo colours of [start, end] (days not decided yet missing). */
export async function tempoColours(start: string, end: string, now = Date.now()): Promise<Record<string, TempoColour>> {
	const out: Record<string, TempoColour> = {};
	const seasons = await Promise.all(tempoSeasons(start, end).map((s) => season(s, now)));
	for (const days of seasons) for (const [d, c] of Object.entries(days)) if (d >= start && d <= end) out[d] = c;
	return out;
}
