import { isPending, signedAmount } from './data';
import type { Transaction } from './types';

/**
 * PayPal purchases (#329), pure. The PayPal account (bank connection) names the real shop of each
 * purchase (its creditor); the bank or Krak card statement only says « PAYPAL ». A purchase pairs
 * with the PayPal debit of the same amount booked from 1 day before to 5 days after it: the bank line
 * then shows the shop, and the PayPal copy leaves the budget (it is the same money). A purchase paid
 * from the PayPal balance has no bank debit and stays counted.
 */

export const isPaypalAccount = (tx: Transaction): boolean => (tx.account ?? '').startsWith('paypal');

/** Bank or card debit made through PayPal. */
export const isPaypalFunding = (tx: Transaction): boolean =>
	!isPaypalAccount(tx) && tx.credit_debit_indicator === 'DBIT' && /\bPAYPAL\b/i.test(tx.remittance_information.join(' '));

const PAIR_DAYS = { before: 1, after: 5 } as const;
const dayNumber = (iso: string) => Date.parse(`${iso}T12:00:00Z`) / 86_400_000;

export interface PaypalPairs {
	/** Bank debit → the PayPal purchase it paid. */
	purchaseOf: Map<Transaction, Transaction>;
	/** PayPal purchases paid by a bank debit: left out of the budget. */
	mirrors: Set<Transaction>;
}

export function pairPaypal(txs: readonly Transaction[]): PaypalPairs {
	const fundings = new Map<number, Transaction[]>();
	const purchases: Transaction[] = [];
	for (const tx of txs) {
		if (isPending(tx)) continue;
		if (isPaypalFunding(tx)) {
			const c = Math.round(-signedAmount(tx) * 100);
			fundings.set(c, [...(fundings.get(c) ?? []), tx]);
		} else if (isPaypalAccount(tx) && tx.credit_debit_indicator === 'DBIT') purchases.push(tx);
	}
	const purchaseOf = new Map<Transaction, Transaction>();
	const mirrors = new Set<Transaction>();
	for (const p of purchases.sort((a, b) => a.booking_date.localeCompare(b.booking_date))) {
		const day = dayNumber(p.booking_date);
		let best: Transaction | null = null;
		let bestGap = Infinity;
		for (const f of fundings.get(Math.round(-signedAmount(p) * 100)) ?? []) {
			if (purchaseOf.has(f)) continue;
			const gap = dayNumber(f.booking_date) - day;
			if (gap < -PAIR_DAYS.before || gap > PAIR_DAYS.after || Math.abs(gap) >= Math.abs(bestGap)) continue;
			best = f;
			bestGap = gap;
		}
		if (!best) continue;
		purchaseOf.set(best, p);
		mirrors.add(p);
	}
	return { purchaseOf, mirrors };
}

const LEGAL = /\b(LTD|LIMITED|SARL|SAS|SASU|INC|GMBH|LLC|PLC|S\.?A|B\.?V|EUROPE|IRELAND|LUXEMBOURG|INTERNATIONAL)\b\.?/gi;

/** Shop name of a PayPal purchase without its legal form: « Google Payment Ireland Ltd. » → « Google Payment ». */
export function shopLabel(purchase: Transaction): string {
	const raw = purchase.remittance_information.join(' ').replace(/\s+/g, ' ').trim();
	const short = raw.replace(LEGAL, ' ').replace(/[\s,.-]+$/g, '').replace(/\s+/g, ' ').trim();
	return short || raw;
}
