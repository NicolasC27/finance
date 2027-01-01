import { persistRaw } from './storage';
import { uiState } from './ui.svelte';
import { DEFAULT_MONTH_KEYS, parseMonthKeys, stepOfKey, type MonthKeys } from './monthKeys';

/**
 * The previous / next month binding of this browser (Réglages › Clavier) and the one test every
 * month navigator runs on a key press: `monthStep` says -1, 1 or 0 (not for months).
 */

const KEY = 'budget:month-keys';

function load(): MonthKeys {
	if (typeof localStorage === 'undefined') return { ...DEFAULT_MONTH_KEYS };
	try {
		const raw = localStorage.getItem(KEY);
		return raw ? parseMonthKeys(JSON.parse(raw)) : { ...DEFAULT_MONTH_KEYS };
	} catch {
		return { ...DEFAULT_MONTH_KEYS };
	}
}

export const monthKeysState = $state({ keys: load(), recording: false });

export function setMonthKeys(keys: MonthKeys): void {
	monthKeysState.keys = keys;
	persistRaw(KEY, JSON.stringify(keys));
}

/**
 * -1 / 1 when the key is the previous / next month key and nothing else has it: no modifier, not
 * typed in a field, no dialog, palette or cheat sheet open, not already used by a focused widget
 * (default prevented), not while a key is being recorded in Réglages.
 */
export function monthStep(e: KeyboardEvent): -1 | 0 | 1 {
	if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || monthKeysState.recording) return 0;
	const step = stepOfKey(e.key, monthKeysState.keys);
	if (!step || (e.shiftKey && e.key.length !== 1)) return 0;
	if (uiState.paletteOpen || uiState.shortcutsOpen || uiState.dialogDepth > 0) return 0;
	const t = e.target as HTMLElement | null;
	if (t?.closest?.('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="slider"]')) return 0;
	return step;
}
