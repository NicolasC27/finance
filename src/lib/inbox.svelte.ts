import { activeAlmaPurchases } from './alma.svelte';
import { getPendingAnomalies } from './anomaly.svelte';
import { isPlannedInstalment } from './data';
import { getProPurchases } from './monthTasks.svelte';
import { quickEntryStale } from './quickEntry.svelte';
import { getSortQueue } from './sortQueue.svelte';
import { getTransactions } from './store.svelte';

/**
 * « À traiter » (#313): what waits for a decision, gathered from the pages where it was spread: the
 * operations to sort (the existing queue), the Alma purchases whose count is to say, the unusual
 * amounts, the professional purchases to declare, the quick entries absent from the statements.
 */

const almaToSay = $derived(activeAlmaPurchases().filter((p) => p.count === null));
const staleEntries = $derived(getTransactions().filter((t) => t.source === 'manual' && !isPlannedInstalment(t) && quickEntryStale(t)));

export const getAlmaToSay = () => almaToSay;
export const getStaleEntries = () => staleEntries;

/** Decisions other than sorting. */
export function otherDecisions(): number {
	return almaToSay.length + getPendingAnomalies().length + getProPurchases().length + staleEntries.length;
}

/** Everything the « À traiter » link counts. */
export function inboxCount(): number {
	return getSortQueue().length + otherDecisions();
}
