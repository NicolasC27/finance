<script lang="ts">
	import { getCategory } from '$lib/categories';
	import { gaugeTitle } from '$lib/envelopes';
	import { envelopeUse } from '$lib/envelopes.svelte';
	import { merchantLogo } from '$lib/merchantLogos';
	import { merchantInitial } from '$lib/merchant';
	import Mark from './Mark.svelte';
	import type { CategoryId } from '$lib/types';
	import { uiState } from '$lib/ui.svelte';
	import BrandMark from './BrandMark.svelte';

	/**
	 * Mark of an operation, one language for the whole column: the logo of its brand when the label
	 * names a known one and « Logos des marques » is on, otherwise the initial of the merchant on
	 * the tint of its category (the category itself is written in the row). `month` ('YYYY-MM' of
	 * the operation) adds the envelope gauge of its category when it is the current month.
	 */
	let {
		label,
		id,
		size = 24,
		title = false,
		month
	}: { label: string; id: CategoryId; size?: number; /** Category name as a tooltip, when the row does not write it. */ title?: boolean; month?: string } = $props();

	const logo = $derived(uiState.brandLogos ? merchantLogo(label) : null);
	const gauge = $derived(envelopeUse(id, month));
</script>

{#if logo}
	<BrandMark {logo} color={getCategory(id).color} {size} {gauge} title={gauge ? `${logo.name} · ${gaugeTitle(getCategory(id).label, gauge)}` : title ? logo.name : undefined} />
{:else}
	{@const category = getCategory(id)}
	<Mark color={category.color} {size} {gauge} title={gauge ? `${label} · ${gaugeTitle(category.label, gauge)}` : title ? `${label} · ${category.label}` : undefined}>
		<span class="mark-initial" aria-hidden="true">{merchantInitial(label)}</span>
	</Mark>
{/if}
