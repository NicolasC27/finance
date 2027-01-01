import { anomalyKey, detectAnomalies, type Anomaly } from './anomaly';
import { isComputedEntry, isPending, signedAmount } from './data';
import { normalizeLabel } from './forecast';
import { getFixedDebits } from './schedule.svelte';
import { persistJson } from './storage';
import { getBudgetTransactions } from './transfers.svelte';
import type { Transaction } from './types';

/**
 * Unusual amounts, app side (anomaly.ts): each live fixed charge of the schedule judged on its
 * occurrences on the statements (about a year). An acknowledgement (« Montant inhabituel vu »)
 * covers that series at that amount and is kept with the data: the same spike never alerts twice,
 * a new one does.
 */

const SEEN_KEY = 'budget:anomaly-seen';
/** Occurrences behind the baseline: about a year of a monthly bill. */
const MAX_OCCURRENCES = 13;

function loadSeen(): string[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const parsed = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown;
		return Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [];
	} catch {
		return [];
	}
}

const seen = $state({ keys: loadSeen() });

const confirmed = $derived(getBudgetTransactions().filter((tx) => !isPending(tx) && !isComputedEntry(tx)));
const liveDebits = $derived(getFixedDebits().filter((r) => r.active));

/** Debits of each live fixed charge on the statements, by its grouping key, oldest first. */
const occurrencesByKey = $derived.by(() => {
	const keys = new Set(liveDebits.map((r) => r.key));
	const map = new Map<string, { date: string; amount: number }[]>();
	for (const tx of confirmed) {
		const amount = -signedAmount(tx);
		if (amount <= 0) continue;
		const key = normalizeLabel(tx);
		if (!keys.has(key)) continue;
		map.set(key, [...(map.get(key) ?? []), { date: tx.booking_date, amount }]);
	}
	for (const list of map.values()) list.sort((a, b) => a.date.localeCompare(b.date));
	return map;
});

const anomalies = $derived(detectAnomalies(liveDebits.map((r) => ({ series: `debit:${r.key}`, label: r.label, occurrences: (occurrencesByKey.get(r.key) ?? []).slice(-MAX_OCCURRENCES) }))));

/** Every fixed charge whose last amount left its usual range, the largest gaps first. */
export function getAnomalies(): Anomaly[] {
	return anomalies;
}

export function isAnomalySeen(a: Anomaly): boolean {
	return seen.keys.includes(anomalyKey(a));
}

/** The unusual amounts not acknowledged yet (the attention queue). */
export function getPendingAnomalies(): Anomaly[] {
	return anomalies.filter((a) => !isAnomalySeen(a));
}

/** « Montant inhabituel vu »: this series at this amount stops alerting. */
export function acknowledgeAnomaly(a: Anomaly): void {
	if (isAnomalySeen(a)) return;
	seen.keys = [...seen.keys, anomalyKey(a)];
	persistJson(SEEN_KEY, seen.keys);
}

/** Unusual amount of a commitment (`series` of a schedule item), null when usual. */
export function anomalyOfSeries(series: string): Anomaly | null {
	return anomalies.find((a) => a.series === series) ?? null;
}

/** The unusual occurrence itself on an operation list: same commitment, same day, same amount. */
export function anomalyOfTx(tx: Transaction): Anomaly | null {
	const a = anomalies.find((x) => x.series === `debit:${normalizeLabel(tx)}`);
	return a && a.date === tx.booking_date && Math.abs(-signedAmount(tx) - a.amount) < 0.005 ? a : null;
}
