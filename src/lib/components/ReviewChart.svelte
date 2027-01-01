<script lang="ts">
	import type { ReviewPath } from '$lib/budgetReview';

	/**
	 * The hero of the « Bilan » page, drawn like a nautical chart. The last twelve months are land:
	 * known ground, with the net worth as a road. Today is the coastline. The ten years ahead are
	 * open water: the route of the central case as a plotted course, the range of the assumptions
	 * as shallows around it, the course kept when nothing is invested as a faint dotted line, and
	 * the amounts along the way written like soundings. `drawn` (0 to 1) traces the whole sheet,
	 * road first, then the route; moving the pointer over the water reads a date.
	 */
	let {
		past,
		path,
		idle,
		drawn,
		today,
		money
	}: {
		/** Net worth of the last twelve months, oldest first. */
		past: { iso: string; total: number }[];
		path: ReviewPath;
		/** Central course when the monthly savings stay uninvested. */
		idle: number[];
		drawn: number;
		today: string;
		money: (n: number) => string;
	} = $props();

	const uid = $props.id();
	const H = 310;
	const TOP = 30;
	const BOTTOM = 30;
	const LAND_SHARE = 0.17;
	const PAST_MONTHS = 12;
	const ROAD_PART = 0.28;
	const SHORT_MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

	let width = $state(820);
	const months = $derived(path.central.length - 1);
	const shore = $derived(Math.round(width * LAND_SHARE));
	const year = $derived(Number(today.slice(0, 4)));
	const month = $derived(Number(today.slice(5, 7)));

	const road = $derived.by(() => {
		const now = Date.parse(`${today}T12:00:00`);
		return past.map((p) => ({ at: Math.max(-PAST_MONTHS, (Date.parse(`${p.iso}T12:00:00`) - now) / (30.44 * 86_400_000)), total: p.total })).filter((p) => p.at <= 0);
	});
	const bounds = $derived.by(() => {
		const all = [...road.map((p) => p.total), ...path.low, ...path.high, ...idle];
		const low = Math.min(...all);
		const high = Math.max(...all);
		const pad = (high - low || 1) * 0.1;
		return { low: low - pad, high: high + pad * 1.6 };
	});
	const x = (at: number) => (at <= 0 ? shore * (1 + at / PAST_MONTHS) : shore + ((width - shore) * at) / months);
	const y = (v: number) => TOP + (1 - (v - bounds.low) / (bounds.high - bounds.low)) * (H - TOP - BOTTOM);
	const n = (v: number) => Math.round(v * 10) / 10;
	const line = (values: number[]) => values.map((v, m) => `${m ? 'L' : 'M'}${n(x(m))},${n(y(v))}`).join(' ');

	const roadPath = $derived(road.map((p, i) => `${i ? 'L' : 'M'}${n(x(p.at))},${n(y(p.total))}`).join(' '));
	const route = $derived(line(path.central));
	const idleLine = $derived(line(idle));
	const shallows = $derived(`${line(path.high)} ${[...path.low].map((v, i) => [i, v] as const).reverse().map(([m, v]) => `L${n(x(m))},${n(y(v))}`).join(' ')} Z`);
	const coast = $derived.by(() => {
		let d = '';
		for (let at = 0; at <= H; at += 6) d += `${at ? 'L' : 'M'}${n(shore + 4 * Math.sin(at / 19) + 2.5 * Math.sin(at / 7 + 1))},${at}`;
		return d;
	});

	const roadShown = $derived(Math.min(1, drawn / ROAD_PART));
	const routeShown = $derived(Math.max(0, Math.min(1, (drawn - ROAD_PART) / (1 - ROAD_PART))));
	const reach = $derived(shore + (width - shore) * routeShown);

	/** Room a year needs on the scale (px): closer meridians keep their line and lose every other label. */
	const YEAR_LABEL_W = 34;

	/** One meridian per January ahead, and one per whole year from today for the soundings. */
	const meridians = $derived.by(() => {
		const out: { x: number; label: string }[] = [];
		for (let m = 13 - month; m <= months; m += 12) if (x(m) - shore > 34) out.push({ x: x(m), label: String(year + Math.ceil(m / 12)) });
		const every = Math.max(1, Math.ceil(YEAR_LABEL_W / (((width - shore) * 12) / months)));
		return out.map((m, i) => ({ ...m, shown: i % every === 0 }));
	});
	const soundings = $derived(
		[24, 48, 72, 96]
			.filter((m) => m < months)
			.map((m) => ({ m, x: x(m), y: y(path.central[m]!), value: path.central[m]! }))
	);
	const parallels = $derived.by(() => {
		const span = bounds.high - bounds.low;
		const step = [1_000, 2_000, 5_000, 10_000, 20_000, 50_000, 100_000, 200_000, 500_000, 1_000_000].find((s) => span / s <= 4) ?? 2_000_000;
		const out: number[] = [];
		for (let v = Math.ceil(bounds.low / step) * step; v < bounds.high; v += step) out.push(v || 0);
		return out;
	});

	let hover = $state<number | null>(null);
	let plot = $state<SVGSVGElement | null>(null);
	function read(e: PointerEvent) {
		if (!plot || routeShown < 1) return;
		const box = plot.getBoundingClientRect();
		const at = ((e.clientX - box.left) / box.width) * width;
		hover = at <= shore ? null : Math.max(1, Math.min(months, Math.round(((at - shore) / (width - shore)) * months)));
	}
	const read_at = $derived.by(() => {
		if (hover === null) return null;
		const index = (month - 1 + hover) % 12;
		return { x: x(hover), y: y(path.central[hover]!), date: `${SHORT_MONTHS[index]} ${year + Math.floor((month - 1 + hover) / 12)}`, central: path.central[hover]!, low: path.low[hover]!, high: path.high[hover]!, left: x(hover) > width - 190 };
	});
	const end = $derived({ x: x(months), y: y(path.central[months]!) });
	const start = $derived({ x: x(0), y: y(path.central[0]!) });
