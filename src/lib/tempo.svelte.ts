import { persistJson } from './storage';
import { describeFailure, fetchLocal } from './localApi';
import { addDays } from './linky';
import type { TempoColour } from './tempo';

/**
 * Tempo day colours for the best offer of Énergie, kept in their own key and asked from the local
 * server (api-couleur-tempo.fr) once a day: from the last known day a few days back, or the whole
 * range the first time. Public data, a cache: kept out of undo and of the history.
 */

const KEY = 'budget:tempo';
/** Days kept (two years and a bit, the server's longest range). */
const KEEP_DAYS = 800;

export interface TempoLog {
	days: Record<string, TempoColour>;
	/** First day asked: the log covers the range from there. */
	from?: string;
	syncedOn?: string;
}

function sanitize(raw: unknown): TempoLog {
	const r = raw as Partial<TempoLog> | null;
	const days: Record<string, TempoColour> = {};
	if (r?.days && typeof r.days === 'object') for (const [d, c] of Object.entries(r.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && (c === 1 || c === 2 || c === 3)) days[d] = c;
	return { days, ...(typeof r?.from === 'string' ? { from: r.from } : {}), ...(typeof r?.syncedOn === 'string' ? { syncedOn: r.syncedOn } : {}) };
}

function load(): TempoLog {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
		return sanitize(raw ? JSON.parse(raw) : null);
	} catch {
		return { days: {} };
	}
}

export const tempoState = $state({ log: load(), syncing: false, error: '' });

/** Brings the Tempo colours from `start` (KEEP_DAYS back at most) to today, once a day. */
export async function syncTempo(start: string, today: string): Promise<void> {
	if (tempoState.syncing) return;
	const log = tempoState.log;
	const oldest = addDays(today, -KEEP_DAYS);
	const first = start < oldest ? oldest : start;
	const known = Object.keys(log.days).sort();
	const covered = !!log.from && log.from <= first && known.length > 0;
	if (log.syncedOn === today && covered) return;
	const from = covered ? addDays(known.at(-1)!, -3) : first;
	tempoState.syncing = true;
	try {
		const body = await fetchLocal<{ days?: Record<string, TempoColour> }>(`/__tempo?start=${from}&end=${today}`);
		const days: Record<string, TempoColour> = {};
		for (const [d, c] of Object.entries({ ...log.days, ...sanitize({ days: body.days }).days })) if (d >= oldest) days[d] = c;
		tempoState.log = { days, from: covered ? log.from! : first, syncedOn: today };
		tempoState.error = '';
		persistJson(KEY, tempoState.log);
	} catch (e) {
		tempoState.error = describeFailure(e);
	} finally {
		tempoState.syncing = false;
	}
}
