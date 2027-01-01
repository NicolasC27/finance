<script lang="ts">
	import { onMount } from 'svelte';
	import { formatEUR, formatEURCompact, formatMonth } from '$lib/format';
	import { growArray } from '$lib/motion.svelte';
	import { barPath } from '$lib/chartGeometry';
	import { barScale, clampToScale, clipped } from '$lib/monthBarsScale';

	/**
	 * Signed monthly bars (savings: green above zero, amber below) with an optional second series as a
	 * thin bar (invested savings) and a dashed average line. Bars grow from the zero line on first
	 * render, morph when the data changes, have a rounded data end and the hovered (or `active`) month
	 * is highlighted while the others dim; its tooltip gives income, spending and balance. A partial
	 * month (`partial`) is drawn as an outline and a `flagged` month (no income imported) in grey;
	 * both stay out of the average line (`mean`, the page's own average figure when given). A partial
	 * month does not set the scale: beyond it, its bar is cut at the edge with its amount written there.
	 */
	let {
		months,
		values,
		secondary = [],
		secondaryLabel = '',
		height = 180,
		partial = [],
		partialTitle = '',
		mean = undefined,
		income = [],
		expenses = [],
		flagged = [],
		flaggedTitle = '',
		active = null,
		onHover,
		onPick
	}: {
		months: string[];
		values: number[];
		secondary?: number[];
		secondaryLabel?: string;
		height?: number;
		/** Indexes of the partial months (running, or an import that stops early). */
		partial?: readonly number[];
		/** Tooltip line of a partial month (« Relevé partiel, jusqu'au 22/10 »). */
		partialTitle?: string;
		/** Value of the dashed average line; by default the average of the complete months. */
		mean?: number;
		/** Income and spending of each month, shown in the tooltip. */
		income?: number[];
		expenses?: number[];
		/** Indexes of months whose balance is not savings (no income imported), drawn in grey. */
		flagged?: readonly number[];
		flaggedTitle?: string;
		/** Month highlighted while nothing is hovered (the page's chosen month). */
		active?: number | null;
		onHover?: (monthIndex: number | null) => void;
		onPick?: (monthIndex: number) => void;
	} = $props();
	const isPartial = (i: number) => partial.includes(i);
	const isFlagged = (i: number) => flagged.includes(i);

	const PAD = { top: 8, right: 10, bottom: 24, left: 56 };
	let container = $state<HTMLDivElement | null>(null);
	let width = $state(0);
	let hover = $state<number | null>(null);
	const lit = $derived(hover ?? active);
	function setHover(i: number | null) {
		hover = i;
		onHover?.(i);
	}
	/** Main and secondary values, grown then morphed together. */
	const grown = growArray(() => [...values, ...secondary]);
	const shown = $derived(grown.current.length === values.length + secondary.length ? grown.current : [...values, ...secondary]);

	onMount(() => {
		const el = container;
		if (!el) return;
		const ro = new ResizeObserver((entries) => (width = Math.round(entries[0]?.contentRect.width ?? 0)));
		ro.observe(el);
		return () => ro.disconnect();
	});

	const geom = $derived.by(() => {
		if (width < 80 || months.length === 0) return null;
		const scale = barScale(values, secondary, partial);
		const { min, max } = scale;
		const span = max - min || 1;
		const cut = values.some((v, i) => isPartial(i) && clipped(v, scale));
		const top = PAD.top + (cut && values.some((v, i) => isPartial(i) && v > max) ? 14 : 0);
		const bottom = PAD.bottom + (cut && values.some((v, i) => isPartial(i) && v < min) ? 14 : 0);
		const innerW = width - PAD.left - PAD.right;
		const innerH = height - top - bottom;
		const slot = innerW / months.length;
		const barW = Math.max(3, Math.min(26, slot * 0.55));
		const yOf = (v: number) => top + (1 - (clampToScale(v, scale) - min) / span) * innerH;
		const zeroY = yOf(0);
		const kept = values.filter((_, i) => !isPartial(i) && !isFlagged(i));
		const avg = mean ?? (kept.length ? kept.reduce((a, b) => a + b, 0) / kept.length : 0);
		const bars = months.map((m, i) => {
			const v = values[i] ?? 0;
			const sv = secondary[i] ?? 0;
			const av = shown[i] ?? 0;
			const asv = shown[values.length + i] ?? 0;
			const x = PAD.left + slot * i + slot / 2;
			const over = isPartial(i) && clipped(v, scale);
			return { i, m, x, v, sv, over, endY: yOf(v), path: barPath(x - barW / 2, barW, zeroY, yOf(av), over ? 0 : 4), spath: sv > 0 ? barPath(x + barW / 2 + 1, Math.max(2, barW * 0.3), zeroY, yOf(asv), 1.5) : '' };
		});
		const every = months.length <= 12 ? 1 : months.length <= 24 ? 2 : 3;
		return { bars, barW, slot, zeroY, top, bottom, meanY: yOf(avg), mean: avg, every, labelY: height - 7 };
	});

	function shortMonth(key: string): string {
		const [y, m] = key.split('-');
		const name = new Intl.DateTimeFormat('fr-FR', { month: 'short' }).format(new Date(Number(y), Number(m) - 1, 1)).replace('.', '');
		return months.length > 12 && (m === '01' || key === months[0]) ? `${name} ${y!.slice(2)}` : name;
	}
</script>

