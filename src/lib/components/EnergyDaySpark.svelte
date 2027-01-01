<script lang="ts">
	import { smoothPath } from '$lib/data';

	/**
	 * One read day of the load curve on a single line: the 48 half hours as a small area, the peak
	 * named; a click opens the full day chart.
	 */
	let { label, watts, onOpen }: { label: string; watts: number[]; onOpen: () => void } = $props();

	const H = 36;
	let width = $state(0);
	const peakAt = $derived(watts.reduce((best, w, i) => (w > watts[best]! ? i : best), 0));
	const kwh = $derived(watts.reduce((s, w) => s + w, 0) / 2000);
	const slot = (i: number) => `${Math.floor(i / 2)} h ${i % 2 ? '30' : '00'}`;
	const area = $derived.by(() => {
		if (width < 60 || !watts.length) return null;
		const max = Math.max(...watts, 1);
		const pts = watts.map((w, i) => [(i / (watts.length - 1)) * width, H - 2 - (w / max) * (H - 6)] as [number, number]);
		const line = smoothPath(pts);
		return { line, fill: `${line} L${width},${H} L0,${H} Z`, peak: pts[peakAt]! };
	});
</script>

<button type="button" class="card spark mt-3 flex w-full items-center gap-4 px-4 py-2.5 text-left text-[12px]" title="Ouvrir la journée heure par heure" onclick={onOpen}>
	<span class="shrink-0">
		<span class="block text-secondary">{label}, heure par heure</span>
		<span class="meta-xs tabular">{kwh.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kWh · pic {(watts[peakAt]! / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kW à {slot(peakAt)}</span>
	</span>
	<span class="min-w-0 flex-1" bind:clientWidth={width}>
		{#if area}
			<svg {width} height={H} class="block" aria-hidden="true">
				<path d={area.fill} style="fill: color-mix(in srgb, var(--accent) 16%, transparent);" />
				<path d={area.line} fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linejoin="round" />
				<circle cx={area.peak[0]} cy={area.peak[1]} r="2.5" fill="var(--accent)" />
			</svg>
		{/if}
	</span>
</button>

<style>
	.spark {
		transition: border-color var(--motion-fast, 120ms) ease;
	}
	.spark:hover {
		border-color: color-mix(in srgb, var(--accent) 40%, var(--hairline));
	}
</style>
