import { txKey } from './categories';
import { merchantKey } from './merchant';
import { getTransactions } from './store.svelte';
import { pairId, suspectDuplicates } from './txInsights';
import { undoable } from './undo.svelte';
import type { Transaction } from './types';

/**
 * Debits that look taken twice (#332), and the pairs the user said normal (`budget:dup-ok`, saved
 * with the data).
 */

const KEY = 'budget:dup-ok';

function load(): Set<string> {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
	} catch {
		return new Set();
	}
}

export const dupState = $state({ dismissed: load() });
undoable(KEY, () => (dupState.dismissed = load()));

const pairs = $derived(suspectDuplicates(getTransactions(), (tx) => merchantKey(tx.remittance_information), txKey, dupState.dismissed));

/** The other copy of a debit that looks taken twice. */
export const duplicateOf = (tx: Transaction): Transaction | undefined => pairs.get(tx);

/** Rows flagged, both copies counted. */
export const duplicateCount = (): number => pairs.size;

/** « C'est normal »: the pair is not flagged again. */
export function dismissDuplicate(a: Transaction, b: Transaction): void {
	dupState.dismissed = new Set([...dupState.dismissed, pairId(txKey(a), txKey(b))]);
	try {
		localStorage.setItem(KEY, JSON.stringify([...dupState.dismissed]));
	} catch {
		return;
	}
}
