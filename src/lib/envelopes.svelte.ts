import { categorize } from './categories';
import { budgetState } from './budget.svelte';
import { budgetsFor } from './envelopeCarry.svelte';
import { envelopeGauge, type EnvelopeGauge } from './envelopes';
import { todayIso } from './rangeCalendar';
import { getMerchantCategoryMap } from './store.svelte';
import { monthTotals } from './totals';
import { getBudgetTransactions } from './transfers.svelte';
import { periodKeyOf } from './period.svelte';
import type { CategoryId, Transaction } from './types';

/** Day the envelope marks are judged on: today, checked every minute (a tab left open across the 1st, or a pay day, moves on). */
let currentDay = $state(todayIso());
if (typeof window !== 'undefined') {
	setInterval(() => {
		const day = todayIso();
		if (day !== currentDay) currentDay = day;
	}, 60_000);
}

/** The period running today: the calendar month ('YYYY-MM'), or the pay period (period.ts). */
const currentMonth = $derived(periodKeyOf(currentDay));

/** The current month ('YYYY-MM'), or the current pay period key. */
export function getCurrentMonth(): string {
	return currentMonth;
}

const spentThisMonth = $derived(
	monthTotals(getBudgetTransactions(), currentMonth, (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap())).byCategory
);

/**
 * Envelope gauge of a category for an operation of `month`: only the current month has a gauge
 * (an old operation does not say how this month is going), and only a category with a budget.
 */
export function envelopeUse(id: CategoryId, month: string | undefined): EnvelopeGauge | null {
	if (month !== currentMonth) return null;
	return envelopeGauge(spentThisMonth.get(id) ?? 0, budgetsFor(currentMonth)[id]);
}

/** Spending per category of the current month (the « depuis ta dernière visite » snapshot reads it too). */
export function getSpentThisMonth(): ReadonlyMap<CategoryId, number> {
	return spentThisMonth;
}