<div bind:this={container} class="relative w-full" style="height: {height}px;">
	{#if geom}
		<svg {width} {height} class="block {onPick ? 'cursor-pointer' : ''}" role="img" aria-label="Épargne par mois" onmouseleave={() => setHover(null)}>
			<line x1={PAD.left} x2={width - PAD.right} y1={geom.zeroY} y2={geom.zeroY} stroke="var(--text-secondary)" opacity="0.4" />
			<text x={PAD.left - 8} y={geom.zeroY + 3.5} text-anchor="end" font-size="10" fill="var(--text-secondary)">0 €</text>
			{#if Math.abs(geom.meanY - geom.zeroY) > 6}
				<line x1={PAD.left} x2={width - PAD.right} y1={geom.meanY} y2={geom.meanY} stroke="var(--accent)" stroke-width="1" stroke-dasharray="3 5" opacity="0.6" />
				<text x={PAD.left - 8} y={geom.meanY + 3.5} text-anchor="end" font-size="10" fill="var(--accent)">{formatEURCompact(geom.mean)}</text>
			{/if}
			{#each geom.bars as b (b.m)}
				<!-- hover area: the whole month slot -->
				<rect
					x={b.x - geom.slot / 2}
					y={geom.top}
					width={geom.slot}
					height={height - geom.top - geom.bottom}
					fill={lit === b.i ? 'var(--text)' : 'transparent'}
					opacity={lit === b.i ? 0.04 : 0}
					role="presentation"
					onmouseenter={() => setHover(b.i)}
					onclick={() => onPick?.(b.i)}
				/>
				{#if b.path && isPartial(b.i)}
					<path d={b.path} fill="color-mix(in srgb, {b.v >= 0 ? 'var(--gain)' : 'var(--amber)'} 12%, transparent)" stroke={b.v >= 0 ? 'var(--gain)' : 'var(--amber)'} stroke-width="1.2" stroke-dasharray="3 2" class="bar pointer-events-none" style="opacity: {lit === null || lit === b.i ? 0.92 : 0.4};" />
					{#if b.over}
						{@const edge = b.x + 32 > width ? 'end' : b.x - 32 < PAD.left ? 'start' : 'middle'}
						<text x={edge === 'end' ? b.x + geom.barW / 2 : edge === 'start' ? b.x - geom.barW / 2 : b.x} y={b.v > 0 ? b.endY - 4 : b.endY + 11} text-anchor={edge} font-size="10" fill={b.v >= 0 ? 'var(--gain)' : 'var(--amber)'} class="pointer-events-none tabular">{b.v > 0 ? '↑ +' : '↓ −'}{formatEURCompact(Math.abs(b.v))}</text>
					{/if}
				{:else if b.path}
					<path d={b.path} fill={isFlagged(b.i) ? 'var(--text-secondary)' : b.v >= 0 ? 'var(--gain)' : 'var(--amber)'} class="bar pointer-events-none" style="opacity: {(lit === null || lit === b.i ? 0.92 : 0.4) * (isFlagged(b.i) ? 0.45 : 1)};" />
				{/if}
				{#if b.spath}
					<path d={b.spath} fill="var(--text-secondary)" class="bar pointer-events-none" style="opacity: {lit === null || lit === b.i ? 0.6 : 0.3};" />
				{/if}
				{#if b.i % geom.every === 0}
					<text x={b.x} y={geom.labelY} text-anchor="middle" font-size="10" fill={lit === b.i ? 'var(--text)' : 'var(--text-secondary)'} font-weight={active === b.i ? 600 : 400}>{shortMonth(b.m)}</text>
				{/if}
			{/each}
		</svg>
		{#if hover !== null}
			{@const b = geom.bars[hover]!}
			<div class="pointer-events-none absolute top-1 z-10 -translate-x-1/2 rounded-lg border px-3 py-2 text-xs" style="left: {Math.min(Math.max(b.x, 90), width - 90)}px; border-color: var(--border); background-color: var(--surface);">
				<p class="mb-0.5 font-medium whitespace-nowrap text-secondary capitalize">{formatMonth(b.m)}</p>
				{#if income.length && expenses.length}
					<p class="tabular flex justify-between gap-4 whitespace-nowrap"><span class="text-secondary">Revenus</span><span>{formatEUR(income[hover] ?? 0)}</span></p>
					<p class="tabular flex justify-between gap-4 whitespace-nowrap"><span class="text-secondary">Dépenses</span><span>{formatEUR(expenses[hover] ?? 0)}</span></p>
				{/if}
				<p class="tabular flex justify-between gap-4 whitespace-nowrap font-medium"><span class="text-secondary font-normal">Solde</span><span style="color: {isFlagged(hover) ? 'var(--text-secondary)' : b.v >= 0 ? 'var(--gain)' : 'var(--amber)'};">{b.v >= 0 ? '+' : '−'}{formatEUR(Math.abs(b.v))}</span></p>
				{#if secondaryLabel && b.sv > 0}<p class="tabular flex justify-between gap-4 whitespace-nowrap"><span class="text-secondary">{secondaryLabel}</span><span>{formatEUR(b.sv)}</span></p>{/if}
				{#if isPartial(hover) && partialTitle}<p class="meta-xs mt-0.5 whitespace-nowrap">{partialTitle}</p>{/if}
				{#if isFlagged(hover) && flaggedTitle}<p class="meta-xs mt-0.5 whitespace-nowrap" style="color: var(--amber);">{flaggedTitle}</p>{/if}
			</div>
		{/if}
	{:else}
		<div class="flex h-full items-center justify-center text-sm text-secondary">Aucun mois à afficher.</div>
	{/if}
</div>

<style>
	.bar {
		transition: opacity var(--motion-base) ease;
	}
</style>
