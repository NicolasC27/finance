<script lang="ts">
	import { merchantLogo } from '$lib/merchantLogos';
	import { merchantInitial } from '$lib/merchant';
	import { groupColor, groupLabel, type ScheduleGroup } from '$lib/schedule';
	import { uiState } from '$lib/ui.svelte';
	import AccountIcon from './AccountIcon.svelte';
	import BrandMark from './BrandMark.svelte';
	import CategoryIcon from './CategoryIcon.svelte';
	import Mark from './Mark.svelte';

	/**
	 * Mark of a deadline: the logo of its brand when `label` (given for detected direct debits only:
	 * loan, goal and vehicle names are the user's words) names a known one and « Logos des marques »
	 * is on, the initial of the merchant when a label is given without a known logo (one language with
	 * the operation lists), otherwise the mark of its group: category icon, account-type icons for
	 * loans and employee savings, a flag of the same hand for goals.
	 */
	let { group, size = 24, label = '' }: { group: ScheduleGroup; size?: number; label?: string } = $props();

	const iconSize = $derived(Math.round(size * 0.62));
	const logo = $derived(label && uiState.brandLogos ? merchantLogo(label) : null);
</script>

{#if logo}
	<BrandMark {logo} color={groupColor(group)} {size} title={logo.name} />
{:else if label}
	<Mark color={groupColor(group)} {size} title="{label} · {groupLabel(group)}">
		<span class="mark-initial" aria-hidden="true">{merchantInitial(label)}</span>
	</Mark>
{:else}
	<Mark color={groupColor(group)} {size} title={groupLabel(group)}>
		{#if group === 'loan'}
			<AccountIcon kind="pret" size={iconSize} />
		{:else if group === 'savings'}
			<AccountIcon kind="livret" size={iconSize} />
		{:else if group === 'goal'}
			<svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
				<!-- Flag -->
				<path d="M6 20.5v-16" />
				<path d="M6 5h12l-2.6 3.75L18 12.5H6" />
			</svg>
		{:else}
			<CategoryIcon id={group} size={iconSize} />
		{/if}
	</Mark>
{/if}
