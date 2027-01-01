<script lang="ts">
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { buildSankeyFlows } from '$lib/sankey';
	import { catOf, subOf, monthFigures, plural } from '$lib/islands.svelte';
	import { getSchedule } from '$lib/schedule.svelte';
	import { isInflow, scheduleTotal } from '$lib/schedule';
	import { flowPaths, flowsFor, placeLabels, type PlacedFlow } from '$lib/mapFlows';
	import { worldBounds, type Island } from '$lib/mapCanvas';
	import { sensitiveEUR, sensitiveEURCompact } from '$lib/format';

	/**
	 * Money flows of the month on the « Carte » plane (#233): the Rapport's Sankey drawn as ribbons
	 * between the islands. Two layers in world coordinates, moved by the plane's own transform: the
	 * ribbons under the islands (visible in the gaps and channels, hover for the detail), the amounts
	 * above them. Accent for what comes in and what is saved, neutral for spending, amber for the one
	 * envelope past its budget, dashed for what is still to come.
	 */
	let { month, islands, scale }: { month: string; islands: readonly Island[]; scale: number } = $props();

	const PAD = 60;
	/** Below this scale the amounts would not be legible: the ribbons stay, the labels go. */
	const LABEL_MIN_SCALE = 0.55;
	const FONT = 11;

	const flows = $derived(buildSankeyFlows(getBudgetTransactions(), month, catOf, subOf, { maxSources: 4, maxCategories: 7 }));
	const over = $derived(new Set(monthFigures(month).envelopes.filter((e) => e.over).map((e) => e.id)));
	const within30 = $derived(getSchedule(30).filter((i) => i.amount !== undefined && !isInflow(i)));
	const links = $derived(flowsFor(flows, { over, schedule: { total: scheduleTotal(within30), count: within30.length }, enabled: new Set(islands.map((i) => i.id)) }));
	const placed = $derived(flowPaths(links, islands));
	const box = $derived.by(() => {
		const b = worldBounds(islands);
		return { x: b.minX - PAD, y: b.minY - PAD, w: b.maxX - b.minX + PAD * 2, h: b.maxY - b.minY + PAD * 2 };
	});
	/** World size of the label font: a constant 11 px on screen down to the threshold. */
	const fontSize = $derived(FONT / Math.max(scale, LABEL_MIN_SCALE));
	const labels = $derived(scale >= LABEL_MIN_SCALE ? placeLabels(placed.filter((f) => !f.spine), { x: fontSize * 4.4, y: fontSize + 3 }) : []);

	/** Tooltip of a ribbon: the amount on the first line, then what it is made of. */
	function tip(f: PlacedFlow): string {
		const l = f.link;
		const head = `${l.label} — ${sensitiveEUR(l.amount)}${l.over ? ' · enveloppe dépassée' : ''}`;
		const lines = l.details.slice(0, 3).map((d) => `${d.label} ${sensitiveEUR(d.value)}`);
		if (lines.length === 0) {
			if (l.kind === 'savings') lines.push('revenus moins dépenses du mois');
			else if (l.kind === 'draw') lines.push('dépenses au-delà des revenus du mois');
			else if (l.kind === 'schedule') lines.push(`${plural(l.count, 'échéance')} attendues, prélèvements et crédits`);
			else if (l.count > 0) lines.push(plural(l.count, 'opération'));
		}
		return [head, ...lines].join('\n');
	}
</script>

<svg class="flows" style="left: {box.x}px; top: {box.y}px; width: {box.w}px; height: {box.h}px;" viewBox="{box.x} {box.y} {box.w} {box.h}" aria-hidden="true">
	{#each placed as f (f.link.id)}
		<path d={f.d} class="flow" class:projected={f.link.projected} class:over={f.link.over} style="--c: {f.link.color}; --hover: {f.link.hover ?? f.link.color};" stroke-width={f.width}>
			<title>{tip(f)}</title>
		</path>
	{/each}
</svg>
<svg class="flow-labels" style="left: {box.x}px; top: {box.y}px; width: {box.w}px; height: {box.h}px;" viewBox="{box.x} {box.y} {box.w} {box.h}" aria-hidden="true">
	{#each labels as l (l.flow.link.id)}
		<text x={l.x} y={l.y} font-size={fontSize} class:over={l.flow.link.over} class:accent={l.flow.link.color === 'var(--accent)'}>{sensitiveEURCompact(l.flow.link.amount)}</text>
	{/each}
</svg>

<style>
	.flows,
	.flow-labels {
		position: absolute;
		overflow: visible;
		pointer-events: none;
	}

	/* The amounts sit above the islands: readable even where a ribbon dives under one */
	.flow-labels {
		z-index: 2;
	}

	.flow {
		fill: none;
		stroke: var(--c);
		stroke-linecap: butt;
		stroke-linejoin: round;
		opacity: 0.5;
		pointer-events: visibleStroke;
		transition: opacity 120ms ease, stroke 120ms ease;
	}

	.flow:hover {
		opacity: 1;
		stroke: var(--hover);
	}

	.flow.projected {
		stroke-dasharray: 6 5;
		opacity: 0.4;
	}

	.flow.over {
		opacity: 0.85;
	}

	text {
		font-family: 'Inter Variable', system-ui, sans-serif;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		fill: var(--text-2);
		stroke: var(--bg);
		stroke-width: 0.35em;
		stroke-linejoin: round;
		paint-order: stroke fill;
		text-anchor: middle;
		dominant-baseline: central;
	}

	text.accent {
		fill: var(--accent);
	}

	text.over {
		fill: var(--amber);
	}
</style>
