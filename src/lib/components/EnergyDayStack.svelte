<script module lang="ts">
	export const dayShort = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

	/** Lighter solid fill of a segment not pointed nor shown. */
	export const softFill = (color: string) => `color-mix(in oklab, ${color} 45%, var(--surface))`;

	/** Side margin of the bars (px): a slot is (width − 2 × CHART_PAD) / days. */
	export const CHART_PAD = 6;

	/** Whether a day falls on a weekend. */
	function isWeekend(iso: string): boolean {
		const wd = new Date(`${iso}T12:00:00Z`).getUTCDay();
		return wd === 0 || wd === 6;
	}
</script>

<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import { barPath, dayNumbers, smoothPieces, tempScale } from '$lib/chartGeometry';
	import { niceCeil } from '$lib/energyCalendar';

	/**
	 * Euros per day, one energy per chart (or gas under electricity when both are given); the shown
	 * day (or the pointed one) in full colour, the others lighter, a segment of `highs` amber. From
	 * `aheadFrom` on the days are forecast: their gas dashed. With `axis`, under each bar its day number
	 * (dayNumbers), bold on weekends. `expected` puts a tick across each read gas bar at what that day
	 * should have cost (a bar past its tick used more). `temps` draws the mean outdoor temperature as a
	 * smooth line on its own round scale (tempScale, labels at the right end), tinted cold to warm:
	 * `tempStyle` 'band' in a strip above the bars, 'over' across them when no tick is drawn. One round euro line gives the scale, its label
	 * at whichever end leaves it clear of the bars; without ticks the shown day's usual level is dashed
	 * instead. `tip` fills a pill above the pointed bar; a click on a bar `pickable` says yes is handed
	 * to `onPick`.
	 */
	let {
		days,
		gas,
		elec,
		gasAhead = [],
		expected = [],
		temps = [],
		aheadFrom = Infinity,
		highlight,
		highs,
		usual = null,
		height = 108,
		axis = true,
		monthAtStart = false,
		tempStyle = 'band',
		label = 'Coût de l’énergie par jour',
		pickable,
		onPick,
		tip,
		hover = $bindable(null)
	}: {
		days: string[];
		gas: (number | null)[];
		elec: (number | null)[];
		gasAhead?: (number | null)[];
		expected?: (number | null)[];
		temps?: (number | null)[];
		aheadFrom?: number;
		highlight: string | null;
		highs: { gas: boolean[]; elec: boolean[] };
		usual?: number | null;
		height?: number;
		axis?: boolean;
		/** The first day also carries its month (a window slid back from the present). */
		monthAtStart?: boolean;
		tempStyle?: 'band' | 'over';
		label?: string;
		pickable?: (i: number) => boolean;
		onPick?: (i: number) => void;
		tip?: Snippet<[number]>;
		hover?: number | null;
	} = $props();

	const TOP = 8;
	const PAD = CHART_PAD;
	const ROW = 12;
	const GAS = 'var(--gas)';
	const ELEC = 'var(--accent)';
	const BAND = 46;
	const COLD = 'oklch(0.6 0.14 255)';
	const WARM = 'oklch(0.72 0.16 55)';
	const uid = $props.id();
	/** Colour of a temperature, from COLD at 0 °C to WARM at 25 °C. */
	const tint = (t: number) => `color-mix(in oklch, ${WARM} ${Math.round(Math.min(Math.max(t / 25, 0), 1) * 100)}%, ${COLD})`;
	let container = $state<HTMLDivElement | null>(null);
	let width = $state(0);
	let tipW = $state(0);
	const band = $derived(tempStyle === 'band' && temps.filter((t) => t !== null).length > 1 ? BAND : 0);
	const total = $derived(band + height + (axis ? ROW : 2));

	onMount(() => {
		const el = container;
		if (!el) return;
		const ro = new ResizeObserver((entries) => (width = Math.round(entries[0]?.contentRect.width ?? 0)));
		ro.observe(el);
		return () => ro.disconnect();
	});

	const geom = $derived.by(() => {
		if (width < 100 || !days.length) return null;
		const sums = days.map((_, i) => (gas[i] ?? 0) + (elec[i] ?? 0));
		const max = Math.max(...sums, ...gasAhead.map((v) => v ?? 0), ...expected.map((v) => v ?? 0), usual ?? 0, 0.01);
		const slot = (width - 2 * PAD) / days.length;
		const cx = (i: number) => PAD + slot * (i + 0.5);
		const barW = Math.max(3, Math.min(22, slot * 0.62));
		const base = band + height;
		const yOf = (v: number) => base - (v / max) * (base - TOP - band);
		const grid = niceCeil(max * 0.5);
		const numbers = dayNumbers(days, slot, Math.min(aheadFrom, days.length) - 1, monthAtStart);
		const bars = days.map((day, i) => {
			const g = gas[i] ?? 0;
			const e = elec[i] ?? 0;
			const f = gasAhead[i] ?? 0;
			const x = cx(i) - barW / 2;
			const want = i < aheadFrom && g > 0 ? (expected[i] ?? null) : null;
			return {
				i,
				day,
				cx: cx(i),
				gas: g > 0 ? barPath(x, barW, base, yOf(g), e > 0 ? 0 : 3) : '',
				elec: e > 0 ? barPath(x, barW, g > 0 ? yOf(g) - 1 : base, yOf(g + e) - (g > 0 ? 1 : 0), 3) : '',
				ahead: f > 0 ? barPath(x + 0.5, barW - 1, base, yOf(f), 3) : '',
				top: Math.min(sums[i]! > 0 ? yOf(sums[i]!) : base, f > 0 ? yOf(f) : base),
				tick: want !== null && want > 0 ? { x1: x - 2, x2: x + barW + 2, y: Math.round(yOf(want)) + 0.5 } : null,
				num: numbers[i] ?? null,
				weekend: isWeekend(day)
			};
		});
		const [tTop, tBottom] = tempStyle === 'band' ? [6, BAND - 6] : [TOP + 4, TOP + (base - TOP) * 0.65];
		const scale = tempStyle === 'over' && bars.some((b) => b.tick) ? null : tempScale(temps, tTop, tBottom);
		const runs: { i: number; x: number; y: number }[][] = [];
		scale?.ys.forEach((y, i) => {
			if (y === null) return;
			const run = runs.at(-1);
			const point = { i, x: cx(i), y };
			if (run && run.at(-1)!.i === i - 1) run.push(point);
			else runs.push([point]);
		});
		const pieces = runs.map((run) => ({ run, ds: smoothPieces(run) }));
		const all = pieces.flatMap(({ run, ds }) => ds.map((d, k) => ({ d, ahead: run[k + 1]!.i >= aheadFrom })));
		const temp = scale && {
			...scale,
			top: tTop,
			bottom: tBottom,
			read: all.filter((p) => !p.ahead).map((p) => p.d).join(''),
			ahead: all.filter((p) => p.ahead).map((p) => p.d).join(''),
			area:
				tempStyle === 'band'
					? pieces
							.filter(({ ds }) => ds.length)
							.map(({ run, ds }) => `${ds.map((d, j) => (j ? d.replace(/^M[^C]*/, '') : d)).join('')}L${run.at(-1)!.x.toFixed(1)},${BAND - 2}L${run[0]!.x.toFixed(1)},${BAND - 2}Z`)
							.join('')
					: ''
		};
		const usualY = usual !== null && usual > 0 && !bars.some((b) => b.tick) ? yOf(usual) : null;
		const gridLabel = `${grid.toLocaleString('fr-FR')} €`;
		const room = PAD + (slot - barW) / 2 >= gridLabel.length * 5 + 4;
		const clear = (i: number) => room || Math.max(sums[i] ?? 0, gasAhead[i] ?? 0) < grid;
		const labelAt = clear(days.length - 1) && !temp ? 'end' : clear(0) ? 'start' : null;
		return { bars, slot, base, temp, usualY, grid: usualY === null && grid < max * 0.95 ? { y: yOf(grid), label: gridLabel, at: labelAt } : null };
	});
	const fill = (color: string, high: boolean, dim: boolean) => (high ? 'var(--amber)' : dim ? softFill(color) : color);
