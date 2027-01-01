import { txKey } from './categories';
import { keyHash } from './txInsights';
import { undoable } from './undo.svelte';
import type { Transaction } from './types';

/**
 * Review mode of Transactions (#336): the operations already gone through, kept as short hashes
 * with the data (`budget:tx-reviewed`, space separated), and the review window.
 */

const KEY = 'budget:tx-reviewed';

function load(): Set<string> {
	try {
		return new Set((localStorage.getItem(KEY) ?? '').split(' ').filter(Boolean));
	} catch {
		return new Set();
	}
}

export const reviewState = $state({ seen: load(), open: false });
undoable(KEY, () => (reviewState.seen = load()));

export const isReviewed = (tx: Transaction): boolean => reviewState.seen.has(keyHash(txKey(tx)));

export function markReviewed(tx: Transaction, seen = true): void {
	const h = keyHash(txKey(tx));
	if (reviewState.seen.has(h) === seen) return;
	const next = new Set(reviewState.seen);
	if (seen) next.add(h);
	else next.delete(h);
	reviewState.seen = next;
	try {
		localStorage.setItem(KEY, [...next].join(' '));
	} catch {
		return;
	}
}
