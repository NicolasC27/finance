<script lang="ts">
	import { indoorMean, maisonState } from '$lib/maison.svelte';
	import { todayIso } from '$lib/forecast';
	import { plural } from '$lib/islands.svelte';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Maison »: today's indoor mean temperature, the sensors and the plugs switched on; the temperature alone when summarised. */
	let { detailed }: IslandProps = $props();

	const today = todayIso();
	const mean = $derived(indoorMean(today));
	const sensors = $derived(maisonState.settings.sensors.filter((s) => !s.outdoor));
	const plugs = $derived(maisonState.settings.plugs);
	const plugsOn = $derived(plugs.filter((p) => maisonState.plugs[p.uuid]?.on === true).length);
	const temp = (t: number) => `${t.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °`;
</script>

{#if detailed}
	<div class="isl-figures">
		<div><p class="label-xs">Intérieur aujourd’hui</p><p class="amount-md tabular">{mean === null ? '—' : temp(mean)}</p><p class="meta-xs">moyenne de {plural(sensors.length, 'capteur')}</p></div>
		<div><p class="label-xs">Prises</p><p class="tabular font-medium">{plugsOn} / {plugs.length}</p><p class="meta-xs">allumées</p></div>
	</div>
	{#if sensors.length > 0}
		<ul class="isl-plain mt-2">
			{#each sensors.slice(0, 4) as s (s.id)}<li class="truncate">{s.name}{s.battery !== null && s.battery < 20 ? ' · pile faible' : ''}</li>{/each}
		</ul>
	{/if}
{:else}
	<p class="big tabular">{mean === null ? '—' : temp(mean)}</p>
	<p class="big-sub">{mean === null ? 'pas de relevé' : 'à l’intérieur'}</p>
{/if}
