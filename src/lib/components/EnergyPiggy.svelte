<script lang="ts">
	/**
	 * Piggy bank filled with the share of the year's cost the instalments pay: full and a coin above
	 * the slot when they pay more than the cost (refund), low when they pay less. `color` fills it.
	 * Hand-drawn SVG, theme tokens only.
	 */
	let { cover, color, width = 46 }: { cover: number; color: string; width?: number } = $props();

	const u = $props.id();
	const TOP = 6;
	const BOTTOM = 32;
	const BODY = 'M 7 19 C 7 10.5 15 6 25 6 C 33.5 6 39.5 9.5 42 14.5 L 46 14.5 C 47.4 14.5 48 15.3 48 16.7 V 21.8 C 48 23.2 47.4 24 46 24 L 42 24 C 39.2 29 33 32 25 32 C 15 32 7 28 7 19 Z';
	const level = $derived(Math.min(1, Math.max(0, Number.isFinite(cover) ? cover : 0)));
	const surplus = $derived(cover > 1.03);
</script>

<svg viewBox="0 -4 52 42" {width} height={Math.round((width * 37) / 46)} class="shrink-0 overflow-visible" role="img" aria-label="Mensualités : {Math.round(cover * 100)} % du coût de l’année">
	<defs><clipPath id="{u}body"><path d={BODY} /></clipPath></defs>
	<rect x="13" y="28" width="4.5" height="7" rx="1.6" class="leg" />
	<rect x="30" y="28" width="4.5" height="7" rx="1.6" class="leg" />
	<path d={BODY} style="fill: var(--surface-2);" />
	<rect x="0" y={BOTTOM - level * (BOTTOM - TOP)} width="52" height={level * (BOTTOM - TOP)} clip-path="url(#{u}body)" class="fill" style="fill: {color};" />
	<path d={BODY} class="ink" fill="none" stroke-width="1.4" stroke-linejoin="round" />
	<path d="M 17 8.6 L 18.6 2.8 L 23.4 6.4" class="ink" fill="none" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" />
	<path d="M 7.4 17 C 3.4 17.4 2.6 13.2 5.6 12.8" class="ink" fill="none" stroke-width="1.2" stroke-linecap="round" />
	<rect x="21" y="8.6" width="9" height="1.8" rx="0.9" class="slot" />
	<circle cx="37.6" cy="14" r="1.3" class="slot" />
	{#if surplus}
		<g class="coin">
			<circle cx="25.5" cy="0.6" r="3.6" style="fill: {color};" />
			<rect x="24.6" y="-1.4" width="1.8" height="4" rx="0.9" style="fill: var(--surface);" />
		</g>
	{/if}
</svg>

<style>
	.ink {
		stroke: var(--text-secondary);
	}
	.leg {
		fill: var(--text-secondary);
		opacity: 0.55;
	}
	.slot {
		fill: var(--text);
	}
	.fill {
		opacity: 0.85;
		transition:
			y 600ms ease,
			height 600ms ease;
	}
	.coin {
		animation: drop 700ms ease-out both;
	}
	@keyframes drop {
		from {
			opacity: 0;
			transform: translateY(-6px);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.fill,
		.coin {
			transition: none;
			animation: none;
		}
	}
</style>
