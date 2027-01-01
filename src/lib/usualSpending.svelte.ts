import type { CategoryId } from './types';
import { categorize } from './categories';
import { subcategorize } from './subcategories';
import { budgetState } from './budget.svelte';
import { getMerchantCategoryMap } from './store.svelte';
import { getBudgetTransactions } from './transfers.svelte';
import { monthTotals, isBudgetFlow } from './totals';
import { signedAmount } from './data';
import { todayIso } from './rangeCalendar';

/**
 * Spending of each of the last 12 complete months, oldest first: internal transfers out (budget
 * transactions) and vehicle purchases left aside. The base of the usual monthly spending shared by
 * the emergency fund card and the « Bilan » (referenceSpending caps the one-off months).
 */
const months = $derived.by(() => {
	const monthKey = todayIso().slice(0, 7);
	const txs = getBudgetTransactions();
	const mm = getMerchantCategoryMap();
	const catOf = (tx: Parameters<typeof categorize>[0]): CategoryId => categorize(tx, budgetState.overrides, undefined, mm);
	const keys = [...new Set(txs.filter(isBudgetFlow).map((t) => t.booking_date.slice(0, 7)))].filter((m) => m < monthKey).sort().slice(-12);
	return keys.map((m) => {
		const purchase = txs.filter((t) => t.booking_date.startsWith(m) && isBudgetFlow(t) && subcategorize(t, budgetState.overrides, undefined, mm) === 'achat-vehicule').reduce((s, t) => s - signedAmount(t), 0);
		return Math.max(0, monthTotals(txs, m, catOf).expenses - purchase);
	});
});

export function getUsualSpendingMonths(): number[] {
	return months;
}
