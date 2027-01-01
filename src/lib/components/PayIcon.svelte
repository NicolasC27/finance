<script lang="ts">
	import type { PaymentMethod } from '$lib/paymentMethod';

	/** Glyph of a payment method (#327), drawn at 12 px in the current colour. */
	let { method, size = 12 }: { method: PaymentMethod; size?: number } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
	{#if method === 'carte'}
		<rect x="2.5" y="5" width="19" height="14" rx="2.5" /><path d="M2.5 10h19M6.5 15h4" />
	{:else if method === 'prelevement'}
		<rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" />
	{:else if method === 'virement'}
		<path d="M4 8h14l-3.5-3.5M20 16H6l3.5 3.5" />
	{:else if method === 'retrait'}
		<rect x="2.5" y="6.5" width="19" height="11" rx="1.5" /><circle cx="12" cy="12" r="2.5" />
	{:else if method === 'cheque'}
		<path d="M3 17.5h7M14.5 4.5l5 5L10 19l-5.5 1 1-5.5z" />
	{:else if method === 'paypal'}
		<path d="M8 20l2-15h6a4 4 0 0 1 0 8h-4.5L10.5 20z" />
	{:else}
		<circle cx="12" cy="12" r="8.5" /><path d="M14.5 9.5a2.5 2.5 0 0 0-2.5-1.5c-1.4 0-2.5.9-2.5 2s1.1 1.6 2.5 2 2.5.9 2.5 2-1.1 2-2.5 2a2.5 2.5 0 0 1-2.5-1.5M12 6.5v11" />
	{/if}
</svg>
