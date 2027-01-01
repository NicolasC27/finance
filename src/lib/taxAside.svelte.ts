import { persistJson } from './storage';
import { undoable } from './undo.svelte';
import type { TaxAside } from './schedule';

/**
 * Money the user says they set aside for the income tax (#371), one entry per month, saved with the
 * data (`budget:tax-aside`). A note in the app: no bank operation is created.
 */

const KEY = 'budget:tax-aside';

function load(): TaxAside[] {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
		return Array.isArray(v) ? v.filter((e): e is TaxAside => !!e && typeof e.month === 'string' && typeof e.date === 'string' && typeof e.year === 'number' && typeof e.amount === 'number') : [];
	} catch {
		return [];
	}
}

export const taxAsideState = $state({ list: load() });
undoable(KEY, () => (taxAsideState.list = load()));

function save(list: TaxAside[]): void {
	taxAsideState.list = list;
	persistJson(KEY, list);
}

/** Records the amount set aside this month for income year `year`, replacing an earlier entry of that month. */
export function recordTaxAside(entry: TaxAside): void {
	save([...taxAsideState.list.filter((e) => e.month !== entry.month), entry]);
}

export function removeTaxAside(month: string): void {
	save(taxAsideState.list.filter((e) => e.month !== month));
}

/** Amount set aside in a month. */
export const taxAsideOf = (month: string): number => taxAsideState.list.find((e) => e.month === month)?.amount ?? 0;

/** Total already set aside for income year `year`. */
export const taxAsideFor = (year: number): number => taxAsideState.list.filter((e) => e.year === year).reduce((s, e) => s + e.amount, 0);
