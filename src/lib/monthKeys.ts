/**
 * Keys that move every month navigator of the app to the previous / next month (pure, testable):
 * ← → by default, set in Réglages › Clavier. A binding is one key each, without modifier; the keys
 * the app already uses on their own (privacy, quick entry, go-to sequences, help) are refused.
 */

export interface MonthKeys {
	prev: string;
	next: string;
}

export const DEFAULT_MONTH_KEYS: MonthKeys = { prev: 'ArrowLeft', next: 'ArrowRight' };

const NAMED: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', PageUp: 'Page ↑', PageDown: 'Page ↓' };

/** Keys taken by other shortcuts or by typing and moving around. */
const RESERVED = new Set(['h', 'g', '?', '+', '/', 'i', 's', ' ', 'j', 'k', 'c', 'v', 'm', 'n', 'x', 'r', 'z', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9']);

const norm = (key: string) => (key.length === 1 ? key.toLowerCase() : key);

/** A key that can be bound: an arrow, Page up/down, or one printable character the app does not use already. */
export function isBindable(key: string): boolean {
	if (key in NAMED) return true;
	return key.length === 1 && !RESERVED.has(norm(key));
}

/** How a bound key reads: ← → for the arrows, the character in capitals otherwise. */
export function keyLabel(key: string): string {
	return NAMED[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** -1 for the previous-month key, 1 for the next-month one, 0 for any other key. */
export function stepOfKey(key: string, keys: MonthKeys): -1 | 0 | 1 {
	const k = norm(key);
	if (k === norm(keys.prev)) return -1;
	if (k === norm(keys.next)) return 1;
	return 0;
}

/** A binding read back from storage; anything unusable gives the default. */
export function parseMonthKeys(raw: unknown): MonthKeys {
	if (!raw || typeof raw !== 'object') return { ...DEFAULT_MONTH_KEYS };
	const { prev, next } = raw as Record<string, unknown>;
	if (typeof prev !== 'string' || typeof next !== 'string' || !isBindable(prev) || !isBindable(next) || norm(prev) === norm(next)) return { ...DEFAULT_MONTH_KEYS };
	return { prev, next };
}

/** The binding with one side changed: null when the key cannot be bound; taking the other side's key swaps them. */
export function rebind(keys: MonthKeys, side: keyof MonthKeys, key: string): MonthKeys | null {
	if (!isBindable(key)) return null;
	const other: keyof MonthKeys = side === 'prev' ? 'next' : 'prev';
	if (norm(keys[other]) === norm(key)) return side === 'prev' ? { prev: key, next: keys.prev } : { prev: keys.next, next: key };
	return { ...keys, [side]: key };
}

export const isDefaultMonthKeys = (keys: MonthKeys): boolean => keys.prev === DEFAULT_MONTH_KEYS.prev && keys.next === DEFAULT_MONTH_KEYS.next;
