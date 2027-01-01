<script lang="ts">
	import { getBaseline, scenariosState } from '$lib/whatIf.svelte';
	import { plural } from '$lib/islands.svelte';
	import { sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Simulateur »: the saved scenarios and the baseline they start from; the scenario count when summarised. */
	let { detailed }: IslandProps = $props();

	const scenarios = $derived(scenariosState.list);
	const baseline = $derived(getBaseline());
	const margin = $derived(baseline.income - baseline.expenses);
</script>

{#if detailed}
	<div class="isl-split">
		<div class="isl-figures">
			<div><p class="label-xs">Marge mensuelle</p><p class="tabular font-medium" style={margin < 0 ? 'color: var(--amber);' : ''}>{sensitiveEUR(margin)}</p></div>
		</div>
		<div class="min-w-0">
			<p class="label-xs">{plural(scenarios.length, 'scénario')}</p>
			{#if scenarios.length === 0}
				<p class="meta-xs">Aucun scénario enregistré.</p>
			{:else}
				<ul class="isl-plain">
					{#each scenarios.slice(0, 3) as s (s.id)}<li class="truncate">{s.name}</li>{/each}
				</ul>
			{/if}
		</div>
	</div>
{:else}
	<p class="big">{scenarios.length}</p>
	<p class="big-sub">{scenarios.length > 1 ? 'scénarios' : 'scénario'}</p>
{/if}