</script>

<div class="chart" bind:clientWidth={width}>
	<svg bind:this={plot} viewBox="0 0 {width} {H}" {width} height={H} role="img" aria-label="Patrimoine net : les douze derniers mois, puis la trajectoire sur dix ans" onpointermove={read} onpointerleave={() => (hover = null)}>
		<defs>
			<clipPath id="{uid}-water"><rect x={shore - 6} y="0" width={Math.max(0, reach - shore + 6)} height={H} /></clipPath>
			<clipPath id="{uid}-land"><path d="{coast} L0,{H} L0,0 Z" /></clipPath>
			<pattern id="{uid}-sand" width="7" height="7" patternUnits="userSpaceOnUse"><circle cx="1.5" cy="1.5" r="0.7" class="grain" /></pattern>
		</defs>

		<path d="{coast} L0,{H} L0,0 Z" class="land" />
		<path d="{coast} L0,{H} L0,0 Z" fill="url(#{uid}-sand)" />
		<path d={coast} class="coast" />
		<path d={coast} class="coast-echo" transform="translate(5 0)" />

		{#each parallels as v (v)}
			<line x1={shore + 12} x2={width} y1={n(y(v))} y2={n(y(v))} class="grid" />
			<text x={width - 4} y={n(y(v)) - 4} class="scale" text-anchor="end">{money(v)}</text>
		{/each}
		{#each meridians as m (m.label)}
			<line x1={n(m.x)} x2={n(m.x)} y1={TOP - 8} y2={H - BOTTOM + 6} class="grid" />
			{#if m.shown}<text x={n(m.x)} y={TOP - 13} class="scale" text-anchor="middle">{m.label}</text>{/if}
		{/each}
		<text x={shore / 2} y={TOP - 13} class="scale" text-anchor="middle">{shore < 90 ? '12 mois' : '12 derniers mois'}</text>

		<g clip-path="url(#{uid}-water)">
			<path d={shallows} class="shallows" />
			<path d={line(path.high)} class="isobath" />
			<path d={line(path.low)} class="isobath" />
			<path d={idleLine} class="idle" />
			<path d={route} class="route" />
		</g>

		<g clip-path="url(#{uid}-land)">
			<path d={roadPath} class="road" pathLength="1" style="stroke-dasharray: 1; stroke-dashoffset: {n(1 - roadShown)};" />
		</g>

		{#if roadShown >= 1}
			<circle cx={n(start.x)} cy={n(start.y)} r="9" class="fix-halo" />
			<circle cx={n(start.x)} cy={n(start.y)} r="4" class="fix" />
			<text x={n(start.x) + 12} y={n(start.y) + 20} class="note">aujourd’hui</text>
			<text x={n(start.x) + 12} y={n(start.y) + 37} class="sounding">{money(path.central[0]!)}</text>
		{/if}

		{#each soundings as s (s.m)}
			{#if reach >= s.x}
				<circle cx={n(s.x)} cy={n(s.y)} r="2.4" class="fix" />
				<text x={n(s.x)} y={n(s.y) + 21} class="sounding" text-anchor="middle">{money(s.value)}</text>
			{/if}
		{/each}

		{#if routeShown >= 1}
			<circle cx={n(end.x) - 5} cy={n(end.y)} r="9" class="mark-halo" />
			<circle cx={n(end.x) - 5} cy={n(end.y)} r="4.5" class="mark" />
		{/if}

		{#if read_at}
			<line x1={n(read_at.x)} x2={n(read_at.x)} y1={TOP - 8} y2={H - BOTTOM + 6} class="bearing" />
			<circle cx={n(read_at.x)} cy={n(read_at.y)} r="4.5" class="mark" />
		{/if}
	</svg>
	{#if read_at}
		<p class="reading" class:is-left={read_at.left} style="left: {n(read_at.x)}px; top: {Math.max(4, n(read_at.y) - 74)}px;">
			<span>{read_at.date}</span>
			<strong>{money(read_at.central)}</strong>
			<span>entre {money(read_at.low)} et {money(read_at.high)}</span>
		</p>
	{/if}
</div>

<style>
	.chart {
		position: relative;
	}
	svg {
		display: block;
		overflow: visible;
		touch-action: pan-y;
	}
	.land {
		fill: var(--land);
	}
	.grain {
		fill: color-mix(in srgb, var(--ink) 26%, transparent);
	}
	.coast {
		fill: none;
		stroke: var(--ink);
		stroke-width: 1.3;
	}
	.coast-echo {
		fill: none;
		stroke: color-mix(in srgb, var(--ink) 30%, transparent);
		stroke-width: 0.7;
	}
	.grid {
		stroke: color-mix(in srgb, var(--ink) 15%, transparent);
		stroke-width: 0.6;
	}
	.scale {
		font-size: 10px;
		fill: color-mix(in srgb, var(--ink) 62%, transparent);
		font-variant-numeric: tabular-nums;
	}
	.shallows {
		fill: var(--shallows);
	}
	.isobath {
		fill: none;
		stroke: var(--isobath);
		stroke-width: 0.9;
		stroke-dasharray: 1.5 3.5;
		stroke-linecap: round;
	}
	.idle {
		fill: none;
		stroke: color-mix(in srgb, var(--ink) 55%, transparent);
		stroke-width: 1;
		stroke-dasharray: 1 5;
		stroke-linecap: round;
	}
	.route {
		fill: none;
		stroke: var(--course);
		stroke-width: 2.2;
		stroke-dasharray: 9 5;
		stroke-linecap: round;
		stroke-linejoin: round;
	}
	.road {
		fill: none;
		stroke: var(--ink);
		stroke-width: 1.7;
		stroke-linejoin: round;
		stroke-linecap: round;
	}
	.fix {
		fill: var(--ink);
	}
	.fix-halo {
		fill: none;
		stroke: var(--ink);
		stroke-width: 1;
	}
	.mark {
		fill: var(--course);
	}
	.mark-halo {
		fill: none;
		stroke: var(--course);
		stroke-width: 1.2;
	}
	.note {
		font-size: 11px;
		fill: color-mix(in srgb, var(--ink) 72%, transparent);
	}
	.sounding {
		font-family: 'DM Serif Display', Georgia, serif;
		font-style: italic;
		font-size: 14px;
		fill: var(--ink);
		paint-order: stroke;
		stroke: var(--water);
		stroke-width: 4px;
		stroke-linejoin: round;
	}
	.bearing {
		stroke: var(--course);
		stroke-width: 0.9;
	}
	.reading {
		position: absolute;
		display: grid;
		gap: 1px;
		transform: translateX(10px);
		border: 1px solid var(--ink);
		padding: 5px 9px 6px;
		white-space: nowrap;
		font-size: 11px;
		line-height: 1.35;
		color: color-mix(in srgb, var(--ink) 75%, transparent);
		background-color: var(--water);
		pointer-events: none;
	}
	.reading.is-left {
		transform: translateX(calc(-100% - 10px));
	}
	.reading strong {
		font-family: 'DM Serif Display', Georgia, serif;
		font-style: italic;
		font-size: 19px;
		font-weight: 400;
		line-height: 1.15;
		color: var(--course);
	}
</style>
