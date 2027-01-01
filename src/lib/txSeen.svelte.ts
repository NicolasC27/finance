import { persistRaw } from './storage';
import { keyHash, unseenKeys } from './txInsights';

/**
 * Operations unseen at the last visit of Transactions (#324): the seen rows are kept as short hashes
 * (`budget:tx-seen`, space separated). A visit marks what is new, those rows stay marked until the
 * next visit, and the rows arriving during the visit (a bank sync) join them.
 */

const KEY = 'budget:tx-seen';

function load(): Set<string> | null {
	try {
		const raw = localStorage.getItem(KEY);
		return raw === null ? null : new Set(raw.split(' ').filter(Boolean));
	} catch {
		return null;
	}
}

export const txSeen = $state({ fresh: new Set<string>() });

/** New visit of the page: the marks of the previous one go. */
export function beginVisit(): void {
	txSeen.fresh = new Set();
}

/** Rows listed now: the unseen ones are marked, then every row is saved as seen. */
export function noteListed(keys: readonly string[]): void {
	const seen = load();
	const fresh = unseenKeys(keys, seen);
	if (fresh.size) txSeen.fresh = new Set([...txSeen.fresh, ...fresh]);
	if (seen && !fresh.size && seen.size === keys.length) return;
	persistRaw(KEY, [...new Set(keys.map(keyHash))].join(' '));
}

/** Clears the marks at once (« Tout vu »). */
export function clearFresh(): void {
	txSeen.fresh = new Set();
}
