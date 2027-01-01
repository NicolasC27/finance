import { DPE_FIELDS, parseDpeLines, type DpeRecord } from '../src/lib/dpeRecord.ts';

/**
 * Official DPE looked up by its number through the local server, so the browser never calls
 * another site: only the DPE number leaves, to the ADEME open data API (no key, no account).
 * Answers (found or not) are cached a day; calls time out after 8 seconds.
 */

const LINES = 'https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines';
const TIMEOUT_MS = 8_000;
const CACHE_MS = 24 * 3_600_000;
const CACHE_MAX = 50;

const cache = new Map<string, { at: number; record: DpeRecord | null }>();

/** The DPE of a clean number (see cleanDpeNumber), null when the ADEME has none. */
export async function lookupDpe(number: string, now = Date.now()): Promise<DpeRecord | null> {
	const hit = cache.get(number);
	if (hit && now - hit.at < CACHE_MS) return hit.record;
	const url = `${LINES}?size=1&numero_dpe_eq=${encodeURIComponent(number)}&select=${DPE_FIELDS.join(',')}`;
	const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
	if (!res.ok) throw new Error(`ADEME : HTTP ${res.status}`);
	const record = parseDpeLines(await res.json());
	cache.delete(number);
	cache.set(number, { at: now, record });
	while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
	return record;
}
