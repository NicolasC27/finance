<script lang="ts">
	import { toCss } from '$lib/zoom';
	import { formatEURCompact } from '$lib/sensitiveFormat';

	/**
	 * The Simulateur's projection, written on the line the way the Bilan chart is: the value at
	 * each mark and at the end sits on the course itself. With `compare`, today's course stays as
	 * a dashed line, the area between the two is tinted (gain above, amber below) and the gap is
	 * written at the end. Moving over the chart, or the arrow keys once it has the focus, reads one
	 * year in the header; `hover` is bindable so the page can read the same year elsewhere.
	 */
	let {
		before,
		after,
		compare,
		startYear,
		hover = $bindable(null),
		marks = [5, 10]
	}: {
		/** Net worth per year on today's course, index 0 = today. */
		before: number[];
		/** Net worth per year with the scenario, same length. */
		after: number[];
		/** Draw today's course and the gap (false: the two are the same line). */
		compare: boolean;
		startYear: number;
		/** Year read under the pointer (0 = today), null when nothing is read. */
		hover?: number | null;
		/** Years whose value is written on the line, besides the end. */
		marks?: number[];
	} = $props();

	const uid = $props.id();
	const H = 190;
	const PAD = { top: 22, right: 92, bottom: 20, left: 58 };

	let width = $state(0);
	const years = $derived(after.length - 1);
	const signed = (n: number) => (n > 0 ? `+${formatEURCompact(n)}` : formatEURCompact(n));
	const tone = (gap: number) => (gap > 0 ? 'var(--gain)' : 'var(--amber)');
	const n = (v: number) => Math.round(v * 10) / 10;

	const geo = $derived.by(() => {
		if (width < 220 || years < 1) return null;
		const values = [...before, ...after];
		const min = Math.min(0, ...values);
		const max = Math.max(1, ...values);
		const iw = width - PAD.left - PAD.right;
		const floor = H - PAD.bottom;
		const x = (i: number) => PAD.left + (i / years) * iw;
		const y = (v: number) => PAD.top + (1 - (v - min) / (max - min || 1)) * (floor - PAD.top);
		const line = (s: number[]) => s.map((v, i) => `${i ? 'L' : 'M'}${n(x(i))},${n(y(v))}`).join('');
		const back = (s: number[]) => s.map((v, i) => `L${n(x(i))},${n(y(v))}`).reverse().join('');
		const raw = (max - min) / 4;
		const p = Math.pow(10, Math.floor(Math.log10(Math.max(raw, 1))));
		const r = raw / p;
		const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 5 ? 5 : 10) * p;
		const grid: number[] = [];
		for (let v = Math.ceil(min / step) * step; v <= max; v += step) grid.push(v);
		const a = line(before);
		const b = line(after);
		const written = marks
			.filter((m) => m > 0 && m < years)
			.map((m) => {
				const at = y(after[m]!);
				const above = after[m]! >= before[m]! ? at - 9 >= PAD.top - 8 : at + 19 > floor - 3;
				return { m, x: x(m), y: at, label: at + (above ? -9 : 19), value: after[m]! };
			});
		const end = { x: x(years), a: y(before[years]!), b: y(after[years]!), gap: after[years]! - before[years]! };
		return {
			x,
			y,
			a,
			b,
			grid,
			written,
			end,
			gapAt: end.b + (end.a >= end.b ? 20 : -15),
			area: `${b}${back(before)}Z`,
			over: `${a}L${n(x(years))},0L${n(x(0))},0Z`,
			under: `${a}L${n(x(years))},${H}L${n(x(0))},${H}Z`
		};
	});

	const reading = $derived(hover === null || hover > years ? null : { year: hover, value: after[hover]!, gap: after[hover]! - before[hover]! });
	const span = (y: number) => (y === 0 ? 'aujourd’hui' : `dans ${y} an${y > 1 ? 's' : ''}`);

	function read(e: PointerEvent) {
		const box = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
		const at = (toCss(e.clientX - box.left) - PAD.left) / (width - PAD.left - PAD.right);
		hover = Math.max(0, Math.min(years, Math.round(at * years)));
	}

	function step(e: KeyboardEvent) {
		const from = hover ?? years;
		const to = e.key === 'ArrowLeft' ? from - 1 : e.key === 'ArrowRight' ? from + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? years : null;
		if (to === null) return;
		e.preventDefault();
		hover = Math.max(0, Math.min(years, to));
	}
