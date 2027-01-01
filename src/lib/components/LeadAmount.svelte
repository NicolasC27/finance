<script lang="ts">
	import { formatEUR, sensitiveEUR } from '$lib/format';

	/**
	 * Lead figure of a block: the euros at full size, the cents and the « € » smaller and lighter
	 * (« 11 175 » then « ,12 € »), so the eye lands on the amount that matters. Rows and tables keep
	 * plain amounts. `sensitive` masks it in privacy mode.
	 */
	let { value, sensitive = false }: { value: number; sensitive?: boolean } = $props();
	const text = $derived((sensitive ? sensitiveEUR : formatEUR)(value));
	const cut = $derived(text.indexOf(','));
</script>

<span class="tabular">{cut < 0 ? text : text.slice(0, cut)}{#if cut >= 0}<span class="lead-cents">{text.slice(cut)}</span>{/if}</span>

<style>
	.lead-cents {
		font-size: 0.62em;
		letter-spacing: normal;
		color: var(--text-2);
	}
</style>
