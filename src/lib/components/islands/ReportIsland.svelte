<script lang="ts">
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { buildEditorialSummary, monthName } from '$lib/report';
	import { getUnreadReport } from '$lib/sidebar.svelte';
	import { catOf } from '$lib/islands.svelte';
	import { formatMonth, sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Rapport du mois »: the issue of the shown month (spent, saved) and whether a new one waits; the issue alone when summarised. */
	let { month, detailed }: IslandProps = $props();

	const summary = $derived(buildEditorialSummary(getBudgetTransactions(), month, catOf));
	const unread = $derived(getUnreadReport());
</script>

{#if detailed}
	<div class="isl-split">
		<div>
			<p class="serif isl-serif">Numéro {month ? `d’${monthName(month)}` : 'du mois'}</p>
			{#if unread}<span class="chip chip-accent mt-1">Nouveau numéro{unread !== month ? ` · ${monthName(unread)}` : ''}</span>{/if}
		</div>
		{#if summary && !summary.sober}
			<div class="isl-figures">
				<div><p class="label-xs">Dépensé</p><p class="tabular font-medium">{sensitiveEUR(summary.expenses)}</p></div>
				{#if summary.savings !== null}<div><p class="label-xs">Épargné</p><p class="tabular font-medium" style="color: var(--accent);">{sensitiveEUR(summary.savings)}</p></div>{/if}
			</div>
		{/if}
	</div>
{:else}
	<p class="big">{month ? formatMonth(month) : 'Rapport'}</p>
	<p class="big-sub" style={unread ? 'color: var(--accent);' : ''}>{unread ? 'nouveau numéro' : summary && !summary.sober ? `${sensitiveEUR(summary.expenses)} dépensés` : 'rapport du mois'}</p>
{/if}
