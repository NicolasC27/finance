<script lang="ts">
	import { getIncomeTaxNow } from '$lib/incomeTax.svelte';
	import { sensitiveEUR } from '$lib/format';
	import type { IslandProps } from '$lib/mapCanvas';

	/** « Impôt »: the year's estimated tax and the balance left after the withholding; the balance alone when summarised. */
	let { detailed }: IslandProps = $props();

	const v = $derived(getIncomeTaxNow());
	const balance = $derived(v.reg.balance);
	const toPay = $derived(balance > 0);
</script>

{#if detailed}
	<div class="isl-figures">
		<div><p class="label-xs">Impôt {v.year}{v.past ? '' : ' estimé'}</p><p class="amount-md tabular">{sensitiveEUR(v.result.netTax)}</p></div>
		<div><p class="label-xs">{toPay ? `À payer en ${v.year + 1}` : 'Remboursé'}</p><p class="tabular font-medium" style={toPay ? 'color: var(--amber);' : 'color: var(--accent);'}>{sensitiveEUR(Math.abs(balance))}</p><p class="meta-xs">{sensitiveEUR(v.reg.withheldSoFar)} déjà prélevés</p></div>
	</div>
{:else}
	<p class="big tabular" style={toPay ? 'color: var(--amber);' : ''}>{sensitiveEUR(Math.abs(balance))}</p>
	<p class="big-sub">{toPay ? `à payer en ${v.year + 1}` : 'à récupérer'}</p>
{/if}
