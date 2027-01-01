import { isPending, isPlannedInstalment, signedAmount } from './data';
import { median } from './forecast';
import type { Transaction } from './types';

/**
 * « Fil » view of Transactions (#311), pure: the rows grouped per day in the order given, each day
 * with what was spent and received (counted like the page totals), and the usual day to compare.
 */

export interface FeedDay {
	/** YYYY-MM-DD, '' for the operations still pending at the bank. */
	day: string;
	txs: Transaction[];
	spend: number;
	income: number;
}

const dayOf = (tx: Transaction) => (isPending(tx) && !isPlannedInstalment(tx) ? '' : tx.booking_date);
const round = (n: number) => Math.round(n * 100) / 100;

export function feedDays(txs: readonly Transaction[], counted: (tx: Transaction) => boolean): FeedDay[] {
	const out: FeedDay[] = [];
	for (const tx of txs) {
		const day = dayOf(tx);
		let d = out.at(-1);
		if (!d || d.day !== day) out.push((d = { day, txs: [], spend: 0, income: 0 }));
		d.txs.push(tx);
		if (!counted(tx)) continue;
		const a = signedAmount(tx);
		if (a < 0) d.spend = round(d.spend - a);
		else d.income = round(d.income + a);
	}
	return out;
}

/** Spending of the usual day: median of the days with spending (0 when none). */
export function usualDaySpend(txs: readonly Transaction[], counted: (tx: Transaction) => boolean): number {
	const byDay = new Map<string, number>();
	for (const tx of txs) {
		const a = signedAmount(tx);
		const day = dayOf(tx);
		if (!day || a >= 0 || !counted(tx) || isPlannedInstalment(tx)) continue;
		byDay.set(day, (byDay.get(day) ?? 0) - a);
	}
	return round(median([...byDay.values()]));
}
