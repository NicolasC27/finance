<script lang="ts">
	import { formatEUR, formatMonth } from '$lib/format';
	import type { StripBar, StripPart } from '$lib/monthStrip';

	/**
	 * A bar per month (height = amount, empty months kept so gaps show) that picks months with the
	 * pointer: a drag selects a range (empty months included), a click a single month (`onRange(i, i)`,
	 * never for an empty one). Enter or Space on a focused bar does the same as a click. The bar state
	 * says what is selected (on, off or partial); a selection lights its columns, a drag shows its range
	 * as it goes, and each column carries the month's initial (January marks the year). A bar given
	 * `parts` is stacked in their colours under a neutral rest, full strength on the lit months and
	 * lighter on the others; pointing at a colour lights it in every month and fades the rest, so one
	 * category reads across the whole strip.
	 */

	let {
		bars,
		onRange,
		label,
		hint = 'glisse pour choisir la période',
		height = 36,
		format = formatEUR,
		countShort = 'op.',
		countLong = 'opérations',
		quiet = false
	}: {
		bars: StripBar[];
		onRange: (from: number, to: number) => void;
		label: string;
		hint?: string;
		height?: number;
		/** How a bar's total reads in its tooltip (euros by default). */
		format?: (n: number) => string;
		/** What a bar counts, short for the tooltip and long for screen readers. */
		countShort?: string;
		countLong?: string;
		/** Fewer marks: letters on lit months and Januaries only, no footer (the hint goes to the tooltip). */
		quiet?: boolean;
	} = $props();
	const share = (amount: number, total: number) => `${Math.round((amount / total) * 100)} %`;
	/** A bar's tooltip: the month, its count and its total, then its coloured parts, largest first, with their share. */
	function barTitle(bar: StripBar): string {
		const parts = [...(bar.parts ?? [])].sort((a, b) => b.amount - a.amount);
		const heading = `${formatMonth(bar.month)} · ${bar.count} ${countShort} · ${format(bar.total)}${bar.note ? ` · ${bar.note}` : ''}`;
		return [heading, ...parts.map((p) => `${p.label} ${format(p.amount)} · ${share(p.amount, bar.total)}`)].join('\n');
	}
	/** A colour's tooltip: the month and what this part weighs in it first, the bar's own tooltip as detail. */
	const partTitle = (bar: StripBar, part: StripPart) => `${formatMonth(bar.month)} · ${part.label} ${format(part.amount)} · ${share(part.amount, bar.total)}\n${barTitle(bar)}`;
	const restOf = (bar: StripBar) => Math.max(0, bar.total - (bar.parts ?? []).reduce((sum, p) => sum + p.amount, 0));

	let root = $state<HTMLElement | null>(null);
	let litPart: string | undefined;
	/**
	 * Lights one part in every month, or puts the strip back (`undefined`). The classes are set on the
	 * nodes, outside the reactive state, so a moving pointer re-renders nothing.
	 */
	function lightPart(id: string | undefined) {
		if (id === litPart || !root) return;
		litPart = id;
		root.classList.toggle('lighting', id !== undefined);
		for (const el of root.querySelectorAll<HTMLElement>('.seg-lit')) el.classList.remove('seg-lit');
		if (id === undefined) return;
		for (const el of root.querySelectorAll<HTMLElement>('[data-part]')) if (el.dataset.part === id) el.classList.add('seg-lit');
	}
	const hasDots = $derived(bars.some((b) => b.dot || b.peak));

	const max = $derived(Math.max(1, ...bars.map((b) => Math.max(b.total, b.ghost ?? 0))));
	/** Some months are off: the lit ones form a selection worth showing. */
	const selecting = $derived(bars.some((b) => b.state === 'off' && b.count > 0));
	const INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
	const initial = (month: string) => INITIALS[Number(month.slice(5, 7)) - 1] ?? '';
	let drag = $state<{ from: number; to: number } | null>(null);

	/** Month under the pointer while dragging (touch keeps the pointer on the first bar, so it is looked up by position). */
	function track(e: PointerEvent) {
		if (!drag) return;
		const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-i]');
		const i = el ? Number(el.dataset.i) : NaN;
		if (Number.isInteger(i) && i !== drag.to) drag = { ...drag, to: i };
	}

	function end() {
		if (!drag) return;
		const a = Math.min(drag.from, drag.to);
		const b = Math.max(drag.from, drag.to);
		drag = null;
		if (a === b && bars[a]!.count === 0) return;
		onRange(a, b);
	}
