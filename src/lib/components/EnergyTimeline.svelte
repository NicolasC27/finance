<script module lang="ts">
	import { cssBox, cssViewport } from '$lib/zoom';
	import type { Use } from '$lib/energyUses';

	/** Estimated uses in colour (hot water, heating, cooking): tinted, so the solid ones read as measured (plugs, Miele); standby and the rest are greys already. */
	export const TINTED: ReadonlySet<Use> = new Set(['water', 'heating', 'cooking']);
	/** Opacity of a tinted use, in the bars and in their legend. */
	export const TINT_OPACITY = 0.55;

	/** One line of a month's tooltip; `key` paints the series square in front of it. */
	export interface TimelineTip {
		key: 'elec' | 'gas' | 'sub' | Use | null;
		label: string;
		value: string;
	}

	/** A month of the energy timeline: kWh (or euros) of each energy (null: no reading), a year before, one mark. */
	export interface TimelineMonth {
		month: string;
		elec: number | null;
		gas: number | null;
		/** The same month a year before; for a month not over, its read days a year before. */
		elecGhost?: number;
		gasGhost?: number;
		/** The month is not over (its bar hatched). */
		partial?: boolean;
		/** Mark under the month: debits checked, a gap to look at, the period's peak, a one-off amount. */
		mark?: 'ok' | 'warn' | 'peak' | 'oneOff';
		/** Electricity kWh by estimated use, bottom first (months with load curve). */
		elecUses?: { use: Use; kwh: number }[];
		/** Gas kWh by use, from the spine down (months with temperatures). */
		gasUses?: { use: Use; kwh: number }[];
		tip: TimelineTip[];
		/** Spoken name of the month with its figures. */
		label: string;
	}
</script>

