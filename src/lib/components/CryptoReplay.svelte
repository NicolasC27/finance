<script lang="ts">
	import { formatDate, formatEUR, formatEURCompact } from '$lib/sensitiveFormat';
	import type { BalancePoint } from '$lib/data';
	import type { PortfolioMove, TwinResult } from '$lib/cryptoInsights';
	import { axisTicks, dayNumber, nearestIndex } from '$lib/wealthTimeline';
	import { toCss } from '$lib/zoom';
	import { assetInk } from '$lib/assetColors';
	import { getCategory } from '$lib/categories';

	/**
	 * Portfolio curve to slide over (#400), with a twin of the same deposits drawn next to it (#399).
	 * The day under the cursor goes up to the page, which shows the positions of that day. A twin
	 * and a buy or a sale take the colour of their asset (assetColors.ts), the Livret A the colour
	 * of the savings category, euros kept as they are the secondary ink.
	 */
	export type TwinId = 'btc' | 'livret' | 'cash';

	let { points, allDays, twins, realGain, moves, height, onday }: { points: BalancePoint[]; allDays: readonly string[]; twins: Record<TwinId, TwinResult> | null; realGain: number | null; moves: PortfolioMove[]; height: number; onday: (iso: string | null) => void } = $props();

	const PAD = { top: 18, right: 8, bottom: 20, left: 50 };
	const CHOICES = $derived<{ id: TwinId; label: string; color: string }[]>([
		{ id: 'btc', label: 'Tout en BTC', color: assetInk('BTC') },
		{ id: 'livret', label: 'Livret A', color: getCategory('epargne').color },
		{ id: 'cash', label: 'Gardé en euros', color: 'var(--text-2)' }
	]);

	let width = $state(0);
	let cursor = $state<number | null>(null);
	let twinId = $state<TwinId | null>(null);

	const dayIndex = $derived(new Map(allDays.map((d, k) => [d, k])));
	const twinValues = $derived.by(() => {
		if (!twinId || !twins) return null;
		const values = twins[twinId].values;
		return points.map((p) => values[dayIndex.get(p.iso) ?? -1] ?? null);
	});
	const twinColor = $derived(CHOICES.find((c) => c.id === twinId)?.color ?? 'var(--text)');

	const geo = $derived.by(() => {
		if (width < 160 || points.length < 2) return null;
		const all = [...points.map((p) => p.balance), ...(twinValues?.filter((v): v is number => v !== null) ?? [])];
		const min = Math.min(0, ...all);
		const max = Math.max(...all, 1) * 1.05;
		const x0 = dayNumber(points[0]!.iso);
		const span = dayNumber(points[points.length - 1]!.iso) - x0 || 1;
		const innerW = width - PAD.left - PAD.right;
		const innerH = height - PAD.top - PAD.bottom;
		const x = (iso: string) => PAD.left + ((dayNumber(iso) - x0) / span) * innerW;
		const y = (v: number) => PAD.top + (1 - (v - min) / (max - min || 1)) * innerH;
		const line = points.map((p, k) => `${k ? 'L' : 'M'}${x(p.iso).toFixed(1)},${y(p.balance).toFixed(1)}`).join('');
		const area = `${line}L${x(points[points.length - 1]!.iso).toFixed(1)},${y(Math.max(min, 0)).toFixed(1)}L${x(points[0]!.iso).toFixed(1)},${y(Math.max(min, 0)).toFixed(1)}Z`;
		const twin = twinValues
			? points
					.flatMap((p, k) => (twinValues[k] === null ? [] : [`${x(p.iso).toFixed(1)},${y(twinValues[k]!).toFixed(1)}`]))
					.map((pt, k) => `${k ? 'L' : 'M'}${pt}`)
					.join('')
			: '';
		const count = Math.max(2, Math.min(6, Math.floor(innerW / 90)));
		const xTicks = Array.from({ length: count }, (_, k) => points[Math.round((k / (count - 1)) * (points.length - 1))]!);
		return { x, y, line, area, twin, yTicks: axisTicks(min, max), xTicks, xs: points.map((p) => x(p.iso)) };
	});

	const picked = $derived(cursor === null ? null : (points[Math.min(cursor, points.length - 1)] ?? null));
	const pickedTwin = $derived(cursor === null || !twinValues ? null : (twinValues[Math.min(cursor, points.length - 1)] ?? null));
	const visibleMoves = $derived(moves.filter((m) => points.some((p) => p.iso === m.iso)));
	const pickedMoves = $derived(picked ? moves.filter((m) => m.iso === picked.iso) : []);

	function pointAt(clientX: number, svg: SVGSVGElement) {
		if (!geo) return;
		cursor = nearestIndex(geo.xs, toCss(clientX - svg.getBoundingClientRect().left));
		onday(points[cursor]?.iso ?? null);
	}

	function clear() {
		cursor = null;
		onday(null);
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'Escape') return clear();
		const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
		if (step === 0) return;
		e.preventDefault();
		cursor = Math.max(0, Math.min(points.length - 1, (cursor ?? points.length - 1) + step));
		onday(points[cursor]?.iso ?? null);
	}

	const signed = (v: number) => `${v >= 0 ? '+' : '−'}${formatEUR(Math.abs(v))}`;
	const axisDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' });
</script>

