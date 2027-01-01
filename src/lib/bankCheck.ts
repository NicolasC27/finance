import type { Transaction } from './types';
import { isImplicitDemo, type AccountView } from './accountBalances';
import { isPending, signedAmount } from './data';
import { isBankTx } from './scope';

/**
 * Balance check (#375, pure): the balance a bank reports against the one the app computes for the
 * same day. A gap means an operation is missing or doubled.
 */

const r2 = (v: number): number => Math.round(v * 100) / 100;

export interface BalanceCheck {
	bank: number;
	app: number;
	/** Bank minus app; 0 when they agree. */
	gap: number;
	day: string | null;
}

/**
 * Null without a figure to compare: no balance from the bank, or an account the app only sums up
 * from its first import (no statement balance to start from, so its total means nothing).
 * Operations booked after the bank's day and entries typed by hand are left out; operations still
 * pending are allowed for, as some banks report a balance that includes them.
 */
export function checkBalance(view: Pick<AccountView, 'id' | 'balance' | 'manualCounted' | 'declared' | 'computedFrom'>, bank: { balance: number | null; date: string | null } | undefined, txs: readonly Transaction[]): BalanceCheck | null {
	if (typeof bank?.balance !== 'number') return null;
	if (view.declared === undefined && view.computedFrom === 'flow') return null;
	let later = 0;
	let pending = 0;
	for (const tx of txs) {
		if ((tx.account ?? 'cm') !== view.id || !isBankTx(tx) || isImplicitDemo(tx) || tx.source === 'manual') continue;
		if (isPending(tx)) pending += signedAmount(tx);
		else if (bank.date && tx.booking_date > bank.date) later += signedAmount(tx);
	}
	const app = r2(view.balance - (view.manualCounted ?? 0) - later);
	const gap = r2(bank.balance - app);
	return { bank: bank.balance, app, gap: Math.abs(gap) < 0.005 || Math.abs(gap - r2(pending)) < 0.005 ? 0 : gap, day: bank.date };
}

export interface BankCheck {
	ok: boolean;
	/** Sum of the accounts' gaps, whatever their sign (two gaps must not cancel out). */
	gap: number;
}

/** One verdict for a bank's accounts, null when none could be compared. */
export function summarizeChecks(checks: readonly (BalanceCheck | null)[]): BankCheck | null {
	const known = checks.filter((c): c is BalanceCheck => c !== null);
	if (!known.length) return null;
	const gap = r2(known.reduce((s, c) => s + Math.abs(c.gap), 0));
	return { ok: gap === 0, gap };
}