</script>

<svelte:window onpointerup={() => drag && end()} onpointercancel={() => (drag = null)} />

<div bind:this={root} class="select-none" role="group" aria-label={label} title={quiet ? hint : undefined}>
	<div
		class="flex items-end gap-px"
		style="height: {height}px;"
		role="presentation"
		onpointermove={track}
		onpointerover={(e) => lightPart(drag ? undefined : (e.target as HTMLElement).dataset?.part)}
		onpointerleave={() => lightPart(undefined)}
	>
		{#each bars as bar, i (bar.month)}
			{@const inDrag = drag !== null && i >= Math.min(drag.from, drag.to) && i <= Math.max(drag.from, drag.to)}
			<button
				type="button"
				class="bar"
				class:bar-off={bar.state === 'off'}
				class:bar-partial={bar.state === 'partial'}
				class:bar-drag={inDrag}
				class:bar-dim={drag !== null && !inDrag}
				class:bar-picked={selecting && bar.state !== 'off' && !drag}
				class:bar-year={bar.month.endsWith('-01') && i > 0}
				title={barTitle(bar)}
				aria-label="{formatMonth(bar.month)}, {bar.count} {countLong}, {format(bar.total)}"
				aria-pressed={bar.state !== 'off'}
				class:bar-empty={bar.count === 0}
				data-i={i}
				onpointerdown={(e) => {
					if (e.button !== 0) return;
					e.preventDefault();
					(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
					lightPart(undefined);
					drag = { from: i, to: i };
				}}
				onkeydown={(e) => {
					if ((e.key === 'Enter' || e.key === ' ') && bar.count > 0) {
						e.preventDefault();
						onRange(i, i);
					}
				}}
			>{#if bar.ghost && bar.state !== 'off'}<span class="ghost" style="bottom: {(bar.ghost / max) * 100}%;"></span>{/if}<span class="fill" class:stack={!!bar.parts?.length} style="height: {bar.total ? Math.max(12, (bar.total / max) * 100) : 4}%;">{#each bar.parts ?? [] as part (part.id)}<span class="seg" data-part={part.id} title={partTitle(bar, part)} style="flex-grow: {part.amount}; background-color: {part.color};"></span>{/each}{#if bar.parts?.length && restOf(bar) > 0}<span class="seg seg-rest" style="flex-grow: {restOf(bar)};"></span>{/if}</span></button>
		{/each}
	</div>
	<div class="flex gap-px" aria-hidden="true">
		{#each bars as bar, i (bar.month)}
			{@const inDrag = drag !== null && i >= Math.min(drag.from, drag.to) && i <= Math.max(drag.from, drag.to)}
			{@const shown = quiet ? bar.month.endsWith('-01') || inDrag || (bar.state !== 'off' && !drag) : bars.length <= 30 || bar.month.endsWith('-01')}
			<span class="letter" class:letter-on={inDrag || (selecting && bar.state !== 'off' && !drag)} class:letter-year={bar.month.endsWith('-01')}>
				{shown ? (bar.month.endsWith('-01') && bars.length > 12 ? `${initial(bar.month)}’${bar.month.slice(2, 4)}` : initial(bar.month)) : ''}
			</span>
		{/each}
	</div>
	{#if hasDots}
		<div class="flex gap-px" aria-hidden="true">
			{#each bars as bar (bar.month)}
				<span class="dot-cell">{#if bar.peak && bar.dot !== 'warn'}<span class="peak">⚡</span>{:else if bar.dot}<span class="dot" class:dot-warn={bar.dot === 'warn'}></span>{/if}</span>
			{/each}
		</div>
	{/if}
	{#if bars.length > 0 && !quiet}
		<div class="meta-xs flex justify-between gap-2">
			<span>{formatMonth(bars[0]!.month)}</span>
			<span class="hidden truncate sm:inline">{hint}</span>
			<span>{formatMonth(bars.at(-1)!.month)}</span>
		</div>
	{/if}
</div>

<style>
	.bar {
		position: relative;
		display: flex;
		flex: 1;
		align-items: flex-end;
		align-self: stretch;
		min-width: 3px;
		border-radius: 3px 3px 0 0;
		background-color: var(--chart-track);
		cursor: pointer;
		touch-action: none;
		transition: background-color 120ms ease;
	}

	.ghost {
		position: absolute;
		inset-inline: 0;
		height: 2px;
		margin-bottom: -1px;
		border-radius: 1px;
		background-color: color-mix(in srgb, var(--text) 55%, transparent);
		pointer-events: none;
		z-index: 1;
	}

	.peak {
		font-size: 7px;
		line-height: 6px;
	}

	.dot-cell {
		display: flex;
		flex: 1;
		justify-content: center;
		min-width: 3px;
		height: 6px;
	}

	.dot {
		width: 4px;
		height: 4px;
		border-radius: 50%;
		background-color: var(--accent);
	}

	.dot-warn {
		background-color: var(--amber);
	}

	.fill {
		width: 100%;
		border-radius: 2px 2px 0 0;
		background-color: var(--chart-spend);
		transition: opacity 120ms ease, background-color 120ms ease;
	}

	.bar-empty .fill {
		background-color: var(--border-subtle);
	}

	.bar-partial .fill {
		opacity: 0.55;
	}

	.fill.stack {
		display: flex;
		flex-direction: column-reverse;
		overflow: hidden;
		background-color: transparent;
	}

	.seg {
		flex: 0 0 0;
		min-height: 0;
		transition: opacity 120ms ease;
	}

	.seg-rest {
		background-color: var(--chart-spend-soft);
	}

	.bar-off .seg,
	.bar-dim .seg {
		opacity: 0.32;
	}

	.bar:hover:not(.bar-empty) .seg,
	.bar-drag .seg {
		opacity: 1;
	}

	:global(.lighting) .seg {
		opacity: 0.18;
	}

	:global(.lighting) .seg:global(.seg-lit) {
		opacity: 1;
	}

	@media (prefers-reduced-motion: reduce) {
		.seg {
			transition: none;
		}
	}

	.bar-off .fill:not(.stack) {
		background-color: var(--chart-spend-soft);
	}

	.bar-dim .fill {
		opacity: 1;
	}

	.bar-dim .fill:not(.stack) {
		background-color: var(--chart-spend-soft);
	}

	.bar-picked {
		background-color: color-mix(in srgb, var(--accent) 16%, transparent);
	}

	.bar-drag {
		background-color: color-mix(in srgb, var(--accent) 28%, transparent);
	}

	.bar-drag .fill {
		opacity: 1;
	}

	.bar-drag .fill:not(.stack) {
		background-color: var(--chart-focus);
	}

	.bar-year {
		box-shadow: inset 1px 0 0 color-mix(in srgb, var(--text) 25%, transparent);
	}

	.bar:hover:not(.bar-empty) .fill {
		opacity: 1;
	}

	.bar:hover:not(.bar-empty) .fill:not(.stack) {
		background-color: var(--chart-focus);
	}

	.bar:hover:not(.bar-empty):has(.stack) {
		background-color: color-mix(in srgb, var(--accent) 14%, transparent);
	}

	.letter {
		flex: 1;
		min-width: 3px;
		overflow: hidden;
		text-align: center;
		font-size: 9px;
		line-height: 12px;
		color: var(--text-muted, var(--text-secondary));
		white-space: nowrap;
	}

	.letter-on {
		color: var(--accent);
		font-weight: 600;
	}

	.letter-year {
		color: var(--text-secondary);
		font-weight: 600;
	}
</style>
