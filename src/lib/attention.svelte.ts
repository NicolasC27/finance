import { attentionNote, attentionTone, rankAttention, type AttentionItem, type AttentionKind } from './attention';
import { getPendingAnomalies } from './anomaly.svelte';
import { getOverdraftDate } from './balanceForecast.svelte';
import { dataFreshness, lastBankDate } from './freshness';
import { isModuleActive } from './modules.svelte';
import { getTaxAlerts } from './portage.svelte';
import { todayIso } from './rangeCalendar';
import { getRefundStatuses } from './refunds.svelte';
import { getOverdue } from './schedule.svelte';
import { getDueSoon, getOverEnvelopes, getUnreadReport } from './sidebar.svelte';
import { getSortQueue } from './sortQueue.svelte';
import { getBudgetTransactions } from './transfers.svelte';
import { walletNeedsCheck } from './wallet.svelte';

/** The attention queue fed by the live stores (attention.ts): sidebar badges, page chips, « À faire ». */
const items = $derived(
	rankAttention({
		overdue: getOverdue().length,
		forecast: getOverdraftDate(),
		portage: isModuleActive('portage') && getTaxAlerts().some((a) => a.niveau === 'alerte'),
		anomaly: getPendingAnomalies().length,
		envelopes: getOverEnvelopes().length,
		refunds: getRefundStatuses().filter((s) => s.state === 'overdue').length,
		sort: getSortQueue().length,
		dueSoon: getDueSoon().length,
		stale: !!dataFreshness(lastBankDate(getBudgetTransactions()), todayIso())?.stale,
		cash: walletNeedsCheck(),
		report: isModuleActive('rapport') && !!getUnreadReport()
	})
);

export function getAttention(): AttentionItem[] {
	return items;
}

/** Tone of a pending kind right now (amber = the one thing to do), null when nothing of that kind waits. */
export function attentionToneOf(kind: AttentionKind) {
	return attentionTone(items, kind);
}

/** Tooltip line on a pending kind: why it is first, or its rank in the queue. */
export function attentionNoteOf(kind: AttentionKind): string | null {
	return attentionNote(items, kind);
}
