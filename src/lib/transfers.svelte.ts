import { undoable } from './undo.svelte';
import type { Transaction } from './types';
import { txKey } from './categories';
import { getTransactions, onQuickEntryReplaced } from './store.svelte';
import { accountState } from './accounts.svelte';
import { getPortageEntries } from './portage.svelte';
import { getCashEntries, isWalletWithdrawal, walletWithdrawalKeys } from './wallet.svelte';
import { getShareLines, shareExclusion } from './refunds.svelte';
import { isPaypalMirror } from './paypal.svelte';
import { expandForBudget } from './splits.svelte';
import {
	detectTransferPairs,
	holderNamesFromLabels,
	pairKeys,
	recurringTransferNotes,
	type TransferPair
} from './transfers';

/**
 * Internal transfers store (SPEC v13 §C.2), Svelte 5 runes.
 *
 * Persisted in `budget:internal-transfers` as { excluded, dismissed } (invalid JSON → empty store;
 * unavailable storage keeps the decisions in memory for the session):
 * - excluded: txKeys hidden from the budget totals (spending/income, donut, forecast, report,
 *   insights) BUT still counted in account balances (Patrimoine) and visible on Transactions with a
 *   badge.
 * - dismissed: txKeys the user chose to KEEP (remembered decision, never offered again by the
 *   dialog).
 * A withdrawal into the cash wallet is out of the budget by a derived rule, never through these
 * lists: it is not « hidden by the user » (isHidden), and hiding or bringing it back never writes
 * its key (excludeKeys, includeKeys).
 *
 * The confirmation dialog opens only once per detection batch (initial load or import) through
 * reviewTransfers().
 */

export const TRANSFERS_KEY = 'budget:internal-transfers';

interface TransferStore {
	excluded: string[];
	dismissed: string[];
}

const canStore = typeof localStorage !== 'undefined';

function loadTransfers(): TransferStore {
	if (!canStore) return { excluded: [], dismissed: [] };
	try {
		const parsed = JSON.parse(localStorage.getItem(TRANSFERS_KEY) ?? 'null') as Partial<TransferStore> | null;
		if (parsed && Array.isArray(parsed.excluded)) {
			return {
				excluded: parsed.excluded.filter((k) => typeof k === 'string'),
				dismissed: Array.isArray(parsed.dismissed) ? parsed.dismissed.filter((k) => typeof k === 'string') : []
			};
		}
	} catch {
	}
	return { excluded: [], dismissed: [] };
}

export const transferState = $state({
	...loadTransfers(),
	/** Confirmation dialog open (once per detection batch). */
	reviewOpen: false
});

undoable(TRANSFERS_KEY, () => Object.assign(transferState, loadTransfers()));

function persist(): void {
	if (!canStore) return;
	try {
		localStorage.setItem(
			TRANSFERS_KEY,
			JSON.stringify({ excluded: transferState.excluded, dismissed: transferState.dismissed })
		);
	} catch {
	}
}

const excludedSet = $derived(new Set(transferState.excluded));
const dismissedSet = $derived(new Set(transferState.dismissed));

/** Is the key out of the budget totals: hidden by the user (isHidden), a withdrawal that went into the cash wallet, or left out by a spend for someone (isShareExcluded)? */
export function isExcluded(key: string): boolean {
	return excludedSet.has(key) || isWalletWithdrawal(key) || shareExclusion(key) !== undefined;
}

/**
 * Out of the budget by the user or as a withdrawal into the cash wallet, spends for someone left
 * aside: what the categorisation may read (the vacation rule), since the ardoise itself categorises.
 */
export function isExcludedBeforeShares(key: string): boolean {
	return excludedSet.has(key) || isWalletWithdrawal(key);
}

/** Left out of the budget by a derived rule (withdrawal into the cash wallet, spend for someone): never hidden nor brought back by hand. */
export function isRuleExcluded(key: string): boolean {
	return isWalletWithdrawal(key) || shareExclusion(key) !== undefined;
}

/** Is the key hidden from the budget by the user (persisted list)? A withdrawal into the cash wallet is not, though out of the budget. */
export function isHidden(key: string): boolean {
	return excludedSet.has(key);
}

/** Holder names detected from the account registry (name heuristic). */
const holderNames = $derived(holderNamesFromLabels(accountState.accounts.map((a) => a.label)));

/** All pairs/candidates detected on the current transactions. */
const detectedPairs = $derived(detectTransferPairs(getTransactions(), holderNames));

export function getDetectedPairs(): TransferPair[] {
	return detectedPairs;
}

/** Keys detected as internal transfers (excluded or not), withdrawals into the cash wallet included: Transactions filter. */
const internalKeys = $derived.by((): Set<string> => {
	const set = new Set<string>([...transferState.excluded, ...walletWithdrawalKeys()]);
	for (const pair of detectedPairs) for (const k of pairKeys(pair)) set.add(k);
	return set;
});

/** Is the key an internal transfer (detected or excluded)? */
export function isInternal(key: string): boolean {
	return internalKeys.has(key);
}

/** Number of operations detected as internal transfers (filter chip). */
export function internalCount(): number {
	return internalKeys.size;
}

/** Pairs NOT decided yet (neither excluded nor kept): subject of the dialog. */
const undecidedPairs = $derived(
	detectedPairs.filter((pair) => pairKeys(pair).some((k) => !excludedSet.has(k) && !dismissedSet.has(k)))
);

export function getUndecidedPairs(): TransferPair[] {
	return undecidedPairs;
}

