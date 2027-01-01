import type { PaymentMethod } from './paymentMethod';
import { undoable } from './undo.svelte';
import type { CategoryId } from './types';

/**
 * Searches saved under a name (#344), shown as pills on Transactions with this month's spending:
 * the search text and the filters, never the period. Saved with the data (`budget:saved-searches`).
 */

export interface SavedQuery {
	search: string;
	categoryFilter: '' | CategoryId;
	typeFilter: 'all' | 'CRDT' | 'DBIT';
	accountFilter: string;
	tagFilter: string | null;
	minAmount: number | null;
	maxAmount: number | null;
	methodFilter: '' | PaymentMethod;
}

export interface SavedSearch {
	id: string;
	name: string;
	query: SavedQuery;
}

const KEY = 'budget:saved-searches';

function load(): SavedSearch[] {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return Array.isArray(v) ? v.filter((x): x is SavedSearch => !!x && typeof x.id === 'string' && typeof x.name === 'string' && !!x.query) : [];
	} catch {
		return [];
	}
}

export const savedState = $state({ list: load() });
undoable(KEY, () => (savedState.list = load()));

function persist(): void {
	try {
		localStorage.setItem(KEY, JSON.stringify(savedState.list));
	} catch {
		return;
	}
}

export function saveSearch(name: string, query: SavedQuery): void {
	savedState.list = [...savedState.list, { id: `s${Date.now().toString(36)}`, name: name.trim(), query: { ...query } }];
	persist();
}

export function deleteSearch(id: string): void {
	savedState.list = savedState.list.filter((s) => s.id !== id);
	persist();
}

/** Same search and filters. */
export const sameQuery = (a: SavedQuery, b: SavedQuery): boolean => (Object.keys(a) as (keyof SavedQuery)[]).every((k) => (a[k] ?? null) === (b[k] ?? null));
