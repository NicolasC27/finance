<script lang="ts">
	import { getAllocation, getNetWorth, getNetWorthSparkline, getNetWorthVar30 } from '$lib/wealth.svelte';
	import { sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';
	import Sparkline from '../Sparkline.svelte';

	/** « Patrimoine »: net worth with its 30-day sparkline and the allocation; the net worth alone when summarised. */
	let { detailed }: IslandProps = $props();

	const netWorth = $derived(getNetWorth());
	const spark = $derived(getNetWorthSparkline());
	const var30 = $derived(getNetWorthVar30());
	const allocation = $derived(getAllocation().filter((s) => s.value > 0));
	const allocationTotal = $derived(allocation.reduce((sum, s) => sum + s.value, 0));
</script>

{#if detailed}
	<div class="wealth">
		<div>
			<p class="label-xs">Patrimoine net</p>
			<p class="amount-md tabular">{sensitiveEUR(netWorth)}</p>
			{#if var30 !== undefined}<p class="meta-xs tabular" style="color: {var30 >= 0 ? 'var(--accent)' : 'var(--debit)'};">{var30 >= 0 ? '+' : ''}{sensitiveEUR(var30)} sur 30 jours</p>{/if}
			{#if spark.length > 1}<Sparkline values={spark} width={160} height={40} class="mt-2" />{/if}
		</div>
		{#if allocation.length > 0}
			<div>
				<p class="label-xs">Répartition</p>
				<div class="alloc-bar">
					{#each allocation as slice (slice.id)}
						<span style="width: {(slice.value / allocationTotal) * 100}%; background: {slice.color};" title="{slice.label} · {sensitiveEUR(slice.value)}"></span>
					{/each}
				</div>
				<ul class="alloc-list">
					{#each allocation as slice (slice.id)}
						<li><span class="env-dot" style="background: {slice.color};"></span><span class="truncate">{slice.label}</span><span class="tabular ml-auto">{Math.round((slice.value / allocationTotal) * 100)} %</span></li>
					{/each}
				</ul>
			</div>
		{/if}
	</div>
{:else}
	<p class="big tabular">{sensitiveEUR(netWorth)}</p>
	<p class="big-sub">patrimoine net</p>
{/if}
