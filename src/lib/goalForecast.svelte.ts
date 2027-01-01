import { monthlyAnalytics, savingsMonths } from './analytics';
import { budgetState } from './budget.svelte';
import { categorize } from './categories';
import { partialMonthIndexes } from './freshness';
import { todayIso } from './rangeCalendar';
import { getMerchantCategoryMap, getTransactions } from './store.svelte';
import { subcategorize } from './subcategories';
import { lastFlowDate } from './totals';
import { getBudgetTransactions } from './transfers.svelte';
import type { CategoryId, Transaction } from './types';

/**
 * Net savings of the last complete months (the goal forecast draws from them, goalForecast.ts):
 * the same months the Analyse page keeps for its savings figures — complete, with operations and
 * with income imported — twelve at most, oldest first.
 */

const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
const subOf = (tx: Transaction) => subcategorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

const history = $derived.by((): number[] => {
	const budgetTxs = getBudgetTransactions();
	const data = monthlyAnalytics(budgetTxs, getTransactions(), catOf, subOf, 13);
	const partial = partialMonthIndexes(data.months, lastFlowDate(budgetTxs), todayIso());
	return savingsMonths(data, partial)
		.kept.slice(-12)
		.map((i) => data.savings[i] ?? 0);
});

export function getSavingsHistory(): number[] {
	return history;
}
