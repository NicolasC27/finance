import { txKey } from './categories';
import { keyHash } from './txInsights';
import { undoable } from './undo.svelte';
import type { Transaction } from './types';

/**
 * Operations hidden on screen (#337): their shop, logo, note and amount are blurred wherever they
 * are listed, for a screen share, while they still count everywhere. Kept as short hashes with the
 * data (`budget:tx-private`, space separated).
 */

const KEY = 'budget:tx-private';

function load(): Set<string> {
	try {
		return new Set((localStorage.getItem(KEY) ?? '').split(' ').filter(Boolean));
	} catch {
		return new Set();
	}
}

export const privateState = $state({ keys: load() });
undoable(KEY, () => (privateState.keys = load()));

export const isPrivateTx = (tx: Transaction): boolean => privateState.keys.size > 0 && privateState.keys.has(keyHash(txKey(tx)));

export function togglePrivate(tx: Transaction): void {
	const h = keyHash(txKey(tx));
	const next = new Set(privateState.keys);
	if (!next.delete(h)) next.add(h);
	privateState.keys = next;
	try {
		localStorage.setItem(KEY, [...next].join(' '));
	} catch {
		return;
	}
}

/** Label shown where blurring is not possible (plain text). */
export const PRIVATE_LABEL = 'Opération masquée';
