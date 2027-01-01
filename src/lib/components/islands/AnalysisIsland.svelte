<script lang="ts">
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { getTransactions } from '$lib/store.svelte';
	import { monthlyAnalytics } from '$lib/analytics';
	import { catOf, subOf } from '$lib/islands.svelte';
	import { formatMonth } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';
	import MonthBars from '../MonthBars.svelte';

	/** « Analyse »: net savings of the last six months as bars; the last known savings rate when summarised. */
	let { detailed }: IslandProps = $props();

	const analytics = $derived(monthlyAnalytics(getBudgetTransactions(), getTransactions(), catOf, subOf, 6));
	const lastRate = $derived.by(() => {
		for (let i = analytics.savingsRate.length - 2; i >= 0; i--) {
			const r = analytics.savingsRate[i];
			if (r !== null && r !== undefined) return { month: analytics.months[i]!, rate: r };
		}
		return null;
	});
</script>

{#if detailed}
	{#if analytics.months.length > 1}
		<p class="meta-xs mb-1">Épargne nette des six derniers mois</p>
		<MonthBars months={analytics.months} values={analytics.savings} income={analytics.income} expenses={analytics.expenses} height={230} />
	{:else}
		<p class="meta-xs">Pas assez de mois pour une analyse.</p>
	{/if}
{:else}
	<p class="big tabular">{lastRate ? `${Math.round(lastRate.rate)} %` : '—'}</p>
	<p class="big-sub">{lastRate ? `épargné en ${formatMonth(lastRate.month)}` : 'taux d’épargne'}</p>
{/if}
