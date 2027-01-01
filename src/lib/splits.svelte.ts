import { txKey } from './categories';
import { signedAmount } from './data';
import { amazonParts, expandSplit, validParts, type SplitPart } from './splits';
import { amazonMatchFor } from './amazon.svelte';
import { classifyItemName } from './amazonOrders';
import { undoable } from './undo.svelte';
import type { Transaction } from './types';

/**
 * Split operations (#328), saved with the data (`budget:splits`: row key → parts, [] for « kept
 * whole »). An Amazon line whose items fall in several categories reads as split by itself (#335)
 * until the user edits or undoes it. The budget scope reads each split operation as its parts
 * (expandForBudget); balances keep the operation.
 */

const KEY = 'budget:splits';

function load(): Record<string, SplitPart[]> {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
		if (!v || typeof v !== 'object') return {};
		const out: Record<string, SplitPart[]> = {};
		for (const [k, parts] of Object.entries(v as Record<string, unknown>)) {
			if (Array.isArray(parts)) out[k] = parts.filter((p): p is SplitPart => !!p && typeof p.amount === 'number' && typeof p.category === 'string');
		}
		return out;
	} catch {
		return {};
	}
}

export const splitState = $state({ map: load(), editing: null as Transaction | null });
undoable(KEY, () => (splitState.map = load()));

/** Parts the Amazon order of a line gives, when its items fall in several categories (#335). */
export function amazonSplitOf(tx: Transaction): SplitPart[] | undefined {
	const match = amazonMatchFor(tx);
	if (!match || match.items.length < 2) return undefined;
	return amazonParts(match.items, signedAmount(tx), (name) => classifyItemName(name)?.categoryId ?? null, match.categoryId) ?? undefined;
}

/** Parts of an operation: the ones saved by the user (still adding up to its amount), else Amazon's. */
export function splitOf(tx: Transaction): readonly SplitPart[] | undefined {
	const saved = splitState.map[txKey(tx)];
	if (saved !== undefined) return validParts(saved, signedAmount(tx)) ? saved : undefined;
	return amazonSplitOf(tx);
}

/** Split read from the Amazon order, not saved by the user. */
export const isAutoSplit = (tx: Transaction): boolean => splitState.map[txKey(tx)] === undefined && !!amazonSplitOf(tx);

/** Saves the parts of an operation, or removes its split with null. */
export function setSplit(tx: Transaction, parts: SplitPart[] | null): void {
	const key = txKey(tx);
	const next = { ...splitState.map };
	if (parts) next[key] = parts;
	else if (amazonSplitOf(tx)) next[key] = [];
	else delete next[key];
	splitState.map = next;
	try {
		localStorage.setItem(KEY, JSON.stringify(next));
	} catch {
		return;
	}
}

/** The operation as the budget reads it: its parts when split, itself otherwise. */
export function expandForBudget(tx: Transaction): Transaction[] {
	const parts = splitOf(tx);
	return parts ? expandSplit(tx, parts) : [tx];
}

export const openSplit = (tx: Transaction): void => {
	splitState.editing = tx;
};
export const closeSplit = (): void => {
	splitState.editing = null;
};