</script>

<div bind:this={container} class="relative w-full select-none" style="height: {total}px;" onmouseleave={() => (hover = null)} onclick={() => hover !== null && pickable?.(hover) && onPick?.(hover)} role="presentation">
	{#if tip && geom && hover !== null && geom.bars[hover]}
		{@const b = geom.bars[hover]}
		{@const half = tipW / 2 + 2}
		{@const x = Math.min(Math.max(b.cx, half), width - half)}
		<div class="bar-tip" bind:offsetWidth={tipW} style="left: {x}px; top: {b.top - 7}px; max-width: {width}px;" role="presentation">{@render tip(hover)}</div>
	{/if}
	{#if geom}
		<svg {width} height={total} class="block" role="img" aria-label="{label} sur {days.length} jours">
			<line x1={PAD} x2={width - PAD} y1={geom.base + 0.5} y2={geom.base + 0.5} stroke="var(--hairline)" />
			{#if geom.grid}<line x1={PAD} x2={width - PAD} y1={geom.grid.y} y2={geom.grid.y} stroke="var(--hairline)" />{/if}
			{#if geom.usualY !== null}
				<line x1={PAD} x2={width - PAD} y1={geom.usualY} y2={geom.usualY} stroke="var(--text-secondary)" stroke-width="1" stroke-dasharray="3 4" opacity="0.6" />
			{/if}
			{#each geom.bars as b (b.day)}
				{@const dim = hover !== null ? hover !== b.i : b.day !== highlight}
				{@const ahead = b.i >= aheadFrom}
				<rect x={PAD + geom.slot * b.i} y="0" width={geom.slot} height={total} fill="transparent" class:pick={!ahead && !!pickable?.(b.i)} role="presentation" onmouseenter={() => (hover = b.i)} />
				{#if b.gas}<path d={b.gas} class="bar pointer-events-none" style="fill: {fill(GAS, !!highs.gas[b.i], dim)};" />{/if}
				{#if b.elec}<path d={b.elec} class="bar pointer-events-none" style="fill: {fill(ELEC, !!highs.elec[b.i], dim)};" />{/if}
				{#if b.tick}<line x1={b.tick.x1} x2={b.tick.x2} y1={b.tick.y} y2={b.tick.y} class="tick pointer-events-none" stroke-width={hover === b.i || !dim ? 2 : 1.5} />{/if}
				{#if b.ahead}<path d={b.ahead} class="pointer-events-none" fill="none" stroke={GAS} stroke-width="1.2" stroke-dasharray="3 2" opacity={hover === b.i ? 1 : 0.8} />{/if}
				{#if axis && b.num !== null}<text x={b.cx} y={geom.base + ROW - 1} text-anchor="middle" font-size="9" font-weight={b.weekend ? 700 : b.num.length > 2 ? 500 : 400} fill={b.weekend || b.num.length > 2 ? 'var(--text)' : 'var(--text-secondary)'} class="tabular pointer-events-none">{b.num}</text>{/if}
			{/each}
			{#if geom.temp}
				{@const t = geom.temp}
				<defs>
					<linearGradient id="temp-{uid}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={t.top} y2={t.bottom}>
						<stop offset="0" style="stop-color: {tint(t.hi)};" />
						<stop offset="1" style="stop-color: {tint(t.lo)};" />
					</linearGradient>
				</defs>
				{#if tempStyle === 'band'}
					{#each t.ticks as k (k.label)}<line x1={PAD} x2={width - PAD - 20} y1={k.y} y2={k.y} stroke="var(--hairline)" stroke-dasharray="1 3" />{/each}
					<path d={t.area} fill="url(#temp-{uid})" opacity="0.2" class="pointer-events-none" />
				{/if}
				<g class="pointer-events-none" fill="none" stroke="url(#temp-{uid})" stroke-width={tempStyle === 'band' ? 1.75 : 1.5} stroke-linecap="round" opacity={tempStyle === 'band' ? 1 : 0.85}>
					<path d={t.read} />
					<path d={t.ahead} stroke-dasharray="3 3" />
				</g>
				{#if hover !== null && t.ys[hover] != null}<circle cx={geom.bars[hover]!.cx} cy={t.ys[hover]} r="3" style="fill: {tint(temps[hover]!)};" stroke="var(--surface)" stroke-width="1.5" class="pointer-events-none" />{/if}
				{#each t.ticks as k (k.label)}
					<text x={width - PAD} y={k.y + 3} text-anchor="end" font-size="9" fill="var(--text-secondary)" stroke="var(--surface)" stroke-width="3" paint-order="stroke" class="tabular pointer-events-none">{k.label}</text>
				{/each}
			{/if}
			{#if geom.grid?.at}<text x={geom.grid.at === 'end' ? width - PAD : PAD} y={geom.grid.y - 3} text-anchor={geom.grid.at} font-size="9" fill="var(--text-secondary)" stroke="var(--surface)" stroke-width="3" paint-order="stroke" class="tabular pointer-events-none">{geom.grid.label}</text>{/if}
		</svg>
	{/if}
</div>

<style>
	.bar {
		transition: fill var(--motion-base, 160ms) ease;
	}
	.tick {
		stroke: var(--text);
		stroke-linecap: round;
		opacity: 0.7;
	}
	.pick {
		cursor: pointer;
	}
	.bar-tip {
		position: absolute;
		z-index: 10;
		display: flex;
		width: max-content;
		flex-direction: column;
		gap: 2px;
		padding: 6px 10px;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		background-color: var(--surface);
		color: var(--text);
		line-height: 1.35;
		white-space: nowrap;
		pointer-events: none;
		transform: translate(-50%, -100%);
		box-shadow: 0 6px 20px color-mix(in srgb, var(--text) 10%, transparent);
		animation: tip-in 140ms ease-out 90ms both;
	}
	@keyframes tip-in {
		from {
			opacity: 0;
			transform: translate(-50%, calc(-100% + 4px));
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.bar-tip {
			animation: none;
		}
	}
</style>
