<script lang="ts">
	import { assetsState } from '$lib/assets.svelte';
	import { vehicleSheet } from '$lib/car.svelte';
	import { todayIso } from '$lib/forecast';
	import { formatDateShort, sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Voiture »: the newest vehicle's real monthly cost, retained value and next deadline; the cost alone when summarised. */
	let { detailed }: IslandProps = $props();

	const today = todayIso();
	const vehicle = $derived([...assetsState.biens.filter((b) => b.type === 'vehicule')].sort((a, b) => b.purchaseDate.localeCompare(a.purchaseDate))[0] ?? null);
	const sheet = $derived(vehicle ? vehicleSheet(vehicle, today) : null);
	const nextStep = $derived(sheet?.etapes[0] ?? null);
</script>

{#if !vehicle || !sheet}
	{#if detailed}<p class="meta-xs">Aucun véhicule dans le patrimoine.</p>{:else}<p class="big">—</p><p class="big-sub">pas de véhicule</p>{/if}
{:else if detailed}
	<p class="serif isl-serif truncate">{vehicle.name}</p>
	<div class="isl-figures mt-2">
		<div><p class="label-xs">Coût réel par mois</p><p class="amount-md tabular">{sensitiveEUR(sheet.cout.total)}</p></div>
		<div><p class="label-xs">Valeur retenue</p><p class="tabular font-medium">{sensitiveEUR(sheet.retenue.valeur)}</p>{#if sheet.retenue.theorique}<p class="meta-xs">théorique</p>{/if}</div>
		{#if sheet.kmAujourdhui !== null}<div><p class="label-xs">Compteur estimé</p><p class="tabular font-medium">{Math.round(sheet.kmAujourdhui).toLocaleString('fr-FR')} km</p></div>{/if}
	</div>
	{#if nextStep}
		<p class="meta-xs mt-3 truncate">Prochaine étape : {nextStep.label}{nextStep.date ? ` · ${formatDateShort(nextStep.date)}` : ''}</p>
	{/if}
{:else}
	<p class="big tabular">{sensitiveEUR(sheet.cout.total)}</p>
	<p class="big-sub">par mois · {vehicle.name}</p>
{/if}