</script>

<div class="head">
	<h2 class="label-xs">Patrimoine projeté sur {years} ans</h2>
	<p class="reading meta-xs tabular">
		{#if reading}
			<span>{startYear + reading.year} · {span(reading.year)}</span>
			<strong>{formatEURCompact(reading.value)}</strong>
			{#if compare}
				<span class="gap" style={Math.round(reading.gap) === 0 ? '' : `color: ${tone(reading.gap)};`}>{Math.round(reading.gap) === 0 ? 'aucun écart' : `écart ${signed(reading.gap)}`}</span>
			{/if}
		{:else if compare}
			<span class="key"><svg width="16" height="6" aria-hidden="true"><line x1="0" x2="16" y1="3" y2="3" class="course-before" /></svg>Aujourd’hui</span>
			<span class="key"><svg width="16" height="6" aria-hidden="true"><line x1="0" x2="16" y1="3" y2="3" class="course" /></svg>Avec le scénario</span>
		{/if}
	</p>
</div>

<div class="plot" bind:clientWidth={width} style="height: {H}px;">
	{#if geo}
		<svg
			{width}
			height={H}
			role="slider"
			tabindex="0"
			aria-label="Année lue sur la projection"
			aria-valuemin={startYear}
			aria-valuemax={startYear + years}
			aria-valuenow={startYear + (hover ?? years)}
			aria-valuetext="{startYear + (hover ?? years)} : {formatEURCompact(after[hover ?? years]!)}{compare ? `, ${formatEURCompact(before[hover ?? years]!)} sans le scénario` : ''}"
			onpointermove={read}
			onpointerleave={() => (hover = null)}
			onkeydown={step}
			onblur={() => (hover = null)}
		>
			<defs>
				<clipPath id="{uid}-over"><path d={geo.over} /></clipPath>
				<clipPath id="{uid}-under"><path d={geo.under} /></clipPath>
			</defs>

			{#each geo.grid as v (v)}
				<line x1={PAD.left} x2={width - PAD.right} y1={n(geo.y(v))} y2={n(geo.y(v))} class="grid" class:is-zero={v === 0} />
				<text x={PAD.left - 6} y={n(geo.y(v)) + 3.5} text-anchor="end" class="scale">{formatEURCompact(v)}</text>
			{/each}
			{#each Array.from({ length: Math.floor(years / 5) + 1 }, (_, i) => i * 5) as y (y)}
				<text x={n(geo.x(y))} y={H - 6} text-anchor="middle" class="scale">{startYear + y}</text>
			{/each}

			{#if reading}<line x1={n(geo.x(reading.year))} x2={n(geo.x(reading.year))} y1={PAD.top - 10} y2={H - PAD.bottom} class="bearing" />{/if}

			{#if compare}
				<path d={geo.area} class="tint gain glide" clip-path="url(#{uid}-over)" />
				<path d={geo.area} class="tint loss glide" clip-path="url(#{uid}-under)" />
				<path d={geo.a} class="course-before" />
				<circle cx={n(geo.end.x)} cy={n(geo.end.a)} r="2.6" class="fix-before" />
			{/if}
			<path d={geo.b} class="course glide" />

			<circle r="3.4" class="fix glide" style="transform: translate({n(geo.x(0))}px, {n(geo.y(after[0]!))}px);" />
			{#each geo.written as w (w.m)}
				<circle r="2.6" class="fix glide" style="transform: translate({n(w.x)}px, {n(w.y)}px);" />
				<text class="sounding glide" text-anchor="middle" style="transform: translate({n(w.x)}px, {n(w.label)}px);">{formatEURCompact(w.value)}</text>
			{/each}

			<g class="glide" style="transform: translate({n(geo.end.x)}px, {n(geo.end.b)}px);">
				<circle r="8" class="mark-halo" />
				<circle r="4" class="mark" />
				<text x="14" y="5" class="sounding is-end">{formatEURCompact(after[years]!)}</text>
			</g>
			{#if compare && Math.round(geo.end.gap) !== 0}
				<text x={n(geo.end.x) + 14} class="gap-end glide" style="transform: translateY({n(geo.gapAt)}px); fill: {tone(geo.end.gap)};">{signed(geo.end.gap)}</text>
			{/if}

			{#if reading}
				{#if compare}<circle cx={n(geo.x(reading.year))} cy={n(geo.y(before[reading.year]!))} r="3.5" class="read-before" />{/if}
				<circle cx={n(geo.x(reading.year))} cy={n(geo.y(reading.value))} r="4.5" class="read" />
			{/if}
		</svg>
	{/if}
</div>

<style>
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 2px 12px;
		min-height: 20px;
		margin-bottom: 2px;
	}
	.reading {
		display: flex;
		align-items: baseline;
		gap: 12px;
		min-height: 17px;
		white-space: nowrap;
	}
	.reading strong {
		min-width: 5.5em;
		font-size: 12px;
		font-weight: 600;
		text-align: right;
		color: var(--text);
	}
	.reading .gap {
		min-width: 9em;
		text-align: right;
	}
	.key {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.plot {
		position: relative;
	}
	svg {
		display: block;
		overflow: visible;
		touch-action: pan-y;
		cursor: crosshair;
		border-radius: 6px;
		outline: none;
	}
	svg:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.grid {
		stroke: var(--text);
		opacity: 0.06;
	}
	.grid.is-zero {
		opacity: 0.18;
	}
	.scale {
		font-size: 10px;
		fill: var(--text-2);
		font-variant-numeric: tabular-nums;
	}
	.course {
		fill: none;
		stroke: var(--accent);
		stroke-width: 2.2;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.course-before {
		fill: none;
		stroke: var(--text-2);
		stroke-width: 1.5;
		stroke-dasharray: 4 3;
		stroke-linejoin: round;
	}
	.tint {
		stroke: none;
	}
	.tint.gain {
		fill: color-mix(in srgb, var(--gain) 16%, transparent);
	}
	.tint.loss {
		fill: color-mix(in srgb, var(--amber) 14%, transparent);
	}
	.fix {
		fill: var(--accent);
		stroke: var(--surface);
		stroke-width: 1.5;
	}
	.fix-before {
		fill: var(--text-2);
	}
	.mark {
		fill: var(--accent);
	}
	.mark-halo {
		fill: none;
		stroke: var(--accent);
		stroke-width: 1.2;
	}
	.sounding {
		font-family: 'DM Serif Display', Georgia, 'Times New Roman', serif;
		font-size: 13.5px;
		fill: var(--text);
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 4px;
		stroke-linejoin: round;
	}
	.sounding.is-end {
		font-size: 16px;
	}
	.gap-end {
		font-size: 11px;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		paint-order: stroke;
		stroke: var(--surface);
		stroke-width: 3px;
		stroke-linejoin: round;
	}
	.bearing {
		stroke: var(--accent);
		stroke-width: 0.9;
	}
	.read {
		fill: var(--accent);
		stroke: var(--surface);
		stroke-width: 2;
	}
	.read-before {
		fill: var(--text-2);
		stroke: var(--surface);
		stroke-width: 2;
	}
	.glide {
		transition:
			d 260ms cubic-bezier(0.2, 0.7, 0.2, 1),
			transform 260ms cubic-bezier(0.2, 0.7, 0.2, 1);
	}
	@media (prefers-reduced-motion: reduce) {
		.glide {
			transition: none;
		}
	}
</style>
