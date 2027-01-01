<script lang="ts">
	import { placeLabels, RETIREMENT, type UnlockMark } from '$lib/availableOn';
	import { formatEUR, formatEURCompact, formatMonth } from '$lib/sensitiveFormat';

	/**
	 * The date cursor of the essential view, drawn as what it measures: a staircase of the money
	 * that can be reached, from today to the last unlock, with one step per unlock date. The curve
	 * is the control — press or drag anywhere on it to move the date, or use the arrow keys. While
	 * dragging, the cursor follows the pointer exactly and only the date snaps to the nearest month;
	 * it settles on that month when released. What
	 * lies before the cursor is filled, what lies after stays an outline. Retirement, which has no
	 * date, sits after a dashed stretch at the right end.
	 *
	 * Each unlock carries its « +N € », laid out once per width so that no two of them touch
	 * (`placeLabels`): the largest unlocks keep theirs, a crowded one shows it when the pointer or
	 * the cursor comes onto its mark. The drag reads nothing from that layout.
	 *
	 * `lit` lets the table point at a part of the drawing without moving the cursor: 'start' tints
	 * the level reachable from today (the band under the first tread), 'steps' lights the unlock
	 * marks. `onstep` says when the pointer rests on an unlock mark. Both only switch classes: the
	 * drag reads nothing from them.
	 */
	let {
		notches,
		values,
		marks,
		at = $bindable(0),
		lit = null,
		onstep
	}: {
		/** Month keys, today first; the last one is 'retraite' when some money waits for it. */
		notches: string[];
		/** Amount reachable at each notch. */
		values: number[];
		marks: UnlockMark[];
		at?: number;
		/** Part of the staircase to light from outside. */
		lit?: 'start' | 'steps' | null;
		/** The pointer came onto an unlock mark (true) or left it (false). */
		onstep?: (over: boolean) => void;
	} = $props();

	const uid = $props.id();
	const H = 44;
	const FLOOR = 30;
	const CEIL = 8;
	const MONTHS_WIDTH = 84;
	const RETIREMENT_X = 95;
	const TICK_GAP = 40;
	const LABEL_CHAR = 6.2;

	const last = $derived(notches.length - 1);
	const retires = $derived(notches[last] === RETIREMENT);
	const lastMonth = $derived(retires ? last - 1 : last);
	const index = $derived(Math.max(0, Math.min(at, last)));

	const xOf = (i: number) => (retires && i === last ? RETIREMENT_X : lastMonth === 0 ? 0 : (i / lastMonth) * (retires ? MONTHS_WIDTH : 100));
	const low = $derived(values[0] ?? 0);
	const high = $derived(Math.max(low, ...values));
	const yOf = (i: number) => (high === low ? FLOOR : FLOOR - (((values[i] ?? low) - low) / (high - low)) * (FLOOR - CEIL));
	const n = (v: number) => Math.round(v * 100) / 100;

	/** The staircase: solid over the months, dashed up to retirement, solid again after its step. */
	const shape = $derived.by(() => {
		let months = `M0,${n(yOf(0))}`;
		for (let i = 1; i <= lastMonth; i++) {
			months += ` H${n(xOf(i))}`;
			if (values[i] !== values[i - 1]) months += ` V${n(yOf(i))}`;
		}
		const edge = n(yOf(lastMonth));
		if (!retires) return { months: `${months} H100`, wait: '', after: '', area: `${months} H100 V${H} H0 Z` };
		const top = n(yOf(last));
		const from = n(xOf(lastMonth));
		return {
			months,
			wait: `M${from},${edge} H${RETIREMENT_X}`,
			after: `M${RETIREMENT_X},${edge} V${top} H100`,
			area: `${months} H${RETIREMENT_X} V${top} H100 V${H} H0 Z`
		};
	});

	/** Where the pointer is while dragging (percent of the width); null when the cursor rests on its notch. */
	let free = $state<number | null>(null);
	const cursorX = $derived(free ?? xOf(index));
	/** The step under the cursor: while dragging, the last notch the pointer has passed. */
	const under = $derived.by(() => {
		if (free === null) return index;
		let i = 0;
		while (i < last && xOf(i + 1) <= free) i++;
		return i;
	});
	let width = $state(600);
	/**
	 * Axis labels: today, each January, retirement — dropped when they would touch a neighbour or sit
	 * under the date of the cursor. That date slides inside the axis as the cursor crosses it (left
	 * edge on the cursor at the start, right edge at the end), so it never leaves the plot.
	 */
	const ticks = $derived.by(() => {
		const all = [{ x: 0, label: 'auj.' }, ...notches.flatMap((key, i) => (i > 0 && i <= lastMonth && key.endsWith('-01') ? [{ x: xOf(i), label: key.slice(0, 4) }] : [])), ...(retires ? [{ x: RETIREMENT_X, label: 'retraite' }] : [])];
		const px = (x: number) => (x / 100) * width;
		const kept: typeof all = [];
		for (const tick of all) {
			const previous = kept[kept.length - 1];
			if (previous && px(tick.x) - px(previous.x) < TICK_GAP) continue;
			kept.push(tick);
		}
		const end = all[all.length - 1]!;
		if (retires && kept[kept.length - 1] !== end) kept.splice(-1, 1, end);
		if (index === 0) return kept;
		const pill = text(index).length * LABEL_CHAR + 14;
		const from = px(cursorX) - (cursorX / 100) * pill;
		return kept.filter((tick) => px(tick.x) < from - TICK_GAP / 2 || px(tick.x) > from + pill + TICK_GAP / 2);
	});
	/** The « +N € » of each unlock: where it goes beside its mark (offsets from the mark), and whether it has the room to stay. */
	const labels = $derived.by(() => {
		const texts = marks.map((m) => `+${formatEURCompact(m.amount)}`);
		const point = (m: UnlockMark) => ({ x: (xOf(m.index) / 100) * width, y: yOf(m.index) });
		const spots = placeLabels(
			marks.map((m, k) => ({ ...point(m), floor: yOf(m.index - 1), width: Math.ceil(texts[k]!.length * LABEL_CHAR), weight: m.amount })),
			width
		);
		return marks.map((m, k) => ({ text: texts[k]!, dx: n(spots[k]!.left - point(m).x), dy: n(spots[k]!.top - point(m).y), shown: spots[k]!.shown, hides: spots[k]!.hides }));
	});
	/** Mark under the pointer: it only raises a label that had no room. */
	let hot = $state<number | null>(null);
	/** Labels put away while a crowded one is up, under the pointer or under the cursor. */
	const covered = $derived.by(() => {
		const up = hot ?? marks.findIndex((m) => m.index === index);
		return up >= 0 && labels[up] && !labels[up].shown ? labels[up].hides : [];
	});
	const text = (i: number) => (i === 0 ? 'aujourd’hui' : notches[i] === RETIREMENT ? 'retraite' : formatMonth(notches[i]!).toLowerCase());

	let plot = $state<HTMLElement | null>(null);
	let dragging = $state(false);
	let box: DOMRect | null = null;

	function nearest(percent: number): number {
		let best = 0;
		for (let i = 1; i <= last; i++) if (Math.abs(xOf(i) - percent) < Math.abs(xOf(best) - percent)) best = i;
		return best;
	}
	function seek(e: PointerEvent) {
		if (!box) return;
		const percent = Math.max(0, Math.min(100, ((e.clientX - box.left) / box.width) * 100));
		free = percent;
		const next = nearest(percent);
		if (next !== at) at = next;
	}
	function press(e: PointerEvent) {
		if (e.button !== 0 || !plot) return;
		plot.setPointerCapture(e.pointerId);
		box = plot.getBoundingClientRect();
		dragging = true;
		seek(e);
	}
	function release() {
		dragging = false;
		free = null;
		box = null;
	}
	function onKey(e: KeyboardEvent) {
		const moves: Record<string, number> = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, PageDown: index - 12, PageUp: index + 12, Home: 0, End: last };
		const next = moves[e.key];
		if (next === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
		e.preventDefault();
		at = Math.max(0, Math.min(last, next));
	}
