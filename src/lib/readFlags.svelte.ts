import { addFlag, type ReadFlag } from './readFlags';
import { todayIso } from './rangeCalendar';
import { persistJson } from './storage';
import { undoable } from './undo.svelte';

/** Flags of wrongly read values (#296), kept in `budget:read-flags`. */

const KEY = 'budget:read-flags';

const load = (): ReadFlag[] => {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
		return Array.isArray(v) ? (v as ReadFlag[]) : [];
	} catch {
		return [];
	}
};

export const readFlagsState = $state({ list: load() });
undoable(KEY, () => (readFlagsState.list = load()));

export function flagValue(doc: string, label: string, value: string): void {
	readFlagsState.list = addFlag(readFlagsState.list, { doc, label, value, day: todayIso() });
	persistJson(KEY, readFlagsState.list);
}

export function clearFlags(): void {
	readFlagsState.list = [];
	persistJson(KEY, []);
}
