import type { Transaction } from './types';

/**
 * Shop behind an intermediary line (#329): a bank debit « PAYPAL » paired with the PayPal account's
 * purchase gives that purchase, whose label names the real shop. Injected by paypal.svelte.ts (this
 * file stays pure); read on every call, hence reactive inside the $derived that label or categorise.
 */
let lookup: ((tx: Transaction) => Transaction | undefined) | null = null;

export function setViaShop(fn: ((tx: Transaction) => Transaction | undefined) | null): void {
	lookup = fn;
}

export function viaShopOf(tx: Transaction): Transaction | undefined {
	return lookup?.(tx);
}
