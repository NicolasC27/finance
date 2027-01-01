import { txKey } from './categories';
import { pairPaypal } from './paypal';
import { getTransactions } from './store.svelte';
import type { Transaction } from './types';
import { setViaShop } from './viaShop';

/**
 * PayPal purchases paired with the bank debits that paid them (#329): the bank line reads as the
 * shop (label, logo, category through viaShop) and the PayPal copy leaves the budget.
 */

const pairs = $derived(pairPaypal(getTransactions()));
const purchaseByKey = $derived(new Map([...pairs.purchaseOf].map(([funding, purchase]) => [txKey(funding), purchase])));
const fundingByKey = $derived(new Map([...pairs.purchaseOf].map(([funding, purchase]) => [txKey(purchase), funding])));

setViaShop((tx) => (purchaseByKey.size ? purchaseByKey.get(txKey(tx)) : undefined));

/** PayPal purchase a bank debit paid, if paired. */
export const paypalPurchaseOf = (tx: Transaction): Transaction | undefined => purchaseByKey.get(txKey(tx));

/** Bank debit that paid a PayPal purchase, if paired. */
export const paypalFundingOf = (tx: Transaction): Transaction | undefined => fundingByKey.get(txKey(tx));

/** PayPal copy of a purchase already counted through its bank debit. */
export const isPaypalMirror = (key: string): boolean => fundingByKey.has(key);
