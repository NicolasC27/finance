/**
 * Recent searches (palette and Transactions search box), newest first, offered when the palette
 * opens empty: one key press brings a search back.
 */

import { persistJson } from './storage';
import { fold } from './searchQuery';

const KEY = 'budget:recent-searches';
const MAX = 6;

function load(): string[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').slice(0, MAX) : [];
	} catch {
		return [];
	}
}

export const recentState = $state({ searches: load() });

/** Same search, written alike (case, accents, spaces ignored). */
const same = (a: string, b: string) => fold(a).replace(/\s+/g, ' ').trim() === fold(b).replace(/\s+/g, ' ').trim();

export function rememberSearch(query: string): void {
	const q = query.trim().replace(/\s+/g, ' ');
	if (q.length < 2) return;
	recentState.searches = [q, ...recentState.searches.filter((s) => !same(s, q))].slice(0, MAX);
	persistJson(KEY, recentState.searches);
}

export function forgetSearch(query: string): void {
	recentState.searches = recentState.searches.filter((s) => !same(s, query));
	persistJson(KEY, recentState.searches);
}
