import { categorize } from './categories';
import { budgetState } from './budget.svelte';
import { availableBudgets, earliestSince, envelopeCarry, monthsBefore, nextMonth, type EnvelopeCarry } from './envelopeCarry';
import { todayIso } from './rangeCalendar';
import { getMerchantCategoryMap } from './store.svelte';
import { monthSpend } from './totals';
import { getBudgetTransactions } from './transfers.svelte';
import type { CategoryId, Transaction } from './types';

/**
 * Carry of the envelopes fed by the live stores (envelopeCarry.ts): the net spending of every
 * month since the earliest carrying envelope started, then the budgets of a month with their carry
 * applied. Every page reads `budgetsFor(month)` where it used to read the raw budgets, so a
 * monthly envelope is untouched and a rolling one or a pot shows what it really has.
 */

const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

/** Net spending per category of every month from the earliest carry start to the month after today. */
const spentByMonth = $derived.by((): ReadonlyMap<string, ReadonlyMap<CategoryId, number>> => {
	const since = earliestSince(budgetState.envelopeModes);
	const out = new Map<string, ReadonlyMap<CategoryId, number>>();
	if (!since) return out;
	const txs = getBudgetTransactions();
	for (const m of monthsBefore(since, nextMonth(todayIso().slice(0, 7)))) out.set(m, monthSpend(txs, m, catOf).byCategory);
	return out;
});

function spentOf(id: CategoryId, month: string): number {
	return spentByMonth.get(month)?.get(id) ?? 0;
}

/** Carry of one envelope for `month` (monthly: nothing carried). */
export function carryOf(id: CategoryId, month: string): EnvelopeCarry {
	return envelopeCarry(budgetState.envelopeModes[id], budgetState.budgets[id] ?? 0, month, (m) => spentOf(id, m));
}

/** Budgets of `month` with their carry applied: what each envelope may spend that month. */
export function budgetsFor(month: string): Partial<Record<CategoryId, number>> {
	if (earliestSince(budgetState.envelopeModes) === null) return budgetState.budgets;
	return availableBudgets(budgetState.budgets, budgetState.envelopeModes, month, spentOf);
}
