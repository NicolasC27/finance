import { almaPlanned, almaPurchases, isAlmaPlanned, plannedNotDeleted, type AlmaPurchase } from './alma';
import { txKey } from './categories';
import { todayIso } from './rangeCalendar';
import { addQuickEntries, getTransactions, removeQuickEntries, txState } from './store.svelte';
import { undoable } from './undo.svelte';

/**
 * Alma in the app (#308), read from the bank statements: the purchases found in the « ALMA » card
 * debits, the count of each said once by the user (kept with the data), and the planned instalments
 * « Alma · <shop> » made from them, refreshed whenever the operations change.
 */

const ANSWERS_KEY = 'budget:alma-plans';

function loadAnswers(): Record<string, number> {
	try {
		const v: unknown = JSON.parse(localStorage.getItem(ANSWERS_KEY) ?? '{}');
		return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number')) : {};
	} catch {
		return {};
	}
}

export const almaState = $state({ answers: loadAnswers() });
undoable(ANSWERS_KEY, () => (almaState.answers = loadAnswers()));

const purchases = $derived(almaPurchases(getTransactions(), almaState.answers, todayIso()));

/** Every Alma purchase of the statements, newest first. */
export const getAlmaPurchases = (): AlmaPurchase[] => [...purchases].sort((a, b) => b.paid[0]!.date.localeCompare(a.paid[0]!.date));

/** Purchases still running (or whose count is still to say). */
export const activeAlmaPurchases = (): AlmaPurchase[] => getAlmaPurchases().filter((p) => p.active);

/** Says how many times a purchase is paid in. */
export function setAlmaCount(id: string, count: number): void {
	almaState.answers = { ...almaState.answers, [id]: count };
	try {
		localStorage.setItem(ANSWERS_KEY, JSON.stringify(almaState.answers));
	} catch {
		return;
	}
	refreshAlmaPlanned();
}

/** Replaces the planned « Alma · » instalments with the ones the purchases give now (no write when unchanged). */
export function refreshAlmaPlanned(today = todayIso()): void {
	const planned = plannedNotDeleted(almaPlanned(purchases, today), new Set(txState.deletedKeys));
	const old = txState.imported.filter(isAlmaPlanned);
	const keys = new Set(old.map(txKey));
	if (old.length === planned.length && planned.every((p) => keys.has(txKey({ ...p, source: 'manual' })))) return;
	removeQuickEntries([...keys]);
	addQuickEntries(planned);
}

/** Remaining to pay, the next instalment and the purchases whose count is to say. */
export function almaSummary(today = todayIso()): { remaining: number; next: { date: string; amount: number; merchant: string } | null; running: number; toSay: number } {
	const active = activeAlmaPurchases();
	const left = active.flatMap((p) => p.left.filter((i) => i.date > today).map((i) => ({ ...i, merchant: p.merchant })));
	const next = left.sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
	return {
		remaining: left.reduce((a, i) => a + i.amount, 0),
		next: next ? { date: next.date, amount: next.amount, merchant: next.merchant } : null,
		running: active.filter((p) => p.count !== null).length,
		toSay: active.filter((p) => p.count === null).length
	};
}
