<script lang="ts">
	import { merchantLogo } from '$lib/merchantLogos';
	import { uiState } from '$lib/ui.svelte';
	import BrandMark from './BrandMark.svelte';
	import Mark from './Mark.svelte';

	/**
	 * Logo of a bank (#307): its brand tile when known, else its initial. With `share` (0–1) a ring
	 * around it shows how much of the PSD2 consent is left: accent, amber at 14 days or less, dashed
	 * once expired.
	 */
	let { name, size = 28, share = null, warn = false }: { name: string; size?: number; share?: number | null; warn?: boolean } = $props();

	const logo = $derived(uiState.brandLogos ? merchantLogo(name) : null);
	const ring = $derived(size + 8);
	const r = $derived(ring / 2 - 1.5);
	const length = $derived(2 * Math.PI * r);
</script>

<span class="bank-logo" style="--ring: {ring}px;">
	{#if logo}
		<BrandMark {logo} color="var(--accent)" {size} />
	{:else}
		<Mark color="var(--accent)" {size}><span class="mark-initial" aria-hidden="true">{name.trim().charAt(0).toUpperCase()}</span></Mark>
	{/if}
	{#if share !== null}
		<svg class="bank-ring" width={ring} height={ring} viewBox="0 0 {ring} {ring}" aria-hidden="true">
			<circle cx={ring / 2} cy={ring / 2} {r} fill="none" stroke="var(--hairline)" stroke-width="1.5" />
			{#if share > 0}
				<circle cx={ring / 2} cy={ring / 2} {r} fill="none" stroke={warn ? 'var(--amber)' : 'var(--gain)'} stroke-width="1.5" stroke-linecap="round" stroke-dasharray="{length * share} {length}" transform="rotate(-90 {ring / 2} {ring / 2})" />
			{:else}
				<circle cx={ring / 2} cy={ring / 2} {r} fill="none" stroke="var(--amber)" stroke-width="1.5" stroke-dasharray="2 3" />
			{/if}
		</svg>
	{/if}
</span>

<style>
	.bank-logo {
		position: relative;
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		width: var(--ring);
		height: var(--ring);
	}
	.bank-ring {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}
</style>
