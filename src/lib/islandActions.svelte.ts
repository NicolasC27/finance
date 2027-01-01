import type { CategoryId, Transaction } from './types';
import type { ScheduleItem } from './schedule';
import { CATEGORIES, getCategory, txKey } from './categories';
import { budgetState, clearOverride, setOverride } from './budget.svelte';
import { setOverrideAndPrompt } from './rules.svelte';
import { getBudgetTransactions } from './transfers.svelte';
import { addQuickEntries, removeQuickEntry } from './store.svelte';
import { quickAccounts } from './quickEntry.svelte';
import { normalizeLabel, todayIso } from './forecast';
import { isComputedEntry, isPending } from './data';
import { listLabel } from './merchantSearch';
import { formatEUR } from './format';
import { showToast } from './ui.svelte';
import { type MenuInput } from './contextMenu.svelte';
import { catOf } from './islands.svelte';
import { paidEntry, resolveDrop, type DragPayload, type Rect } from './islandActions';

/**
 * Reactive side of the island actions (#232): the operation a finger drags across the plane (the
 * mouse uses the browser's own drag), the envelope rows that accept a drop, and the three actions,
 * all through the stores the pages use (overrides, budgets, quick entries): Ctrl+Z undoes them.
 */

export const dragState = $state<{ drag: (DragPayload & { x: number; y: number }) | null; over: CategoryId | null }>({ drag: null, over: null });

const targets = new Map<CategoryId, Element>();

/** Svelte action: the element takes drops for this envelope. */
export function dropTarget(node: Element, id: CategoryId) {
	targets.set(id, node);
	return {
		update(next: CategoryId) {
			if (next !== id) {
				if (targets.get(id) === node) targets.delete(id);
				id = next;
				targets.set(id, node);
			}
		},
		destroy() {
			if (targets.get(id) === node) targets.delete(id);
		}
	};
}

/** Where the drop targets are on screen now. */
export function targetRects(): { id: CategoryId; rect: Rect }[] {
	return [...targets].map(([id, el]) => {
		const r = el.getBoundingClientRect();
		return { id, rect: { left: r.left, top: r.top, right: r.right, bottom: r.bottom } };
	});
}

/** The operation of a drag payload, undefined once gone. */
export function findByKey(key: string): Transaction | undefined {
	return getBudgetTransactions().find((tx) => txKey(tx) === key);
}

/** Moves an operation to a category, as the category select of a row does; the toast puts it back. */
export function moveToCategory(tx: Transaction, to: CategoryId): void {
	if (resolveDrop(catOf(tx), to) === null) return;
	const key = txKey(tx);
	const before = budgetState.overrides[key];
	setOverrideAndPrompt(tx, to);
	showToast(`${listLabel(tx)} → ${getCategory(to).label}`, 'Annuler', () => (before ? setOverride(key, before) : clearOverride(key)));
}

/** Right-click entries of an operation row: every category it can move to. */
export function categoryMenu(tx: Transaction): MenuInput[] {
	const current = catOf(tx);
	return [
		{
			label: 'Catégorie',
			category: current,
			items: CATEGORIES.map((c) => ({ label: c.label, category: c.id, disabled: c.id === current, onSelect: () => moveToCategory(tx, c.id) }))
		}
	];
}

const byDateDesc = (a: Transaction, b: Transaction) => (a.booking_date < b.booking_date ? 1 : a.booking_date > b.booking_date ? -1 : 0);

/**
 * Marks a direct debit as paid: a quick entry of today with the words of its latest operation, so
 * the schedule sees the occurrence and the statement replaces it at the next import.
 */
export function markPaid(item: ScheduleItem): void {
	const key = item.series!.slice('debit:'.length);
	const latest = getBudgetTransactions()
		.filter((t) => !isPending(t) && !isComputedEntry(t) && normalizeLabel(t) === key)
		.sort(byDateDesc)[0];
	const entry = paidEntry(item, latest, todayIso(), quickAccounts()[0]!.id);
	if (!entry) return;
	const stored = addQuickEntries([entry])[0]!;
	const storedKey = txKey(stored);
	const overridden = !!item.categoryId && catOf(stored) !== item.categoryId;
	if (overridden) setOverride(storedKey, item.categoryId!);
	showToast(`${item.label} : ${formatEUR(item.amount!)} saisis, à rapprocher du relevé`, 'Annuler', () => {
		if (overridden) clearOverride(storedKey);
		removeQuickEntry(storedKey);
	});
}