<div class="replay" bind:clientWidth={width}>
	<p class="readout meta-xs tabular" data-crypto-readout>
		{#if picked}
			<strong>{formatDate(picked.iso)} : {formatEUR(picked.balance)}</strong>
			{#if pickedTwin !== null}<span class="move">Jumeau {formatEUR(pickedTwin)}</span>{/if}
			{#each pickedMoves as move (move.label)}<span class="move">{move.label} {formatEUR(move.eur)}</span>{/each}
		{:else}
			Glisse sur la courbe pour voir tes positions à cette date
		{/if}
	</p>
	{#if geo}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<svg {width} {height} role="img" aria-label="Valeur du portefeuille, flèches gauche et droite pour la parcourir" tabindex="0" data-crypto-chart onpointermove={(e) => pointAt(e.clientX, e.currentTarget)} onpointerdown={(e) => pointAt(e.clientX, e.currentTarget)} onpointerleave={(e) => e.pointerType === 'mouse' && clear()} onkeydown={onKey}>
			{#each geo.yTicks as tick (tick)}
				<line class="grid" x1={PAD.left} x2={width - PAD.right} y1={geo.y(tick)} y2={geo.y(tick)} />
				<text class="axis" x={PAD.left - 6} y={geo.y(tick) + 3.5} text-anchor="end">{formatEURCompact(tick)}</text>
			{/each}
			{#each geo.xTicks as tick, k (tick.iso)}
				<text class="axis" x={geo.x(tick.iso)} y={height - 5} text-anchor={k === 0 ? 'start' : k === geo.xTicks.length - 1 ? 'end' : 'middle'}>{axisDate(tick.iso)}</text>
			{/each}
			<path d={geo.area} class="area" />
			<path d={geo.line} class="line" />
			{#if geo.twin}<path d={geo.twin} class="twin" style="stroke: {twinColor};" data-crypto-twin />{/if}
			{#each visibleMoves as move (`${move.iso}-${move.label}`)}
				{@const point = points.find((p) => p.iso === move.iso)}
				{#if point}
					<g class="pin" style:stroke={move.asset ? assetInk(move.asset) : null} data-crypto-pin>
						<title>{`${move.label} ${formatEUR(move.eur)}`}</title>
						<circle cx={geo.x(move.iso)} cy={geo.y(point.balance)} r="3.5" />
					</g>
				{/if}
			{/each}
			{#if picked}
				<line class="cursor" x1={geo.x(picked.iso)} x2={geo.x(picked.iso)} y1={PAD.top} y2={height - PAD.bottom} />
				<circle class="dot" cx={geo.x(picked.iso)} cy={geo.y(picked.balance)} r="4.5" />
			{/if}
		</svg>
	{/if}
	{#if twins}
		<div class="twins" role="radiogroup" aria-label="Comparer aux mêmes apports">
			{#if realGain !== null}<span class="me tabular" title="Ton gain réel depuis le début"><em>Tes choix</em> <strong>{signed(realGain)}</strong></span>{/if}
			{#each CHOICES as choice (choice.id)}
				<button type="button" role="radio" aria-checked={twinId === choice.id} class="tabular" class:is-on={twinId === choice.id} style="--c: {choice.color};" title="Mêmes dépôts aux mêmes dates ; chaque retrait prend la même part qu’en réel. Un calcul sur ton passé, pas une prévision." onclick={() => (twinId = twinId === choice.id ? null : choice.id)}>
					<i></i><em>{choice.label}</em> <strong>{signed(twins[choice.id].gain)}</strong>
				</button>
			{/each}
		</div>
	{/if}
</div>

<style>
	.replay {
		min-width: 0;
	}
	.readout {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 8px;
		min-height: 18px;
	}
	.readout strong {
		font-weight: 500;
		color: var(--text);
	}
	.move {
		padding-inline: 6px;
		color: var(--text);
		background: var(--surface-2);
		border-radius: 999px;
	}
	svg {
		display: block;
		cursor: crosshair;
		touch-action: pan-y;
		outline: none;
		user-select: none;
	}
	svg:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: 6px;
	}
	.grid {
		stroke: var(--border-subtle);
	}
	.axis {
		font-size: 10px;
		fill: var(--text-2);
	}
	.area {
		fill: var(--accent);
		opacity: 0.12;
	}
	.line {
		fill: none;
		stroke: var(--accent);
		stroke-width: 1.7;
		stroke-linejoin: round;
	}
	.twin {
		fill: none;
		stroke-width: 1.5;
		stroke-dasharray: 5 3;
	}
	.pin {
		stroke: var(--accent);
	}
	.pin circle {
		fill: var(--surface);
		stroke-width: 1.6;
	}
	.cursor {
		stroke: var(--text);
	}
	.dot {
		fill: var(--surface);
		stroke: var(--text);
		stroke-width: 2;
	}
	.twins {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 6px;
	}
	.twins em {
		font-style: normal;
		color: var(--text-2);
	}
	.twins strong {
		font-weight: 500;
		color: var(--text);
	}
	.me,
	.twins button {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 30px;
		padding-inline: 10px;
		font-size: 12px;
		border-radius: 8px;
	}
	.me {
		background: color-mix(in oklab, var(--accent) 12%, transparent);
	}
	.twins button {
		background: var(--surface-2);
		border: 1px solid transparent;
	}
	.twins button.is-on {
		border-color: var(--c);
	}
	.twins i {
		width: 10px;
		height: 2px;
		background: var(--c);
	}
</style>
