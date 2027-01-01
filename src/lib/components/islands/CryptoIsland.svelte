<script lang="ts">
	import { getAssets, getCryptoTotal, getKrakenPerformance } from '$lib/wealth.svelte';
	import { sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Crypto »: the portfolio value, its gain against the money put in and the biggest positions; the value alone when summarised. */
	let { detailed }: IslandProps = $props();

	const total = $derived(getCryptoTotal());
	const perf = $derived(getKrakenPerformance());
	const positions = $derived([...getAssets()].filter((a) => (a.eur ?? 0) > 0).sort((a, b) => (b.eur ?? 0) - (a.eur ?? 0)).slice(0, 4));
</script>

{#if detailed}
	<div class="isl-split">
		<div class="isl-figures">
			<div><p class="label-xs">Valeur</p><p class="amount-md tabular">{sensitiveEUR(total)}</p></div>
			{#if perf}
				<div><p class="label-xs">Gain</p><p class="tabular font-medium" style="color: {perf.gain >= 0 ? 'var(--accent)' : 'var(--debit)'};">{perf.gain >= 0 ? '+' : ''}{sensitiveEUR(perf.gain)}</p><p class="meta-xs">sur {sensitiveEUR(perf.invested)} investis</p></div>
			{/if}
		</div>
		{#if positions.length > 0}
			<ul class="isl-rows">
				{#each positions as a (a.symbol)}
					<li>
						<span class="font-medium">{a.symbol}</span>
						<span class="meta-xs truncate">{a.qty.toLocaleString('fr-FR', { maximumFractionDigits: 4 })}</span>
						<span class="tabular shrink-0 ml-auto">{sensitiveEUR(a.eur ?? 0)}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="meta-xs">Aucune position.</p>
		{/if}
	</div>
{:else}
	<p class="big tabular">{sensitiveEUR(total)}</p>
	<p class="big-sub" style={perf ? `color: ${perf.gain >= 0 ? 'var(--accent)' : 'var(--debit)'};` : ''}>{perf ? `${perf.gain >= 0 ? '+' : ''}${sensitiveEUR(perf.gain)} de gain` : 'en crypto'}</p>
{/if}