<script lang="ts">
	import { untrack } from 'svelte';
	import { formatMonth } from '$lib/format';

	/**
	 * Energies on one month timeline: electricity rises above the spine (theme accent), gas hangs
	 * below it (ink) or rises alone when it is the only one, each half on its own scale (its top value
	 * printed at the edge), the month
	 * initials on the spine. A drag picks a range, a click one month; on the keyboard ← → move between
	 * months, Shift extends, Enter or Space picks. A tick across a lit column is the same month a year
	 * before (for the month not over, hatched, its read days a year before). Hover or focus shows the month's card above the plot (under it when the window has no
	 * room above), as does a month pointed elsewhere on the page (`peek`). With `uses`, each electricity
	 * bar is split by estimated use (months without load curve stay plain grey), each gas bar into
	 * heating and hot water + cooking.
	 */

	let {
		months,
		from,
		to,
		onRange,
		uses = false,
		peek = null,
		onPeek,
		unit = '',
		refLine = null,
		balance = null
	}: {
		months: TimelineMonth[];
		/** Printed after each half's top value (« € » when the months carry euros). */
		unit?: string;
		uses?: boolean;
		from: string;
		to: string;
		onRange: (from: number, to: number) => void;
		/** Month pointed elsewhere on the page (the debits): its column lights and its card shows. */
		peek?: string | null;
		/** Month under the pointer or the keyboard focus, null when none. */
		onPeek?: (month: string | null) => void;
		/** Level drawn dashed across the upper bars (the monthly instalment, in the bars' unit). */
		refLine?: number | null;
		/** Settlement building up per month (€, aligned on `months`), and the estimate it reaches at `endMonth`: a strip under the plot. */
		balance?: { values: (number | null)[]; end: number | null; endMonth: string | null } | null;
	} = $props();

	const hasElec = $derived(months.some((m) => m.elec !== null));
	const hasGas = $derived(months.some((m) => m.gas !== null));
	const elecMax = $derived(Math.max(1, refLine ?? 0, ...months.map((m) => Math.max(m.elec ?? 0, m.elecGhost ?? 0))));
	const gasMax = $derived(Math.max(1, refLine ?? 0, ...months.map((m) => Math.max(m.gas ?? 0, m.gasGhost ?? 0))));
	/** Gas alone rises above the spine as electricity does; with both, it hangs below. */
	const gasUp = $derived(hasGas && !hasElec);
	const hasUp = $derived(hasElec || gasUp);
	const upMax = $derived(gasUp ? gasMax : elecMax);
	const up = (m: TimelineMonth) => (gasUp ? { value: m.gas, ghost: m.gasGhost, uses: m.gasUses } : { value: m.elec, ghost: m.elecGhost, uses: m.elecUses });
	/** Left gutter holding each half's top value (px, as in the CSS). */
	const SCALE_GUTTER = 26;
	const INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
	const initial = (month: string) => INITIALS[Number(month.slice(5, 7)) - 1] ?? '';
	const STRIP_H = 30;
	/** The settlement strip: one point per month under its column, the estimate at its due month (dashed). */
	const strip = $derived.by(() => {
		if (!balance || width < 80) return null;
		const n = months.length;
		const gap = n > 40 ? 1 : 2;
		const colW = (width - SCALE_GUTTER - gap * (n - 1)) / n;
		const cx = (i: number) => SCALE_GUTTER + i * (colW + gap) + colW / 2;
		const pts = balance.values.flatMap((v, i) => (v === null ? [] : [{ i, v }]));
		if (!pts.length) return null;
		const all = [0, ...pts.map((p) => p.v), balance.end ?? 0];
		const lo = Math.min(...all);
		const hi = Math.max(...all);
		const y = (v: number) => STRIP_H - 4 - ((v - lo) / Math.max(1, hi - lo)) * (STRIP_H - 12);
		const zero = y(0);
		const dots = pts.map((p) => ({ x: cx(p.i), y: y(p.v) }));
		const path = dots.map((d, k) => `${k ? 'L' : 'M'}${d.x.toFixed(1)},${d.y.toFixed(1)}`).join('');
		const last = dots.at(-1)!;
		const endAt = balance.endMonth ? months.findIndex((m) => m.month === balance.endMonth) : -1;
		const endValue = balance.end ?? pts.at(-1)!.v;
		const endX = endAt >= 0 ? cx(endAt) : width - 4;
		const tail = balance.end !== null && endX > last.x + 1 ? `M${last.x.toFixed(1)},${last.y.toFixed(1)}L${endX.toFixed(1)},${y(endValue).toFixed(1)}` : '';
		const euros = `${Math.round(Math.abs(endValue)).toLocaleString('fr-FR')} €`;
		const endText = Math.abs(endValue) < 1 ? 'régul. ≈ 0 €' : endValue > 0 ? `≈ ${euros} à payer` : `≈ ${euros} rendus`;
		return { zero, path, tail, dots, endY: y(endValue), endValue, endText };
	});
	const isEmpty = (m: TimelineMonth) => m.elec === null && m.gas === null;
	const lit = (m: TimelineMonth) => m.month >= from && m.month <= to;
	const compact = (n: number) => (n >= 1000 ? `${(n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k` : String(Math.round(n)));

	let drag = $state<{ from: number; to: number } | null>(null);
	let hover = $state<number | null>(null);
	let focusAt = $state<number | null>(null);
	let width = $state(0);
	let plot = $state<HTMLDivElement | null>(null);
	const selecting = $derived(months.some((x) => !lit(x) && !isEmpty(x)));
	/** Columns too narrow for a letter each: only lit months and Januaries keep theirs. */
	const sparse = $derived(width > 0 && (width - SCALE_GUTTER) / Math.max(1, months.length) < 11);
	const firstLit = $derived(Math.max(0, months.findIndex(lit)));
	const tabStop = $derived(focusAt ?? firstLit);
	const inDrag = (i: number) => drag !== null && i >= Math.min(drag.from, drag.to) && i <= Math.max(drag.from, drag.to);
	const on = (i: number) => (drag ? inDrag(i) : lit(months[i]!));
	const peekAt = $derived(peek ? months.findIndex((m) => m.month === peek) : -1);
	const active = $derived(hover ?? (peekAt >= 0 ? peekAt : null));
	const shown = $derived(active !== null && !drag ? months[active] : undefined);
	let tipEl = $state<HTMLDivElement | null>(null);
	let tipAt = $state<{ left: number; top: number } | null>(null);
	/** Bumped on any scroll: the fixed card follows its column, the pointer card closes. */
	let scrolled = $state(0);
	$effect(() => {
		const onScroll = () => {
			hover = null;
			scrolled++;
		};
		window.addEventListener('scroll', onScroll, { capture: true, passive: true });
		return () => window.removeEventListener('scroll', onScroll, { capture: true });
	});
	/**
	 * The card sits on the window (fixed) above its column, or under the plot when the window has no
	 * room above: a tile clips nothing and the page never scrolls for it.
	 */
	$effect(() => {
		void scrolled;
		if (!shown || active === null || !tipEl || !plot) {
			tipAt = null;
			return;
		}
		const col = plot.querySelector<HTMLElement>(`[data-month-i="${active}"]`);
		if (!col) return;
		const c = cssBox(col.getBoundingClientRect());
		const p = cssBox(plot.getBoundingClientRect());
		const view = cssViewport();
		if (p.bottom < 0 || p.top > view.height) {
			tipAt = null;
			return;
		}
		const w = tipEl.offsetWidth;
		const h = tipEl.offsetHeight;
		const left = Math.min(Math.max(8, (c.left + c.right) / 2 - w / 2), view.width - w - 8);
		let top = p.top - h - 6;
		if (top < 8) top = p.bottom + 6;
		if (top + h > view.height - 8) top = Math.max(8, view.height - h - 8);
		tipAt = { left, top };
	});

	$effect(() => {
		const i = hover;
		untrack(() => onPeek?.(i === null ? null : (months[i]?.month ?? null)));
	});

	/** Month under the pointer while dragging (touch keeps the pointer on the first column, so it is looked up by position). */
	function track(e: PointerEvent) {
		const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-month-i]');
		const i = el && plot?.contains(el) ? Number(el.dataset.monthI) : NaN;
		if (!Number.isInteger(i)) return;
		if (drag && i !== drag.to) drag = { ...drag, to: i };
		if (e.pointerType === 'mouse') hover = i;
	}

	function end() {
		if (!drag) return;
		const a = Math.min(drag.from, drag.to);
		const b = Math.max(drag.from, drag.to);
		drag = null;
		if (a === b && isEmpty(months[a]!)) return;
		onRange(a, b);
	}

	/**
	 * Keyboard focus moves along the months, Shift grows the period from its start, Enter or Space
	 * picks the focused month; after a click (no visible focus) ← → keep shifting the page's period.
	 */
	function onKey(e: KeyboardEvent, i: number) {
		if ((e.key === 'Enter' || e.key === ' ') && !isEmpty(months[i]!)) {
			e.preventDefault();
			onRange(i, i);
			return;
		}
		if (!(e.currentTarget as HTMLElement).matches(':focus-visible')) return;
		const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'Home' ? -months.length : e.key === 'End' ? months.length : 0;
		if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
		e.preventDefault();
		const next = Math.min(months.length - 1, Math.max(0, i + step));
		focusAt = next;
		hover = next;
		plot?.querySelector<HTMLElement>(`[data-month-i="${next}"]`)?.focus();
		if (e.shiftKey) {
			const start = months.findIndex(lit);
			if (start >= 0) onRange(Math.min(start, next), Math.max(start, next));
		}
	}
