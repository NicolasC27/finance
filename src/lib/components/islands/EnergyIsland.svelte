<script lang="ts">
	import { gasInvoices, lastInvoice } from '$lib/linky.svelte';
	import { formatDateShort, sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Énergie »: the last electricity invoice (amount, kWh, price) and the last gas one; the last invoice alone when summarised. */
	let { detailed }: IslandProps = $props();

	const elec = $derived(lastInvoice() ?? null);
	const gas = $derived(gasInvoices().at(-1) ?? null);
	const kwh = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} kWh`;
</script>

{#if !elec && !gas}
	{#if detailed}<p class="meta-xs">Aucune facture importée.</p>{:else}<p class="big">—</p><p class="big-sub">pas de facture</p>{/if}
{:else if detailed}
	<div class="isl-figures">
		{#if elec}
			<div><p class="label-xs">Électricité · {formatDateShort(elec.date)}</p><p class="amount-md tabular">{sensitiveEUR(elec.total)}</p><p class="meta-xs">{kwh(elec.kwh)} du {formatDateShort(elec.from)} au {formatDateShort(elec.to)} · {elec.kwhPrice.toLocaleString('fr-FR', { maximumFractionDigits: 4 })} €/kWh</p></div>
		{/if}
		{#if gas}
			<div><p class="label-xs">Gaz · {formatDateShort(gas.date)}</p><p class="tabular font-medium">{sensitiveEUR(gas.total)}</p><p class="meta-xs">{kwh(gas.kwh)}</p></div>
		{/if}
		{#if elec?.monthly}
			<div><p class="label-xs">Mensualité</p><p class="tabular font-medium">{sensitiveEUR(elec.monthly)}</p>{#if elec.nextInvoice}<p class="meta-xs">prochaine facture {formatDateShort(elec.nextInvoice)}</p>{/if}</div>
		{/if}
	</div>
{:else}
	{@const shown = elec ?? gas!}
	<p class="big tabular">{sensitiveEUR(shown.total)}</p>
	<p class="big-sub">facture du {formatDateShort(shown.date)}</p>
{/if}
