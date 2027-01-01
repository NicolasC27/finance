<script lang="ts" module>
	import type { CategoryId } from '$lib/types';
	import { getCategory } from '$lib/categories';

	export type HeadingKind = 'impot' | 'mois' | 'notes' | 'culture' | 'repas' | 'wawashi' | 'avantages' | 'cartes' | 'epargne';

	/** Colour of each Portage block: the budget category its money ends up in (the month table: the theme accent). */
	export const HEADING_CATEGORY: Record<Exclude<HeadingKind, 'mois'>, CategoryId> = {
		impot: 'impots',
		notes: 'transport',
		culture: 'loisirs',
		cartes: 'loisirs',
		repas: 'alimentation',
		wawashi: 'logement',
		avantages: 'abonnements',
		epargne: 'epargne'
	};

	/** CSS colour of a block's title mark and card glow. */
	export function headingColor(kind: HeadingKind): string {
		return kind === 'mois' ? 'var(--accent)' : getCategory(HEADING_CATEGORY[kind]).color;
	}
</script>

<script lang="ts">
	import Mark from './Mark.svelte';

	/**
	 * Icon of a Portage block title (#270), on a tint of the colour of the money it is about: the
	 * meal block in the food colour, culture vouchers in the leisure one… It stands in for the
	 * accent dot of `.label-xs` (the heading gets `.label-marked`). With `fill` the tint is a gauge
	 * of what is left (meal days on the Swile card).
	 */
	let { kind, size = 20, fill }: { kind: HeadingKind; size?: number; /** 0..1: the tint fills up to that height (what is left, as a gauge). */ fill?: number } = $props();

	const color = $derived(headingColor(kind));
	const gauge = $derived(fill === undefined ? null : { fill: Math.max(0, Math.min(1, fill)), pct: Math.round(fill * 100), over: false, refunded: 0 });
</script>

<Mark {color} {size} {gauge}>
	<svg width={Math.round(size * 0.66)} height={Math.round(size * 0.66)} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		{#if kind === 'impot'}
			<path d="M3 10 12 4l9 6" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8" /><path d="M3 20h18" />
		{:else if kind === 'mois'}
			<rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M8 14h2M12 14h2M16 14h0.5M8 17h2M12 17h2" />
		{:else if kind === 'notes'}
			<path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z" /><path d="M9 8h6M9 12h6M9 16h3" />
		{:else if kind === 'culture'}
			<path d="M4 5.5C6.5 4.5 9.5 4.5 12 6v13c-2.5-1.5-5.5-1.5-8-.5z" /><path d="M20 5.5c-2.5-1-5.5-1-8 .5v13c2.5-1.5 5.5-1.5 8-.5z" />
		{:else if kind === 'repas'}
			<path d="M7 3v8M4.5 3v5a2.5 2.5 0 0 0 5 0V3M7 11v10" /><path d="M17 21V3c-2 1.5-3 4-3 7v3h3" />
		{:else if kind === 'cartes'}
			<rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18" /><path d="M7 14.5h4" />
		{:else if kind === 'epargne'}
			<ellipse cx="12" cy="7" rx="7" ry="3" /><path d="M5 7v5c0 1.7 3.1 3 7 3s7-1.3 7-3V7" /><path d="M5 12v5c0 1.7 3.1 3 7 3s7-1.3 7-3v-5" />
		{:else if kind === 'wawashi'}
			<path d="M12 20s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.5C19 15.6 12 20 12 20z" />
		{:else}
			<rect x="3.5" y="8" width="17" height="4" rx="1" /><path d="M5 12v8h14v-8M12 8v12" /><path d="M12 8c-1.5-3-5-3.5-5-1.2C7 8 9 8 12 8zM12 8c1.5-3 5-3.5 5-1.2C17 8 15 8 12 8z" />
		{/if}
	</svg>
</Mark>