</script>

<svelte:window onpointerup={() => drag && end()} onpointercancel={() => (drag = null)} />

<div class="timeline select-none" bind:clientWidth={width}>
	{#if shown}
		<div class="tip" bind:this={tipEl} style={tipAt ? `left: ${tipAt.left}px; top: ${tipAt.top}px;` : 'visibility: hidden;'} role="presentation">
			<p class="tip-title">{formatMonth(shown.month)}</p>
			{#each shown.tip as row, k (k)}
				<p class="tip-row">
					<span class="tip-label">{#if row.key}<span class="key key-{row.key}"></span>{/if}{row.label}</span>
					<span class="tip-value tabular">{row.value}</span>
				</p>
			{/each}
		</div>
	{/if}
	<div
		bind:this={plot}
		class="plot"
		style="gap: {months.length > 40 ? 1 : 2}px;"
		role="group"
		aria-label="{hasElec && hasGas ? 'Électricité et gaz' : gasUp ? 'Gaz' : 'Électricité'} par mois : glisse ou clique pour choisir la période"
		onpointermove={track}
		onpointerleave={() => {
			if (!drag) hover = null;
		}}
	>
		<span class="scale scale-top tabular" aria-hidden="true" class:hidden={!hasUp}>{compact(upMax)}{unit ? ` ${unit}` : ''}</span>
		<span class="scale scale-bottom tabular" aria-hidden="true" class:hidden={!hasGas || gasUp}>{compact(gasMax)}{unit ? ` ${unit}` : ''}</span>
		{#each months as m, i (m.month)}
			<button
				type="button"
				class="col"
				class:col-on={on(i)}
				class:col-sel={on(i) && (drag !== null || selecting)}
				class:col-hover={active === i}
				class:col-empty={isEmpty(m)}
				class:col-year={m.month.endsWith('-01') && i > 0}
				data-month-i={i}
				tabindex={i === tabStop ? 0 : -1}
				aria-pressed={lit(m)}
				aria-label={m.label}
				onpointerdown={(e) => {
					if (e.button !== 0) return;
					e.preventDefault();
					(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
					drag = { from: i, to: i };
				}}
				onfocus={(e) => {
					focusAt = i;
					if ((e.currentTarget as HTMLElement).matches(':focus-visible')) hover = i;
				}}
				onblur={() => (hover = null)}
				onkeydown={(e) => onKey(e, i)}
			>
				{#if hasUp}
					{@const t = up(m)}
					<span class="half half-top">
						{#if t.ghost && lit(m)}<span class="ghost" style="bottom: {(t.ghost / upMax) * 100}%;"></span>{/if}
						{#if refLine}<span class="ref" style="bottom: {(refLine / upMax) * 100}%;"></span>{/if}
						<span class="bar {gasUp ? 'bar-gas' : 'bar-elec'}" class:bar-partial={m.partial} class:bar-stack={uses && t.uses} class:bar-plain={uses && !t.uses && !gasUp} style="height: {t.value ? Math.max(4, (t.value / upMax) * 100) : 0}%;">
							{#if uses && t.uses}
								{@const sum = t.uses.reduce((s, x) => s + x.kwh, 0) || 1}{#each t.uses as u (u.use)}<span class="stack-seg key-{u.use}" style="flex: {(u.kwh / sum) * 100} 0 0;{TINTED.has(u.use) ? ` opacity: ${TINT_OPACITY};` : ''}"></span>{/each}
							{/if}
						</span>
					</span>
				{/if}
				<span class="spine" class:spine-year={m.month.endsWith('-01')}>{sparse && !lit(m) && !m.month.endsWith('-01') ? '' : m.month.endsWith('-01') && months.length > 12 && !sparse ? `${initial(m.month)}’${m.month.slice(2, 4)}` : initial(m.month)}</span>
				{#if hasGas && !gasUp}
					<span class="half half-bottom">
						{#if m.gasGhost && lit(m)}<span class="ghost" style="top: {(m.gasGhost / gasMax) * 100}%;"></span>{/if}
						<span class="bar bar-gas" class:bar-partial={m.partial} class:bar-stack-down={uses && m.gasUses} style="height: {m.gas ? Math.max(4, (m.gas / gasMax) * 100) : 0}%;">
							{#if uses && m.gasUses}
								{@const sum = m.gasUses.reduce((s, x) => s + x.kwh, 0) || 1}{#each m.gasUses as u (u.use)}<span class="stack-seg key-{u.use}" style="flex: {(u.kwh / sum) * 100} 0 0;"></span>{/each}
							{/if}
						</span>
					</span>
				{/if}
				<span class="mark" aria-hidden="true">
					{#if m.mark === 'peak'}<span class="mark-peak">⚡</span>{:else if m.mark === 'oneOff'}<span class="mark-ring"></span>{:else if m.mark}<span class="mark-dot" class:mark-warn={m.mark === 'warn'}></span>{/if}
				</span>
			</button>
		{/each}
	</div>
	{#if strip}
		<svg class="balance" width={width} height={STRIP_H} role="img" aria-label="Régularisation en cours : {strip.endText}">
			<text x="0" y={strip.zero + 3} class="balance-label">régul.</text>
			<line x1={SCALE_GUTTER} x2={width} y1={strip.zero} y2={strip.zero} class="balance-zero" />
			<path d={strip.path} class="balance-line" />
			{#if strip.tail}<path d={strip.tail} class="balance-line balance-tail" />{/if}
			{#each strip.dots as d, k (k)}<circle cx={d.x} cy={d.y} r="1.6" class="balance-dot" />{/each}
			<text x={width - 2} y={strip.endY < strip.zero ? strip.endY - 3 : strip.endY + 9} text-anchor="end" class="balance-end" class:balance-pay={strip.endValue > 0} class:balance-back={strip.endValue < 0}>{strip.endText}</text>
		</svg>
	{/if}
</div>

<style>
	.timeline {
		position: relative;
		display: flex;
		flex: 1;
		flex-direction: column;
	}

	.plot {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 150px;
		padding-left: 26px;
	}

	.scale {
		position: absolute;
		left: 0;
		font-size: 9px;
		line-height: 1;
		color: var(--text-3);
	}

	.scale-top {
		top: 0;
	}

	.scale-bottom {
		bottom: 10px;
	}

	.col {
		display: flex;
		flex: 1;
		flex-direction: column;
		align-items: stretch;
		min-width: 2px;
		padding: 0;
		border-radius: 4px;
		cursor: pointer;
		touch-action: pan-y;
		transition: background-color var(--motion-fast) ease;
	}

	.col-sel {
		background-color: color-mix(in srgb, var(--accent) 7%, transparent);
	}

	.col-hover {
		background-color: color-mix(in srgb, var(--text) 6%, transparent);
	}

	.col-sel.col-hover {
		background-color: color-mix(in srgb, var(--accent) 13%, transparent);
	}

	.col-year {
		box-shadow: inset 1px 0 0 var(--border-subtle);
	}

	.half {
		position: relative;
		display: flex;
		justify-content: center;
	}

	.half-top {
		flex: 7 1 0;
		align-items: flex-end;
		min-height: 44px;
	}

	.half-bottom {
		flex: 5 1 0;
		align-items: flex-start;
		min-height: 32px;
	}

	.bar {
		width: min(72%, 18px);
		min-width: 2px;
		transition:
			height var(--motion-base) var(--ease-out),
			background-color var(--motion-fast) ease;
	}

	.bar-elec {
		border-radius: 3px 3px 1px 1px;
		background-color: color-mix(in srgb, var(--accent) 42%, transparent);
	}

	.bar-gas {
		border-radius: 1px 1px 3px 3px;
		background-color: color-mix(in srgb, var(--gas) 42%, transparent);
	}

	.half-top .bar-gas {
		border-radius: 3px 3px 1px 1px;
	}

	.col-on .bar-elec {
		background-color: var(--accent);
	}

	.col-on .bar-gas,
	.key-gas {
		background-color: var(--gas);
	}

	.bar-partial {
		background-image: repeating-linear-gradient(-45deg, transparent 0 3px, color-mix(in srgb, var(--surface) 45%, transparent) 3px 5px);
	}

	.ref {
		position: absolute;
		left: -1px;
		right: -1px;
		height: 0;
		border-top: 1px dashed color-mix(in srgb, var(--text) 45%, transparent);
		pointer-events: none;
		z-index: 1;
	}

	.balance {
		display: block;
		margin-top: 2px;
		overflow: visible;
	}

	.balance-label,
	.balance-end {
		font-size: 9px;
		fill: var(--text-3);
	}

	.balance-end {
		font-weight: 600;
		fill: var(--text-2);
	}

	.balance-pay {
		fill: var(--amber);
	}

	.balance-back {
		fill: var(--accent);
	}

	.balance-zero {
		stroke: var(--hairline);
	}

	.balance-line {
		fill: none;
		stroke: var(--text-2);
		stroke-width: 1.5;
		stroke-linejoin: round;
	}

	.balance-tail {
		stroke-dasharray: 3 3;
		opacity: 0.7;
	}

	.balance-dot {
		fill: var(--text-2);
	}

	.ghost {
		position: absolute;
		left: 50%;
		width: min(92%, 24px);
		height: 2px;
		margin-bottom: -1px;
		border-radius: 1px;
		transform: translateX(-50%);
		background-color: var(--text);
		opacity: 0.55;
		pointer-events: none;
		z-index: 1;
	}

	.half-bottom .ghost {
		margin: -1px 0 0;
	}

	.spine {
		height: 14px;
		overflow: hidden;
		border-top: 1px solid var(--hairline);
		font-size: 9px;
		line-height: 13px;
		text-align: center;
		white-space: nowrap;
		color: var(--text-3);
	}

	.col-on .spine {
		color: var(--text);
		font-weight: 600;
	}

	.spine-year {
		color: var(--text-2);
		font-weight: 600;
	}

	.mark {
		display: flex;
		align-items: center;
		justify-content: center;
		height: 9px;
	}

	.mark-dot {
		width: 4px;
		height: 4px;
		border-radius: 50%;
		background-color: var(--accent);
	}

	.mark-warn {
		background-color: var(--amber);
	}

	.mark-ring {
		width: 5px;
		height: 5px;
		border: 1px solid var(--text-2);
		border-radius: 50%;
	}

	.mark-peak {
		font-size: 8px;
		line-height: 1;
	}

	.col-empty {
		cursor: default;
	}

	.tip {
		position: fixed;
		top: 0;
		left: 0;
		z-index: 30;
		width: 248px;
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

	.tip-row {
		display: flex;
		justify-content: space-between;
		gap: 8px;
		line-height: 1.55;
	}

	.tip-label {
		display: inline-flex;
		flex: none;
		align-items: center;
		gap: 5px;
		white-space: nowrap;
		color: var(--text-2);
	}

	.tip-value {
		min-width: 0;
		text-align: right;
	}

	.key {
		display: inline-block;
		width: 8px;
		height: 8px;
		border-radius: 2px;
	}

	.key-elec {
		background-color: var(--accent);
	}

	.key-sub {
		border: 1px dashed var(--text-secondary);
		background-color: transparent;
	}

	.key-base {
		background-color: var(--use-base);
	}

	.key-water {
		background-color: var(--use-water);
	}

	.key-heating {
		background-color: var(--use-heating);
	}

	.key-washing {
		background-color: var(--use-measured-washing);
	}

	.key-cooking {
		background-color: var(--use-cooking);
	}

	.key-plugs {
		background-color: var(--use-measured-plugs);
	}

	.key-misc {
		background-color: var(--use-misc);
	}

	.bar-stack,
	.col-on .bar-stack {
		display: flex;
		flex-direction: column-reverse;
		overflow: hidden;
		background-color: transparent;
	}

	.bar-stack-down,
	.col-on .bar-stack-down {
		display: flex;
		flex-direction: column;
		overflow: hidden;
		background-color: transparent;
	}

	:global(html.light) .col-on .bar-stack-down {
		background-color: transparent;
	}

	.col:not(.col-on) .bar-stack-down {
		opacity: 0.4;
	}

	.stack-seg {
		min-height: 0;
	}

	.col:not(.col-on) .bar-stack {
		opacity: 0.4;
	}

	.bar-plain,
	.col-on .bar-plain {
		background-color: color-mix(in srgb, var(--text) 22%, transparent);
		opacity: 0.35;
	}


	@media (prefers-reduced-motion: reduce) {
		.bar,
		.col {
			transition: none;
		}
	}
</style>
