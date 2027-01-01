import { signedAmount } from './data';
import type { CategoryId, Transaction } from './types';

/**
 * One payment split into categories (#328), pure: the parts of an operation, each with its amount
 * (positive) and category, whose sum is the operation's amount. The budget scope counts the parts
 * instead of the operation; balances keep the operation.
 */

export interface SplitPart {
	amount: number;
	category: CategoryId;
}

const cents = (n: number) => Math.round(n * 100);

/** Two parts or more, each above zero, adding up to the operation's amount (to the cent). */
export function validParts(parts: readonly SplitPart[] | undefined, total: number): parts is readonly SplitPart[] {
	if (!parts || parts.length < 2 || parts.some((p) => !(p.amount > 0))) return false;
	return parts.reduce((a, p) => a + cents(p.amount), 0) === cents(Math.abs(total));
}

/** What is left for the last part once the others are typed (never below 0). */
export function restOf(total: number, others: readonly number[]): number {
	return Math.max(0, cents(Math.abs(total)) - others.reduce((a, n) => a + cents(n), 0)) / 100;
}

/** Biggest part (the first on a tie): the category the row shows. */
export function biggestPart(parts: readonly SplitPart[]): SplitPart {
	return parts.reduce((a, p) => (p.amount > a.amount ? p : a));
}

/** Budget lines of a split operation: copies with the part's amount and category, told apart in their key. */
export function expandSplit(tx: Transaction, parts: readonly SplitPart[]): Transaction[] {
	if (!validParts(parts, signedAmount(tx))) return [tx];
	return parts.map((p, i) => ({
		...tx,
		transaction_amount: { ...tx.transaction_amount, amount: p.amount.toFixed(2) },
		virtual_category: p.category,
		dup_index: (tx.dup_index ?? 0) * 100 + 90 + i,
		split_part: { n: i + 1, of: parts.length }
	}));
}

/**
 * Parts of an Amazon line whose items fall in several categories (#335): one per category, in
 * proportion to the items' amounts, the last one taking the rest; null when one category covers it.
 */
export function amazonParts(items: readonly { name: string; amount: number }[], total: number, classify: (name: string) => CategoryId | null, fallback: CategoryId): SplitPart[] | null {
	const byCat = new Map<CategoryId, number>();
	for (const it of items) if (it.amount > 0) byCat.set(classify(it.name) ?? fallback, (byCat.get(classify(it.name) ?? fallback) ?? 0) + it.amount);
	const sum = [...byCat.values()].reduce((a, n) => a + n, 0);
	if (byCat.size < 2 || sum <= 0) return null;
	const abs = Math.abs(total);
	const entries = [...byCat].sort((a, b) => b[1] - a[1]);
	const parts = entries.slice(0, -1).map(([category, n]) => ({ category, amount: Math.round((abs * n * 100) / sum) / 100 }));
	const last = restOf(abs, parts.map((p) => p.amount));
	if (last <= 0 || parts.some((p) => p.amount <= 0)) return null;
	return [...parts, { category: entries.at(-1)![0], amount: last }];
}
