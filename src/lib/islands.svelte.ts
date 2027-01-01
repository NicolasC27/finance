import { getBudgetTransactions } from './transfers.svelte';
import { getMerchantCategoryMap } from './store.svelte';
import { budgetState } from './budget.svelte';
import { categorize, CATEGORIES } from './categories';
import { subcategorize } from './subcategories';
import { isExpenseCategory } from './flow';
import { isPending } from './data';
import { isBudgetFlow, monthSpend, expenseBudgetTotal } from './totals';
import { getAccountsView } from './wealth.svelte';
import { taxAsideOf } from './taxAside.svelte';
import { monthKeyOf } from './format';
import type { CategoryId, Transaction } from './types';

/**
 * Figures shared by the islands of the « Carte » plane (#231): the confirmed budget operations,
 * the category of an operation as the budget sees it, a month's spending and envelopes, the
 * current-account balance. Each island derives its own view from these; the plane picks the month.
 */

export const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
export const subOf = (tx: Transaction) => subcategorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

const confirmed = $derived(getBudgetTransactions().filter((tx) => !isPending(tx) && isBudgetFlow(tx)));

/** Confirmed operations that count in the budget. */
export function getConfirmed(): Transaction[] {
	return confirmed;
}

const dataMonths = $derived([...new Set(confirmed.map((tx) => monthKeyOf(tx.booking_date)))].sort());

/** Months with confirmed budget operations, oldest first. */
export function getDataMonths(): string[] {
	return dataMonths;
}

export interface Envelope {
	id: CategoryId;
	label: string;
	color: string;
	budget: number;
	used: number;
	/** Share of the envelope used, capped at 1. */
	fill: number;
	over: boolean;
}

export interface MonthFigures {
	spend: ReturnType<typeof monthSpend>;
	/** Sum of the expense envelopes (0 without any budget). */
	budgetTotal: number;
	left: { left: number; total: number } | null;
	/** Set aside for the income tax this month, already taken off `left`. */
	aside: number;
	/** Budgeted expense categories, the fullest first. */
	envelopes: Envelope[];
}

/** Spending and envelopes of a month. */
export function monthFigures(month: string): MonthFigures {
	const spend = monthSpend(confirmed, month, catOf);
	const budgetTotal = expenseBudgetTotal(budgetState.budgets);
	const envelopes = CATEGORIES.filter((c) => isExpenseCategory(c.id) && (budgetState.budgets[c.id] ?? 0) > 0)
		.map((c) => {
			const budget = budgetState.budgets[c.id]!;
			const used = Math.max(0, spend.byCategory.get(c.id) ?? 0);
			return { id: c.id, label: c.label, color: c.color, budget, used, fill: Math.min(1, used / budget), over: used > budget };
		})
		.sort((a, b) => b.used / b.budget - a.used / a.budget);
	const aside = taxAsideOf(month);
	return { spend, budgetTotal, left: budgetTotal > 0 ? { left: budgetTotal - spend.total - aside, total: budgetTotal } : null, aside, envelopes };
}

const balance = $derived.by((): number | null => {
	const accounts = getAccountsView();
	if (accounts.length === 0) return null;
	const current = accounts.filter((a) => a.kind === 'courant');
	const pick = current.length > 0 ? current : accounts.filter((a) => a.kind !== 'pret' && a.kind !== 'livret');
	return (pick.length > 0 ? pick : accounts).reduce((sum, a) => sum + (a.declared ?? a.computed), 0);
});

/** Balance of the current accounts (declared by the statement, else computed), null without accounts. */
export function getCurrentBalance(): number | null {
	return balance;
}

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n > 1 ? many : one}`;