/** 'Virement régulier' mentions of the undecided pairs (dialog). */
export function getUndecidedNotes(): { target: string; monthly: number; months: number }[] {
	return recurringTransferNotes(undecidedPairs, getTransactions());
}

/**
 * Reviews the detections (initial load / end of import): opens the dialog ONCE per batch if
 * undecided pairs remain.
 */
export function reviewTransfers(): void {
	if (undecidedPairs.length > 0) transferState.reviewOpen = true;
}

/** 'Masquer du budget': the keys leave the totals (persisted decision); a withdrawal into the cash wallet is never written. */
export function excludeKeys(keys: string[]): void {
	if (keys.length === 0) return;
	const add = new Set(keys.filter((k) => !excludedSet.has(k) && !isWalletWithdrawal(k)));
	if (add.size === 0) return;
	transferState.excluded = [...transferState.excluded, ...add];
	transferState.dismissed = transferState.dismissed.filter((k) => !add.has(k));
	persist();
}

/** An operation hidden from the budget stays hidden when its key changes (quick entry replaced at import, or back on undo). */
function moveExcluded(from: string, to: string): boolean {
	if (from === to || !excludedSet.has(from) || excludedSet.has(to)) return false;
	transferState.excluded = transferState.excluded.map((k) => (k === from ? to : k));
	persist();
	return true;
}
onQuickEntryReplaced(moveExcluded);

/** 'Garder' / 'Réintégrer au budget': remembered decision (never offered again); a withdrawal into the cash wallet stays out of the budget and out of the lists. */
export function includeKeys(input: string[]): void {
	const keys = input.filter((k) => !isWalletWithdrawal(k));
	if (keys.length === 0) return;
	const wanted = new Set(keys);
	transferState.excluded = transferState.excluded.filter((k) => !wanted.has(k));
	const add = keys.filter((k) => !dismissedSet.has(k));
	transferState.dismissed = [...transferState.dismissed, ...add];
	persist();
}

/**
 * Undo of 'Masquer du budget' (excludeKeys): the keys go back into the budget totals and get back
 * their previous « kept » decision (only those in `wasDismissed`), so the dialog may offer the
 * others again, unlike includeKeys which remembers every key as kept.
 */
export function unexcludeKeys(keys: readonly string[], wasDismissed: readonly string[] = []): void {
	if (keys.length === 0) return;
	const wanted = new Set(keys);
	transferState.excluded = transferState.excluded.filter((k) => !wanted.has(k));
	const add = wasDismissed.filter((k) => wanted.has(k) && !dismissedSet.has(k));
	if (add.length) transferState.dismissed = [...transferState.dismissed, ...add];
	persist();
}

/** Resolves the whole dialog batch at once: hide (excluded) or keep (dismissed). */
export function resolveReview(hide: boolean): void {
	const keys = undecidedPairs.flatMap(pairKeys);
	if (hide) excludeKeys(keys);
	else includeKeys(keys);
	transferState.reviewOpen = false;
}

/**
 * Resolves the dialog line by line: ticked pairs leave the budget totals (excluded), unticked ones
 * are kept (dismissed, never offered again). Each key belongs to one pair only (1-to-1 matching).
 */
export function resolveReviewSelection(hideKeys: string[], keepKeys: string[]): void {
	const hidden = new Set(hideKeys);
	excludeKeys(hideKeys);
	includeKeys(keepKeys.filter((k) => !hidden.has(k)));
	transferState.reviewOpen = false;
}

/**
 * 'Plus tard' / Escape: closes the dialog WITHOUT deciding anything; the pairs stay undecided and
 * are offered again at the next load or import.
 */
export function closeReview(): void {
	transferState.reviewOpen = false;
}

/**
 * Transactions of the BUDGET scope: all except the excluded internal transfers, the withdrawals
 * that went into the cash wallet and what a spend for someone leaves out, plus the computed portage
 * entries (meal vouchers, culture vouchers, advanced expenses), the cash wallet entries (cash
 * spends, write-offs) and the ardoise lines (friend's part, resale discount); a split operation counts
 * as its parts (#328) and the PayPal copy of a purchase paid by the bank is left out (#329). Single source
 * of the aggregations (budget, donut, forecast, report, insights); account balances (Patrimoine) use
 * getTransactions(), without those entries.
 */
const budgetTransactions = $derived([
	...getTransactions()
		.filter((tx) => {
			const key = txKey(tx);
			return !excludedSet.has(key) && !isWalletWithdrawal(key) && shareExclusion(key) === undefined && !isPaypalMirror(key);
		})
		.flatMap(expandForBudget),
	...[...getPortageEntries(), ...getCashEntries()].filter((tx) => shareExclusion(txKey(tx)) === undefined),
	...getShareLines()
]);

export function getBudgetTransactions(): Transaction[] {
	return budgetTransactions;
}

/** Operations of the Transactions list: the bank's, plus the portage and cash wallet entries (budget only). */
const listedTransactions = $derived([...getTransactions(), ...getPortageEntries(), ...getCashEntries(), ...getShareLines()]);

export function getListedTransactions(): Transaction[] {
	return listedTransactions;
}

/** Number of internal transfers hidden by the user in a batch of transactions (import feedback « virements masqués »); withdrawals into the cash wallet are not transfers and do not count. */
export function countExcludedAmong(txs: Transaction[]): number {
	let n = 0;
	for (const tx of txs) if (excludedSet.has(txKey(tx))) n++;
	return n;
}
