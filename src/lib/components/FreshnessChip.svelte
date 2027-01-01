<script lang="ts">
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { dataFreshness, dayMonth, freshnessTitle } from '$lib/freshness';
	import { lastBankDate } from '$lib/freshness';
	import { todayIso } from '$lib/rangeCalendar';
	import { uiState } from '$lib/ui.svelte';
	import { attentionNoteOf, attentionToneOf } from '$lib/attention.svelte';
	import { lastRunText } from '$lib/autoRefresh';
	import { autoRefreshState } from '$lib/autoRefresh.svelte';
	import { isPrivate } from '$lib/format';

	/**
	 * « relevé au JJ/MM », the same chip in the header of every page that shows bank data: plain
	 * information while the last operation is recent, amber only when the data is old AND importing
	 * is the first thing to do (attention queue), neutral while something else comes first. Hidden
	 * when the last operation is from today. A click opens the import panel. Its tooltip also says
	 * when the last automatic update ran and what it brought (#473).
	 */
	const freshness = $derived(dataFreshness(lastBankDate(getBudgetTransactions()), todayIso()));
	const tone = $derived(freshness?.stale ? (attentionToneOf('freshness') ?? 'neutral') : 'plain');
	const note = $derived(freshness?.stale ? attentionNoteOf('freshness') : null);
	const refreshed = $derived(autoRefreshState.last ? `Mise à jour automatique ${lastRunText(autoRefreshState.last, Date.now(), isPrivate())}` : null);
	const title = $derived(freshness ? `${freshnessTitle(freshness)}${note ? `\n${note}` : ''}${refreshed ? `\n${refreshed}` : ''}` : '');
</script>

{#if freshness && freshness.ageDays >= 1}
	<button type="button" class="chip cursor-pointer {tone === 'amber' ? 'chip-amber' : tone === 'neutral' ? 'chip-muted' : 'chip-outline'}" {title} onclick={() => (uiState.importPanelOpen = true)}>
		<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
		relevé au {dayMonth(freshness.lastIso)}
	</button>
{/if}
