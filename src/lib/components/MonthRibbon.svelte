<script lang="ts">
	import { sensitiveEUR, sensitiveEURCompact } from '$lib/format';
	import { cumulativeAt, dueTotal as dueOf, ribbonLastPast, ribbonReading, ribbonScale, ribbonSpent, ribbonStairs, type RibbonDay, type RibbonEntry } from '$lib/monthRibbon';
	import { cssBox, cssViewport } from '$lib/zoom';
	import { navigate } from '$lib/router.svelte';
	import { uiState } from '$lib/ui.svelte';

	/**
	 * « Fil du mois »: the month drawn on one chart, one slot per day. Days gone by carry a solid tick
	 * as tall as what was spent, a hatched tick the debits expected, a dot marks income (hollow when
	 * expected, « paie » on the expected pay day), a rule marks today. Above the ticks, this month's
	 * cumulative spending climbs as a staircase in ink over the previous month's as a faint ghost; the
	 * band between the two is tinted (gain when under, neutral when over). Hover or focus a day to read
	 * it in the head line (that day, cumulative, gap with the previous month at the same day) with its
	 * operations in a tooltip (← → move between days); `onday` tells the page which day is read. A click
	 * opens its operations, or the schedule for a day to come. Days gone by after the last bank
	 * operation carry a hatched strip on the baseline: no statement yet, not a day without spending.
	 */
	let {
		days,
		showLegend = true,
		cumulative = [],
		previous = null,
		previousName = '',
		pay = null,
		height = 120,
		onday
	}: {
		days: RibbonDay[];
		showLegend?: boolean;
		/** Cumulative spending of the month day by day (dailyCumulativeSpend); empty: no line. */
		cumulative?: readonly number[];
		/** The same series for the previous month, aligned on the day of the month; null without one. */
		previous?: readonly number[] | null;
		/** Name of the previous month (« octobre »), written at the end of its line. */
		previousName?: string;
		/** Next expected pay: its day is marked « paie ». */
		pay?: { date: string; label: string; amount: number } | null;
		/** Height of the plot in px. */
		height?: number;
		/** Day under the pointer or the focus (0-based), null when none. */
		onday?: (index: number | null) => void;
	} = $props();

	const scale = $derived(ribbonScale(days));
	const spentTotal = $derived(ribbonSpent(days));
	const dueTotal = $derived(days.reduce((s, d) => s + dueOf(d), 0));
	const todayIndex = $derived(days.findIndex((d) => d.today));
	const count = $derived(days.length);
	const lastIndex = $derived(ribbonLastPast(days));
	const hasLine = $derived(cumulative.length > 0 && lastIndex >= 0);
	const ghost = $derived(hasLine && previous && previous.length > 0 ? previous : null);
	const wholeMonth = $derived(todayIndex < 0 && lastIndex === count - 1);

	const LINE_SPAN = 0.7;
	const tickMax = $derived(Math.round(height * 0.3));
	const heightOf = (value: number): number => (value > 0 ? Math.max(3, Math.round((value / scale) * tickMax)) : 0);
	const spentHeight = (d: RibbonDay): number => (d.past ? heightOf(d.spent) : 0);
	const labelled = (d: RibbonDay, i: number): boolean => i === 0 || i === days.length - 1 || d.today || d.weekday === 0;

	const lineScale = $derived(Math.max(1, ...cumulative.slice(0, lastIndex + 1), ...(ghost ?? []).slice(0, count)));
	const share = (value: number): number => (Math.max(0, value) / lineScale) * LINE_SPAN;
	const pathOf = (points: [number, number][]): string => points.map(([x, v], k) => `${k === 0 ? 'M' : 'L'}${x},${(1 - share(v)).toFixed(4)}`).join('');
	const linePath = $derived(hasLine ? pathOf(ribbonStairs(cumulative, lastIndex + 1, wholeMonth ? count : undefined)) : '');
	const ghostPath = $derived(ghost ? pathOf(ribbonStairs(ghost, count, count)) : '');
	const bands = $derived.by(() => {
		let under = '';
		let over = '';
		if (!ghost) return { under, over };
		for (let i = 0; i <= lastIndex; i++) {
			const to = i < lastIndex ? i + 1.5 : wholeMonth ? count : i + 0.5;
			const a = share(cumulativeAt(cumulative, i) ?? 0);
			const b = share(cumulativeAt(ghost, i) ?? 0);
			if (to <= i + 0.5 || a === b) continue;
			const rect = `M${i + 0.5},${(1 - a).toFixed(4)}H${to}V${(1 - b).toFixed(4)}H${i + 0.5}Z`;
			if (a < b) under += rect;
			else over += rect;
		}
		return { under, over };
	});

	const endValue = $derived(hasLine ? (cumulativeAt(cumulative, lastIndex) ?? 0) : 0);
	const ghostEnd = $derived(ghost ? (cumulativeAt(ghost, count - 1) ?? 0) : 0);
	const at = (index: number): string => `${((index + 0.5) / Math.max(1, count)) * 100}%`;
	const up = (value: number): string => `${Math.round(share(value) * height * 10) / 10}px`;
	const endAlign = $derived(wholeMonth || lastIndex > count - 3 ? 'end' : lastIndex < 2 ? 'start' : 'middle');
	const endSpot = $derived(`${endAlign === 'end' ? 'right: 0' : `left: ${at(lastIndex)}`}; bottom: ${up(endValue)};`);
	const ghostLabel = $derived.by((): 'above' | 'below' | null => {
		if (!ghost) return null;
		if (lastIndex < count - 5) return 'above';
		const mine = share(endValue) * height;
		const theirs = share(ghostEnd) * height;
		if (theirs < mine) return theirs >= 18 ? 'below' : null;
		return theirs - mine >= 16 ? 'above' : null;
	});

	const longDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
	const shortDate = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
	const dayTitle = (d: RibbonDay): string => longDate.format(new Date(`${d.iso}T12:00:00`));
	const dayShort = (d: RibbonDay): string => shortDate.format(new Date(`${d.iso}T12:00:00`));

	let active = $state<number | null>(null);
	function show(i: number | null) {
		active = i;
		onday?.(i);
	}
	let focusIndex = $state(-1);
	const tabStop = $derived(focusIndex >= 0 ? focusIndex : todayIndex >= 0 ? todayIndex : 0);
	let slots: HTMLButtonElement[] = $state([]);
	const reading = $derived(active === null ? null : ribbonReading(days, hasLine ? cumulative : [], ghost, active));

	/**
	 * Keeps the day's list of operations beside its slot (right of it, left when the window ends),
	 * level with the top of the plot: the head line above and the day itself stay in view. The node
	 * moves to <body> so no tile clips it.
	 */
	function beside(node: HTMLElement, anchor: HTMLElement | undefined) {
		const GAP = 10;
		const MARGIN = 8;
		let target = anchor;
		document.body.appendChild(node);
		node.style.position = 'fixed';
		node.style.zIndex = '95';
		const place = () => {
			if (!target?.isConnected) return;
			const slot = cssBox(target.getBoundingClientRect());
			const view = cssViewport();
			const right = slot.right + GAP;
			const left = right + node.offsetWidth > view.width - MARGIN ? slot.left - GAP - node.offsetWidth : right;
			node.style.left = `${Math.round(Math.max(MARGIN, left))}px`;
			node.style.top = `${Math.round(Math.max(MARGIN, Math.min(slot.top, view.height - node.offsetHeight - MARGIN)))}px`;
		};
		place();
		window.addEventListener('scroll', place, true);
		window.addEventListener('resize', place);
		return {
			update(next: HTMLElement | undefined) {
				target = next;
				place();
			},
			destroy() {
				window.removeEventListener('scroll', place, true);
				window.removeEventListener('resize', place);
				node.remove();
			}
		};
	}

	function onKey(e: KeyboardEvent, i: number) {
		const to = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? days.length - 1 : null;
		if (to === null || to < 0 || to >= days.length) return;
		e.preventDefault();
		focusIndex = to;
		slots[to]?.focus();
	}

	function open(d: RibbonDay) {
		if (!d.past || (d.today && d.spent === 0 && d.due.length > 0)) return navigate('/echeancier');
		uiState.txFilter = { from: d.iso, to: d.iso };
		navigate('/transactions');
	}

	const dayTotal = (d: RibbonDay): string =>
		d.spent > 0 ? `${sensitiveEUR(d.spent)} dépensés` : d.refunded > 0 ? `${sensitiveEUR(d.refunded)} remboursés` : d.awaiting ? 'Pas encore de relevé' : 'Aucune dépense';
	const dayAhead = (d: RibbonDay): string => (d.due.length > 0 ? `${sensitiveEUR(dueOf(d))} à venir` : d.income.length > 0 || isPayDay(d) ? 'Revenu attendu' : 'Rien de prévu');
	const ofPrevious = $derived(/^[aeiouyhàâéèêîôû]/i.test(previousName) ? `d’${previousName}` : `de ${previousName}`);
	const signed = (value: number): string => `${value > 0 ? '+' : value < 0 ? '−' : ''}${sensitiveEUR(Math.abs(value))}`;

	/** The pay expected on a day the ribbon holds no income for (today, or a day the recurring credits do not name). */
	const payOn = (d: RibbonDay): RibbonEntry | null => (pay && pay.date === d.iso && d.income.length === 0 ? { label: pay.label, amount: pay.amount } : null);
	const isPayDay = (d: RibbonDay): boolean => !!pay && pay.date === d.iso;

	const aria = (d: RibbonDay, i: number): string => {
		const parts = [dayTitle(d)];
		if (d.past) parts.push(dayTotal(d).toLowerCase());
		if (d.due.length > 0) parts.push(`${sensitiveEUR(dueOf(d))} à venir`);
		if (d.income.length > 0) parts.push(`revenu${d.past ? '' : ' attendu'} : ${d.income.map((e) => e.label).join(', ')}`);
		if (isPayDay(d)) parts.push('jour de paie attendu');
		const r = ribbonReading(days, hasLine ? cumulative : [], ghost, i);
		if (r.cumulative !== null) parts.push(`cumul du mois ${sensitiveEUR(r.cumulative)}`);
		if (r.gap !== null && previousName) parts.push(`${sensitiveEUR(Math.abs(r.gap))} de ${r.gap <= 0 ? 'moins' : 'plus'} qu’au même jour ${ofPrevious}`);
		return parts.join(', ');
	};
