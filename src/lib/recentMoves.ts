import { isComputedEntry, isPlannedInstalment, signedAmount } from './data';
import { cleanLabel } from './format';
import { accountOf } from './scope';
import type { Transaction } from './types';

/**
 * Last movements of a set of accounts, for the sheet of a pocket on the Patrimoine page: what moved
 * the balance most recently, newest first. Operations still pending at the bank come first (no
 * date yet); computed entries (vouchers, cash) and instalments not debited yet are left out, since
 * they never touched the account.
 */
export interface RecentMove {
	tx: Transaction;
	/** Booking day, '' while the bank has not dated the operation. */
	date: string;
	label: string;
	amount: number;
	account: string;
}

export function recentMoves(txs: readonly Transaction[], accountIds: readonly string[], limit = 10): RecentMove[] {
	const wanted = new Set(accountIds);
	return txs
		.filter((tx) => wanted.has(accountOf(tx)) && !isComputedEntry(tx) && !isPlannedInstalment(tx))
		.map((tx, rank) => ({ tx, rank, date: tx.value_date ? tx.booking_date : '' }))
		.sort((a, b) => (a.date === b.date ? a.rank - b.rank : a.date === '' ? -1 : b.date === '' ? 1 : a.date < b.date ? 1 : -1))
		.slice(0, Math.max(0, limit))
		.map(({ tx, date }) => ({ tx, date, label: cleanLabel(tx.remittance_information), amount: signedAmount(tx), account: accountOf(tx) }));
}
