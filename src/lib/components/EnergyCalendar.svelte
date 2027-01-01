<script lang="ts">
	import { cssBox, cssViewport, toCss } from '$lib/zoom';
	import { addDays, type Reading } from '$lib/linky';
	import { BAND_WEEKS, rangeOutline, stepColor, stepOf, weekdayOf, type CalendarBand } from '$lib/energyCalendar';

	/**
	 * Consumption calendar: one band per year (52 weeks back from the latest reading, newest on top,
	 * each 364 days under the one above, so a column is the same week of every year; or a single
	 * contract or calendar year), columns = weeks, rows = Monday to Sunday, each read day filled on
	 * the energy's single-hue scale, days without reading as faint blanks. The selected period is outlined; beside each band, the mean of
	 * each weekday that year. Cells size from the room given (`fit`: the tile's height, else up to
	 * 12 px); bands that would get too thin leave, newest kept. Hover or keyboard focus (↑ ↓ a day,
	 * ← → a week) shows the day; a click or Enter picks it.
	 */

	let {
		bands,
		energy,
		top,
		bottom = 0,
		temps,
		from,
		to,
		fit = false,
		hasCurve,
		history,
		onPick
	}: {
		bands: CalendarBand[];
		energy: 'elec' | 'gas';
		/** kWh at the top of the colour scale (scaleTop). */
		top: number;
		/** kWh at the bottom of the colour scale (scaleBottom). */
		bottom?: number;
		temps: Record<string, number>;
		/** Selected period, ISO days (inclusive). */
		from: string;
		to: string;
		fit?: boolean;
		/** Whether a day has its half-hour curve (« Ta journée » can show it). */
		hasCurve: (day: string) => boolean;
		/** Every reading (Wh by day), for the same day a year before when the bands do not hold it. */
		history?: ReadonlyMap<string, number>;
		onPick: (day: string) => void;
	} = $props();

	const LEFT = 44;
	const RIGHT = 30;
	const HEAD = 12;
	const GAP = 6;
	const MIN_CELL = 4;
	const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const ROWS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
	const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];

	let width = $state(0);
	let height = $state(0);
	const cols = $derived(Math.max(BAND_WEEKS, ...bands.map((b) => b.weeks)));
	const cellW = $derived(Math.max(2, (width - LEFT - RIGHT) / cols));
	const rowsFor = (n: number) => (fit ? Math.min(cellW * (n === 1 ? 1.5 : 1), (height - HEAD - (n - 1) * GAP) / (7 * n)) : Math.min(cellW, 12));
	/** Bands that keep cells of MIN_CELL px or more (the newest always). */
	const shown = $derived.by(() => {
		let n = bands.length;
		while (n > 1 && rowsFor(n) < MIN_CELL) n--;
		return bands.slice(0, n);
	});
	const cellH = $derived(Math.max(2, rowsFor(Math.max(1, shown.length))));
	const pad = $derived(cellH >= 7 ? 1.5 : 1);
	const bandH = $derived(7 * cellH);
	const svgH = $derived(HEAD + shown.length * bandH + Math.max(0, shown.length - 1) * GAP);
	const bandY = (b: number) => HEAD + b * (bandH + GAP);
	const read = $derived(new Map(bands.flatMap((b) => b.cells.filter((c) => c.wh !== null).map((c) => [c.day, c.wh!] as const))));
	const profileMax = $derived(Math.max(0.001, ...shown.flatMap((b) => b.weekdays.filter((v): v is number => v !== null))));
	const yearLabel = (b: CalendarBand) => {
		const a = b.first.slice(0, 4);
		const z = addDays(b.end, -1).slice(0, 4);
		return a === z ? a : `${a.slice(2)}–${z.slice(2)}`;
	};
	const months = $derived.by(() => {
		const first = shown[0];
		if (!first) return [];
		const room = cellW * 4.3 >= 24;
		return first.cells.filter((c) => c.day.endsWith('-01') && c.col <= cols - 2).map((c) => ({ col: c.col, text: room ? MONTHS[Number(c.day.slice(5, 7)) - 1]! : MONTHS[Number(c.day.slice(5, 7)) - 1]!.slice(0, 1).toUpperCase() }));
	});
	const rowLabels = $derived(cellH >= 9 ? [0, 1, 2, 3, 4, 5, 6] : cellH * 3 >= 10 ? [0, 3, 6] : [0, 6]);
	const outlines = $derived(
		shown.map((b, i) => {
			const pts = rangeOutline(b, from, to);
			return pts ? `M${pts.map(([x, y]) => `${(LEFT + x * cellW - pad / 2).toFixed(1)},${(bandY(i) + y * cellH - pad / 2).toFixed(1)}`).join('L')}Z` : '';
		})
	);

	let hover = $state<string | null>(null);
	let focusDay = $state<string | null>(null);
	let focused = $state(false);
	const active = $derived(hover ?? (focused ? focusDay : null));
	const oldest = $derived(shown.at(-1)?.first ?? '');
	const newest = $derived(shown[0] ? (shown[0].cells.findLast((c) => c.wh !== null)?.day ?? addDays(shown[0].end, -1)) : '');

	/** Band, column and row of a shown day (null outside). */
	function place(day: string): { b: number; col: number; row: number } | null {
		for (let b = 0; b < shown.length; b++) {
			const band = shown[b]!;
			if (day < band.first || day >= band.end) continue;
			const i = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${band.start}T12:00:00Z`)) / 86_400_000);
			return { b, col: Math.floor(i / 7), row: i % 7 };
		}
		return null;
	}

	let svg = $state<SVGSVGElement | null>(null);
	function dayAt(e: MouseEvent): string | null {
		if (!svg) return null;
		const r = svg.getBoundingClientRect();
		const x = toCss(e.clientX - r.left) - LEFT;
		const y = toCss(e.clientY - r.top) - HEAD;
		if (x < 0 || y < 0) return null;
		const b = Math.floor(y / (bandH + GAP));
		const band = shown[b];
		const row = Math.floor((y - b * (bandH + GAP)) / cellH);
		const col = Math.floor(x / cellW);
		if (!band || row > 6 || col >= cols) return null;
		const day = addDays(band.start, col * 7 + row);
		return day >= band.first && day < band.end ? day : null;
	}

	function pick(day: string | null) {
		if (day && read.has(day)) onPick(day);
	}

	function onKey(e: KeyboardEvent) {
		if (e.altKey || e.ctrlKey || e.metaKey) return;
		const day = focusDay ?? newest;
		if (!day) return;
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			pick(day);
			return;
		}
		const step = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 }[e.key];
		if (!step) return;
		e.preventDefault();
		const next = addDays(day, step);
		focusDay = next < oldest ? day : next > newest ? newest : next;
		hover = null;
	}

	const tip = $derived.by(() => {
		if (!active) return null;
		const at = place(active);
		if (!at) return null;
		const wh = read.get(active);
		const yearAgo = addDays(active, -BAND_WEEKS * 7);
		const before = history?.get(yearAgo) ?? read.get(yearAgo);
		const t = temps[active];
		return { day: active, at, wh, before, t, curve: wh !== undefined && hasCurve(active) };
	});
	let tipEl = $state<HTMLDivElement | null>(null);
	let tipPos = $state<{ left: number; top: number } | null>(null);
	$effect(() => {
		if (!tip || !svg || !tipEl) {
			tipPos = null;
			return;
		}
		const r = cssBox(svg.getBoundingClientRect());
		const view = cssViewport();
		const cx = r.left + LEFT + (tip.at.col + 0.5) * cellW;
		const cy = r.top + bandY(tip.at.b) + tip.at.row * cellH;
		const w = tipEl.offsetWidth;
		const h = tipEl.offsetHeight;
		const left = Math.min(Math.max(8, cx - w / 2), view.width - w - 8);
		let topPx = cy - h - 8;
		if (topPx < 8) topPx = cy + cellH + 8;
		tipPos = { left, top: Math.min(topPx, view.height - h - 8) };
	});
	const kwhText = (wh: number) => `${(wh / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kWh`;
	const dateText = (day: string) => `${DAYS[weekdayOf(day)]} ${Number(day.slice(8))} ${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
	const spoken = $derived(tip ? `${dateText(tip.day)} : ${tip.wh !== undefined ? kwhText(tip.wh) : 'pas de relevé'}${tip.t !== undefined ? `, ${Math.round(tip.t)} °C dehors` : ''}` : '');
</script>

<div class="cal" class:cal-fit={fit} bind:clientWidth={width} bind:clientHeight={height}>
	{#if tip}
		<div class="tip" bind:this={tipEl} style={tipPos ? `left: ${tipPos.left}px; top: ${tipPos.top}px;` : 'visibility: hidden;'} role="presentation">
			<p class="tip-title">{dateText(tip.day)}</p>
			<p class="tip-row">
				<span class="tip-label"><span class="key" style="background-color: {stepColor(energy, 4)};"></span>{energy === 'elec' ? 'Électricité' : 'Gaz'}</span>
				<b class="tabular">{tip.wh !== undefined ? kwhText(tip.wh) : 'pas de relevé'}</b>
			</p>
			{#if tip.t !== undefined}
				<p class="tip-row"><span class="tip-label">Dehors</span><span class="tabular">{tip.t.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °C</span></p>
			{/if}
			{#if tip.before !== undefined}
				<p class="tip-row"><span class="tip-label">Même jour, un an avant</span><span class="tabular">{kwhText(tip.before)}</span></p>
			{/if}
			{#if tip.wh !== undefined}<p class="tip-hint">{tip.curve ? 'Clic : ce mois, et cette journée heure par heure' : 'Clic : ce mois'}</p>{/if}
		</div>
	{/if}
	{#if width > 0}
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<svg
			bind:this={svg}
			class="cal-svg"
			width={width}
			height={svgH}
			viewBox="0 0 {width} {svgH}"
			role="application"
			aria-roledescription="calendrier"
			aria-label="{energy === 'elec' ? 'Électricité' : 'Gaz'} jour par jour : flèches haut et bas pour un jour, gauche et droite pour une semaine, Entrée pour ouvrir le mois"
			tabindex="0"
			onpointermove={(e) => (hover = dayAt(e))}
			onpointerleave={() => (hover = null)}
			onclick={(e) => {
				const day = dayAt(e);
				if (day) focusDay = day;
				pick(day);
			}}
			onkeydown={onKey}
			onfocus={() => {
				focused = true;
				if (!focusDay || !place(focusDay)) focusDay = newest;
			}}
			onblur={() => (focused = false)}
		>
			{#each months as m (m.col)}
				<text class="month" x={LEFT + m.col * cellW} y={HEAD - 3}>{m.text}</text>
			{/each}
			{#each shown as band, b (band.start)}
				{@const y0 = bandY(b)}
				<text class="year" x="0" y={y0 + Math.min(cellH, 9) - 0.5}>{yearLabel(band)}</text>
				{#if b === 0}
					{#each rowLabels as r (r)}
						<text class="row" x={LEFT - 4} y={y0 + r * cellH + cellH / 2} dominant-baseline="central" text-anchor="end">{ROWS[r]}</text>
					{/each}
				{/if}
				{#each band.cells as c (c.day)}
					<rect class={c.wh === null ? 'blank' : undefined} x={LEFT + c.col * cellW} y={y0 + c.row * cellH} width={Math.max(1, cellW - pad)} height={Math.max(1, cellH - pad)} rx={cellH >= 7 ? 1.5 : 0.5} fill={c.wh === null ? undefined : stepColor(energy, stepOf(c.wh / 1000, top, bottom))} />
				{/each}
				{#if outlines[b]}<path class="period" d={outlines[b]} />{/if}
				{#each band.weekdays as v, r (r)}
					{#if v !== null}
						<rect class="profile" x={width - RIGHT + 6} y={y0 + r * cellH} width={Math.max(1, ((RIGHT - 8) * v) / profileMax)} height={Math.max(1, cellH - pad)} rx="0.5">
							<title>{DAYS[r]} : {v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kWh en moyenne ({yearLabel(band)})</title>
						</rect>
					{/if}
				{/each}
			{/each}
			{#if tip}
				<rect class="cursor" x={LEFT + tip.at.col * cellW - 0.75} y={bandY(tip.at.b) + tip.at.row * cellH - 0.75} width={cellW - pad + 1.5} height={cellH - pad + 1.5} rx="1.5" />
			{/if}
		</svg>
	{/if}
	<p class="sr-only" aria-live="polite">{focused ? spoken : ''}</p>
	{#if shown.length < bands.length}
		<p class="meta-xs cal-more" title="Agrandis le bloc pour voir les années plus anciennes">+{bands.length - shown.length} an{bands.length - shown.length > 1 ? 's' : ''}</p>
	{/if}
</div>

<style>
	.cal {
		position: relative;
		min-width: 0;
	}

	.cal-fit {
		flex: 1 1 0;
		min-height: 0;
		overflow: hidden;
	}

	.cal-svg {
		display: block;
		cursor: pointer;
		outline: none;
		border-radius: 4px;
	}

	.cal-svg:focus-visible {
		box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 45%, transparent);
	}

	.month,
	.year,
	.row {
		font-size: 9px;
		fill: var(--text-3);
		font-variant-numeric: tabular-nums;
	}

	.year {
		fill: var(--text-2);
		font-weight: 500;
	}

	.period {
		fill: none;
		stroke: var(--text);
		stroke-opacity: 0.55;
		stroke-width: 1.1;
		stroke-linejoin: round;
		pointer-events: none;
	}

	.blank {
		fill: color-mix(in oklab, var(--text) 5%, var(--surface));
	}

	.profile {
		fill: var(--text-3);
		opacity: 0.6;
	}

	.cursor {
		fill: none;
		stroke: var(--text);
		stroke-width: 1.5;
		pointer-events: none;
	}

	.cal-more {
		position: absolute;
		right: 0;
		bottom: 0;
	}

	.tip {
		position: fixed;
		top: 0;
		left: 0;
		z-index: 30;
		min-width: 190px;
		padding: 7px 9px;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		background-color: var(--surface);
		box-shadow: 0 6px 20px color-mix(in srgb, var(--text) 12%, transparent);
		font-size: 11px;
		pointer-events: none;
	}

	.tip-title {
		margin-bottom: 3px;
		font-weight: 600;
		color: var(--text);
	}

	.tip-title::first-letter {
		text-transform: uppercase;
	}

	.tip-row {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		line-height: 1.55;
	}

	.tip-row b {
		font-weight: 600;
		color: var(--text);
	}

	.tip-label {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		color: var(--text-2);
	}

	.tip-hint {
		margin-top: 3px;
		color: var(--text-3);
	}

	.key {
		display: inline-block;
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}
</style>