</script>

<div class="ribbon-box">
	<div class="ribbon-head">
		<h2 class="label-xs">Fil du mois</h2>
		<div class="head-side">
			{#if showLegend}
				<p class="ribbon-legend meta-xs" class:away={active !== null}>
					<span><i class="sw sw-spent" aria-hidden="true"></i>{sensitiveEURCompact(spentTotal)} dépensés</span>
					{#if dueTotal > 0}<span><i class="sw sw-due" aria-hidden="true"></i>{sensitiveEURCompact(dueTotal)} à venir</span>{/if}
					<span><i class="sw sw-income" aria-hidden="true"></i>revenu</span>
				</p>
			{/if}
			<p class="readout meta-xs" aria-hidden="true">
				{#if active !== null && days[active] && reading}
					{@const d = days[active]}
					<span class="r-date">{dayShort(d)}{d.today ? ' · auj.' : ''}</span>
					<span class="r-day">{d.past ? dayTotal(d) : dayAhead(d)}{#if d.past && d.due.length > 0}{' · '}{sensitiveEUR(dueOf(d))} à venir{/if}</span>
					{#if reading.cumulative !== null}
						<span class="r-sum">cumul <b>{sensitiveEUR(reading.cumulative)}</b></span>
					{/if}
					{#if reading.gap !== null && previousName}
						<span class="r-gap" class:under={reading.gap < 0} class:over={reading.gap > 0} title="Écart avec le cumul {ofPrevious} au même jour">{signed(reading.gap)} vs {previousName}</span>
					{:else if reading.previous !== null && previousName}
						<span class="r-gap">{previousName} au même jour : {sensitiveEUR(reading.previous)}</span>
					{/if}
				{/if}
			</p>
		</div>
	</div>

	<div class="ribbon" style="--n: {count}; height: {height}px;" role="group" aria-label="Le mois jour par jour">
		{#each days as d, i (d.iso)}
			<button
				bind:this={slots[i]}
				type="button"
				class="slot"
				class:weekend={d.weekday >= 5}
				class:past={d.past}
				class:today={d.today}
				class:awaiting={d.awaiting}
				tabindex={i === tabStop ? 0 : -1}
				aria-label={aria(d, i)}
				onmouseenter={() => show(i)}
				onmouseleave={() => show(null)}
				onfocus={() => {
					show(i);
					focusIndex = i;
				}}
				onblur={() => show(null)}
				onkeydown={(e) => onKey(e, i)}
				onclick={() => open(d)}
			>
				{#if d.income.length > 0 || isPayDay(d)}
					<span class="income" class:expected={!d.past || d.income.length === 0} aria-hidden="true"></span>
					{#if isPayDay(d)}<span class="pay-label" class:left={i > count - 4} aria-hidden="true">paie</span>{/if}
				{/if}
				{#if spentHeight(d) > 0}<span class="tick" style="height: {spentHeight(d)}px;" aria-hidden="true"></span>{/if}
				{#if d.due.length > 0}<span class="tick due" style="height: {heightOf(dueOf(d))}px; bottom: {spentHeight(d)}px;" aria-hidden="true"></span>{/if}
				<span class="day" class:shown={labelled(d, i)} class:edge={i === 0 || i === days.length - 1} class:now={d.today} aria-hidden="true">{d.today ? 'auj.' : d.day}</span>
			</button>
		{/each}

		{#if hasLine}
			<svg class="lines" viewBox="0 0 {count} 1" preserveAspectRatio="none" aria-hidden="true">
				{#if bands.under}<path class="band under" d={bands.under} />{/if}
				{#if bands.over}<path class="band over" d={bands.over} />{/if}
				{#if ghostPath}<path class="line ghost" d={ghostPath} />{/if}
				<path class="line" d={linePath} />
			</svg>
			<div class="marks" aria-hidden="true">
				{#if ghost && ghostLabel}
					<span class="end-label ghost-label {ghostLabel}" style="bottom: {up(ghostEnd)};">{previousName} <span class="tabular">{sensitiveEURCompact(ghostEnd)}</span></span>
				{/if}
				{#if !wholeMonth}<span class="dot" style="left: {at(lastIndex)}; bottom: {up(endValue)};"></span>{/if}
				<span class="end-label mine {endAlign}" style={endSpot}><span class="tabular">{sensitiveEURCompact(endValue)}</span></span>
				{#if active !== null && reading}
					{#if reading.previous !== null}<span class="dot probe ghost-dot" style="left: {at(active)}; bottom: {up(reading.previous)};"></span>{/if}
					{#if reading.cumulative !== null}<span class="dot probe" style="left: {at(active)}; bottom: {up(reading.cumulative)};"></span>{/if}
				{/if}
			</div>
		{/if}

		{#if active !== null && days[active]}
			{@const d = days[active]}
			{@const entries = d.past ? d.spends : []}
			{@const refunds = d.past ? d.refunds : []}
			{@const expected = payOn(d)}
			{#if entries.length > 0 || refunds.length > 0 || d.due.length > 0 || d.income.length > 0 || expected}
				<div class="tip" role="tooltip" use:beside={slots[active]}>
					<p class="tip-date">{dayTitle(d)}{d.today ? ' · aujourd’hui' : ''}</p>
					<ul class="tip-list">
						{#each entries.slice(0, 4) as e, k (k)}
							<li><span class="tip-label">{e.label}</span><span class="tabular">−{sensitiveEUR(e.amount)}</span></li>
						{/each}
						{#if entries.length > 4}<li class="tip-more">+ {entries.length - 4} autre{entries.length - 4 > 1 ? 's' : ''}</li>{/if}
						{#each refunds.slice(0, 2) as e, k (k)}
							<li class="tip-refund"><span class="tip-label">{e.label}</span><span class="tabular">+{sensitiveEUR(e.amount)}</span></li>
						{/each}
						{#if refunds.length > 2}<li class="tip-more">+ {refunds.length - 2} remboursement{refunds.length - 2 > 1 ? 's' : ''}</li>{/if}
						{#each d.due.slice(0, 4) as e, k (k)}
							<li class="tip-due"><span class="tip-label">{e.label}{d.past ? ' (prévu)' : ''}</span><span class="tabular">−{sensitiveEUR(e.amount)}</span></li>
						{/each}
						{#if d.due.length > 4}<li class="tip-more">+ {d.due.length - 4} autre{d.due.length - 4 > 1 ? 's' : ''}</li>{/if}
						{#each d.income as e, k (k)}
							<li class="tip-income"><span class="tip-label">{e.label}{d.past ? '' : ' (attendu)'}</span><span class="tabular">+{sensitiveEUR(e.amount)}</span></li>
						{/each}
						{#if expected}
							<li class="tip-income"><span class="tip-label">{expected.label} (attendu)</span><span class="tabular">+{sensitiveEUR(expected.amount)}</span></li>
						{/if}
					</ul>
				</div>
			{/if}
		{/if}
	</div>
</div>

<style>
	.ribbon-box {
		container-type: inline-size;
	}

	.ribbon-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 12px;
		margin-bottom: 8px;
	}

	.ribbon-head h2 {
		flex: none;
	}

	/* Legend and day readout share one cell: the head keeps its height whichever shows */
	.head-side {
		display: grid;
		min-width: 0;
		justify-items: end;
	}

	.head-side > * {
		grid-area: 1 / 1;
	}

	.ribbon-legend {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 2px 12px;
	}

	.ribbon-legend.away {
		visibility: hidden;
	}

	.ribbon-legend span {
		display: inline-flex;
		align-items: center;
		gap: 5px;
	}

	.readout {
		display: flex;
		max-width: 100%;
		min-height: 1.35em;
		justify-content: flex-end;
		gap: 14px;
		overflow: hidden;
		white-space: nowrap;
		font-variant-numeric: tabular-nums;
	}

	.readout span {
		flex: none;
	}

	.r-date {
		font-weight: 600;
		color: var(--text);
	}

	.r-day {
		min-width: 17ch;
		text-align: right;
	}

	.r-sum {
		min-width: 15ch;
		text-align: right;
	}

	.r-sum b {
		font-weight: 600;
		color: var(--text);
	}

	.r-gap {
		min-width: 19ch;
		text-align: right;
	}

	.r-gap.under {
		color: var(--gain);
		font-weight: 600;
	}

	.r-gap.over {
		color: var(--text);
		font-weight: 600;
	}

	.sw {
		display: inline-block;
		width: 4px;
		height: 10px;
		border-radius: 1px;
	}

	.sw-spent {
		background: var(--chart-spend);
	}

	.sw-due {
		background: var(--chart-ahead);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 30%, transparent);
	}

	.sw-income {
		width: 6px;
		height: 6px;
		border-radius: 9999px;
		background: var(--chart-income);
	}

	.ribbon {
		position: relative;
		margin-bottom: 18px;
		display: grid;
		grid-template-columns: repeat(var(--n), minmax(0, 1fr));
		border-bottom: 1px solid var(--hairline);
	}

	.slot {
		position: relative;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: flex-end;
		padding: 0;
		cursor: pointer;
		border-radius: 3px 3px 0 0;
		outline-offset: -1px;
	}

	.slot.weekend {
		background: var(--chart-track);
	}

	/* No statement yet: a hatched strip on the baseline, not a column over the lines */
	.slot.awaiting::after {
		content: '';
		position: absolute;
		inset: auto 0 0;
		height: 4px;
		background: var(--chart-ahead);
		opacity: 0.55;
	}

	.slot:hover,
	.slot:focus-visible {
		background: color-mix(in srgb, var(--chart-focus) 9%, transparent);
	}

	.slot.today::before {
		content: '';
		position: absolute;
		top: 6px;
		bottom: 0;
		left: 50%;
		border-left: 1px dashed var(--chart-focus);
		opacity: 0.7;
	}

	.tick {
		position: absolute;
		bottom: 0;
		width: min(9px, 56%);
		border-radius: 2px 2px 0 0;
		background: var(--chart-spend);
	}

	.slot:hover .tick:not(.due),
	.slot:focus-visible .tick:not(.due) {
		background: var(--text);
	}

	.slot.today .tick:not(.due) {
		background: var(--chart-focus);
	}

	.tick.due {
		background: var(--chart-ahead);
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 30%, transparent);
	}

	.income {
		position: absolute;
		top: 4px;
		width: 7px;
		height: 7px;
		border-radius: 9999px;
		background: var(--chart-income);
	}

	.income.expected {
		background: var(--surface);
		box-shadow: inset 0 0 0 1.5px var(--chart-income);
	}

	.pay-label {
		position: absolute;
		top: 1px;
		left: calc(50% + 8px);
		font-size: 10px;
		font-weight: 600;
		line-height: 13px;
		color: var(--gain);
		white-space: nowrap;
	}

	.pay-label.left {
		left: auto;
		right: calc(50% + 8px);
	}

	.day {
		position: absolute;
		bottom: -17px;
		font-size: 10px;
		line-height: 1;
		color: var(--text-3);
		font-variant-numeric: tabular-nums;
		visibility: hidden;
		white-space: nowrap;
	}

	.day.shown {
		visibility: visible;
	}

	.slot.today .day {
		color: var(--chart-focus);
		font-weight: 600;
	}

	.lines,
	.marks {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}

	.lines {
		overflow: visible;
	}

	.line {
		fill: none;
		stroke: var(--text);
		stroke-width: 1.75;
		stroke-linejoin: round;
		stroke-linecap: round;
		vector-effect: non-scaling-stroke;
	}

	.line.ghost {
		stroke: color-mix(in srgb, var(--text) 30%, transparent);
		stroke-width: 1.25;
	}

	.band {
		shape-rendering: crispEdges;
	}

	.band.under {
		fill: color-mix(in srgb, var(--gain) 15%, transparent);
	}

	.band.over {
		fill: color-mix(in srgb, var(--text) 9%, transparent);
	}

	.dot {
		position: absolute;
		width: 7px;
		height: 7px;
		margin: 0 0 -3.5px -3.5px;
		border-radius: 9999px;
		background: var(--text);
		box-shadow: 0 0 0 2px var(--surface);
	}

	.dot.probe {
		background: var(--chart-focus);
	}

	.dot.ghost-dot {
		background: var(--surface);
		box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--text) 45%, transparent);
	}

	.end-label {
		position: absolute;
		padding: 0 3px;
		border-radius: 3px;
		font-size: 11px;
		line-height: 14px;
		white-space: nowrap;
		background: color-mix(in srgb, var(--surface) 82%, transparent);
	}

	.end-label.mine {
		margin-bottom: 7px;
		font-weight: 650;
		color: var(--text);
		transform: translateX(-50%);
	}

	.end-label.mine.start {
		transform: translateX(-6px);
	}

	.end-label.mine.end {
		transform: none;
	}

	.ghost-label {
		right: 0;
		font-size: 10.5px;
		color: var(--text-2);
	}

	.ghost-label.above {
		margin-bottom: 3px;
	}

	.ghost-label.below {
		margin-bottom: -17px;
	}

	.tip {
		width: 240px;
		padding: 10px 12px;
		border-radius: 10px;
		border: 1px solid var(--hairline);
		background: var(--surface);
		box-shadow: 0 10px 28px rgba(0, 0, 0, 0.16);
		font-size: 12px;
		pointer-events: none;
	}

	.tip-date {
		color: var(--text-3);
		font-size: 11px;
	}

	.tip-list {
		margin-top: 6px;
		padding-top: 6px;
		border-top: 1px solid var(--border-subtle);
		list-style: none;
	}

	.tip-list li {
		display: flex;
		justify-content: space-between;
		gap: 10px;
		padding: 1px 0;
		color: var(--text-2);
	}

	.tip-label {
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tip-income,
	.tip-refund {
		color: var(--gain) !important;
	}

	.tip-more {
		color: var(--text-3);
		font-size: 11px;
	}

	@container (max-width: 620px) {
		.r-day,
		.ghost-label {
			display: none;
		}

		.day.shown:not(.edge, .now) {
			visibility: hidden;
		}
	}

	@container (max-width: 420px) {
		.r-sum {
			display: none;
		}
	}
</style>