</script>

<div class="hz" class:is-dragging={dragging} class:is-lit-start={lit === 'start'} class:is-lit-steps={lit === 'steps'} bind:clientWidth={width} data-we-horizon>
	<div
		class="hz-plot"
		bind:this={plot}
		role="slider"
		tabindex="0"
		aria-label="Date de disponibilité"
		aria-valuemin={0}
		aria-valuemax={last}
		aria-valuenow={index}
		aria-valuetext="{text(index)} : {formatEUR(values[index] ?? 0)}"
		onpointerdown={press}
		onpointermove={(e) => dragging && seek(e)}
		onpointerup={release}
		onpointercancel={release}
		onkeydown={onKey}
	>
		<svg viewBox="0 0 100 {H}" preserveAspectRatio="none" aria-hidden="true">
			<defs>
				<linearGradient id="{uid}-fill" x1="0" y1="0" x2="0" y2="1">
					<stop offset="0%" stop-color="var(--accent)" stop-opacity="0.34" />
					<stop offset="100%" stop-color="var(--accent)" stop-opacity="0.07" />
				</linearGradient>
				<clipPath id="{uid}-reached"><rect x="0" y="0" height={H} class="hz-clip" style="width: {n(cursorX)}px;" /></clipPath>
			</defs>
			<g class="hz-base">
				<rect x="0" y={n(yOf(0))} width="100" height={n(H - yOf(0))} />
				<path d="M0,{n(yOf(0))} H100" />
			</g>
			<g class="hz-ahead">
				<path d={shape.months} />
				{#if retires}<path d={shape.wait} class="hz-wait" /><path d={shape.after} />{/if}
			</g>
			<g clip-path="url(#{uid}-reached)" class="hz-reached">
				<path d={shape.area} style="fill: url(#{uid}-fill); stroke: none;" />
				<path d={shape.months} />
				{#if retires}<path d={shape.wait} class="hz-wait" /><path d={shape.after} />{/if}
			</g>
		</svg>
		{#each marks as m, k (m.index)}
			<span class="hz-step" role="presentation" onpointerenter={() => ((hot = k), onstep?.(true))} onpointerleave={() => ((hot = null), onstep?.(false))} class:is-reached={m.index <= under} class:is-quiet={!labels[k]?.shown} class:is-current={hot === null && m.index === index} class:is-covered={covered.includes(k)} style="left: {n(xOf(m.index))}%; top: {n((yOf(m.index) / H) * 100)}%;" title="{m.notch === RETIREMENT ? 'À la retraite' : formatMonth(m.notch)} : + {formatEUR(m.amount)} d’épargne salariale">
				<i></i><b class="tabular" style="left: {labels[k]?.dx ?? 0}px; top: {labels[k]?.dy ?? 0}px;">{labels[k]?.text}</b>
			</span>
		{/each}
		<span class="hz-cursor" style="left: {n(cursorX)}%;"><i style="top: {n((yOf(under) / H) * 100)}%;"></i></span>
	</div>
	<div class="hz-axis" aria-hidden="true">
		{#each ticks as tick (tick.label)}<span class="hz-tick" class:is-start={tick.x === 0} style="left: {n(tick.x)}%;">{tick.label}</span>{/each}
		{#if index > 0}<span class="hz-now" style="left: {n(cursorX)}%; transform: translateX(-{n(cursorX)}%);">{text(index)}</span>{/if}
	</div>
</div>

<style>
	.hz {
		position: relative;
		user-select: none;
	}
	.hz-plot {
		position: relative;
		height: 44px;
		cursor: ew-resize;
		border-bottom: 1px solid var(--hairline);
		border-radius: 3px 3px 0 0;
		touch-action: pan-y;
	}
	.hz-plot:focus-visible {
		outline: 1px solid var(--accent);
		outline-offset: 3px;
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}
	path {
		fill: none;
		stroke-width: 1.6;
		stroke-linejoin: round;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
	}
	.hz-ahead path {
		stroke: color-mix(in srgb, var(--text-2) 45%, transparent);
	}
	.hz-reached path {
		stroke: var(--accent);
	}
	path.hz-wait {
		stroke-dasharray: 2 5;
	}
	.hz-clip {
		transition: width 90ms ease-out;
	}
	.hz-base {
		opacity: 0;
		transition: opacity 120ms ease;
	}
	.hz-base rect {
		fill: var(--accent);
		fill-opacity: 0.16;
	}
	.hz-base path {
		stroke: var(--accent);
	}
	.is-lit-start .hz-base {
		opacity: 1;
	}
	.hz-step {
		position: absolute;
		pointer-events: none;
	}
	.hz-step i {
		position: absolute;
		left: -4px;
		top: -4px;
		width: 8px;
		height: 8px;
		border: 1.6px solid color-mix(in srgb, var(--text-2) 70%, transparent);
		border-radius: 9999px;
		background-color: var(--surface);
		pointer-events: auto;
		transition:
			border-color 140ms ease,
			background-color 140ms ease,
			box-shadow 140ms ease;
	}
	.hz-step i::after {
		content: '';
		position: absolute;
		inset: -7px;
	}
	.hz-step b {
		position: absolute;
		white-space: nowrap;
		font-size: 10px;
		font-weight: 500;
		line-height: 1;
		color: var(--text-2);
		transition:
			color 140ms ease,
			opacity 140ms ease;
	}
	.hz-step.is-quiet b {
		z-index: 1;
		margin: -3px -5px;
		border: 1px solid var(--border);
		border-radius: 4px;
		padding: 2px 4px;
		background-color: var(--surface);
		opacity: 0;
	}
	.hz-step.is-quiet i:hover + b,
	.hz-step.is-quiet.is-current b {
		opacity: 1;
	}
	.hz-step.is-covered b {
		opacity: 0;
	}
	.hz-step.is-reached i {
		border-color: var(--accent);
		background-color: var(--accent);
	}
	.hz-step.is-reached b,
	.is-lit-steps .hz-step b {
		color: var(--accent);
	}
	.is-lit-steps .hz-step i,
	.hz-step i:hover {
		border-color: var(--accent);
		background-color: var(--accent);
		box-shadow: 0 0 0 3px var(--accent-soft);
	}
	.is-dragging .hz-step i {
		pointer-events: none;
	}
	.hz-cursor {
		position: absolute;
		top: -3px;
		bottom: 0;
		width: 0;
		border-left: 1px solid var(--accent);
		pointer-events: none;
		transition: left 90ms ease-out;
	}
	.hz-cursor i {
		position: absolute;
		left: -6.5px;
		width: 12px;
		height: 12px;
		margin-top: -4.5px;
		border: 2px solid var(--surface);
		border-radius: 9999px;
		background-color: var(--accent);
		box-shadow: 0 0 0 1px var(--accent);
		transition: top 90ms ease-out;
	}
	.is-dragging .hz-cursor,
	.is-dragging .hz-cursor i,
	.is-dragging .hz-clip {
		transition: none;
	}
	.hz-axis {
		position: relative;
		height: 18px;
		font-size: 10px;
		line-height: 18px;
		color: var(--text-2);
	}
	.hz-tick {
		position: absolute;
		top: 0;
		transform: translateX(-50%);
		white-space: nowrap;
	}
	.hz-tick.is-start {
		transform: none;
	}
	.hz-now {
		position: absolute;
		top: 2px;
		border-radius: 9999px;
		padding: 0 7px;
		white-space: nowrap;
		font-weight: 500;
		line-height: 14px;
		background-color: var(--accent);
		color: var(--surface);
		transition:
			left 90ms ease-out,
			transform 90ms ease-out;
	}
	.is-dragging .hz-now {
		transition: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.hz-base,
		.hz-step b,
		.hz-clip,
		.hz-cursor,
		.hz-cursor i,
		.hz-now {
			transition: none;
		}
	}
</style>
