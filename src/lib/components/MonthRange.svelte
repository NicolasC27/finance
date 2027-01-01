<script lang="ts">
	import { formatMonth, sensitiveEUR } from '$lib/format';

	/**
	 * The months of a history as small signed bars, with a span picked on them: press and slide
	 * across to pick several months, press one to pick it alone. Arrow keys move along the months,
	 * Enter picks the focused one and Shift + arrows stretch the span from where it started.
	 * A tick marks each January; under the bars, month names when there is room for them, years alone
	 * otherwise.
	 */
	let {
		months,
		values,
		from,
		to,
		label = 'Mois affichés',
		onPick
	}: {
		months: readonly string[];
		/** Signed amount of each month (balance): drawn above or below the middle line. */
		values: readonly number[];
		from: number;
		to: number;
		label?: string;
		onPick: (from: number, to: number) => void;
	} = $props();

	const NAMED_FROM = 24;
	const monthName = new Intl.DateTimeFormat('fr-FR', { month: 'short' });

	let strip = $state<HTMLElement | null>(null);
	let width = $state(0);
	let anchor = $state<number | null>(null);
	let sweeping = $state(false);
	let cursor = $state<number | null>(null);
	const focusAt = $derived(Math.min(months.length - 1, cursor ?? to));
	const peak = $derived(Math.max(1, ...values.map((v) => Math.abs(v))));
	const named = $derived(months.length > 0 && width / months.length >= NAMED_FROM);
	const tick = (month: string) => (month.endsWith('-01') ? month.slice(0, 4) : named ? monthName.format(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)).replace('.', '') : '');
	const signed = (v: number) => `${v >= 0 ? '+' : '−'}${sensitiveEUR(Math.abs(v))}`;

	function indexAt(x: number): number {
		if (!strip) return 0;
		const box = strip.getBoundingClientRect();
		return Math.max(0, Math.min(months.length - 1, Math.floor(((x - box.left) / box.width) * months.length)));
	}
	function span(a: number, b: number) {
		onPick(Math.min(a, b), Math.max(a, b));
	}
	function press(e: PointerEvent) {
		if (e.button !== 0 || !strip) return;
		strip.setPointerCapture(e.pointerId);
		const i = indexAt(e.clientX);
		anchor = i;
		cursor = i;
		sweeping = true;
		span(i, i);
	}
	function slide(e: PointerEvent) {
		if (!sweeping || anchor === null) return;
		const i = indexAt(e.clientX);
		if (i === cursor) return;
		cursor = i;
		span(anchor, i);
	}
	function release() {
		sweeping = false;
	}
	function onKey(e: KeyboardEvent) {
		const step = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'Home' ? -months.length : e.key === 'End' ? months.length : 0;
		if (step) {
			e.preventDefault();
			const i = Math.max(0, Math.min(months.length - 1, focusAt + step));
			if (e.shiftKey) {
				anchor ??= focusAt;
				span(anchor, i);
			}
			cursor = i;
			(strip?.children[i] as HTMLElement | undefined)?.focus();
		} else if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			anchor = focusAt;
			span(focusAt, focusAt);
		}
	}
</script>

<div class="range" bind:clientWidth={width}>
<div class="months" class:is-sweeping={sweeping} bind:this={strip} role="toolbar" tabindex="-1" aria-label={label} onpointerdown={press} onpointermove={slide} onpointerup={release} onpointercancel={release} onkeydown={onKey}>
	{#each months as month, i (month)}
		{@const value = values[i] ?? 0}
		<button
			type="button"
			class="month"
			class:is-in={i >= from && i <= to}
			class:is-first={i === from}
			class:is-last={i === to}
			class:is-january={month.endsWith('-01') && i > 0}
			tabindex={i === focusAt ? 0 : -1}
			aria-pressed={i >= from && i <= to}
			aria-label="{formatMonth(month)}, {signed(value)}"
			title="{formatMonth(month)} : {signed(value)}"
			onfocus={() => (cursor = i)}
		>
			<i class:is-down={value < 0} style="height: {Math.max(1, Math.round((Math.abs(value) / peak) * 9))}px;"></i>
		</button>
	{/each}
</div>
<div class="axis" class:is-named={named} aria-hidden="true">
	{#each months as month, i (month)}<span class:is-in={i >= from && i <= to} class:is-year={month.endsWith('-01')}>{tick(month)}</span>{/each}
</div>
</div>

<style>
	.range {
		min-width: 0;
		flex: 1 1 0;
	}
	.months {
		position: relative;
		display: flex;
		height: 22px;
		cursor: ew-resize;
		touch-action: none;
		user-select: none;
		background-image: linear-gradient(var(--border), var(--border));
		background-position: 0 50%;
		background-repeat: no-repeat;
		background-size: 100% 1px;
	}
	.month {
		position: relative;
		min-width: 0;
		flex: 1 1 0;
		cursor: inherit;
		opacity: 0.38;
		transition: opacity 120ms ease, background-color 120ms ease;
	}
	.is-sweeping .month {
		transition: none;
	}
	.month.is-in {
		background-color: color-mix(in srgb, var(--accent) 11%, transparent);
		opacity: 1;
	}
	.month.is-first {
		border-top-left-radius: 4px;
		border-bottom-left-radius: 4px;
		box-shadow: inset 1px 0 0 color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.month.is-last {
		border-top-right-radius: 4px;
		border-bottom-right-radius: 4px;
		box-shadow: inset -1px 0 0 color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.month.is-first.is-last {
		box-shadow: inset 1px 0 0 color-mix(in srgb, var(--accent) 55%, transparent), inset -1px 0 0 color-mix(in srgb, var(--accent) 55%, transparent);
	}
	.month.is-january::before {
		position: absolute;
		top: 2px;
		bottom: 2px;
		left: 0;
		width: 1px;
		background-color: var(--text-2);
		opacity: 0.5;
		content: '';
	}
	.month:hover {
		opacity: 1;
	}
	.month:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -1px;
	}
	.month i {
		position: absolute;
		right: 22%;
		bottom: 50%;
		left: 22%;
		border-radius: 1px 1px 0 0;
		background-color: var(--gain);
	}
	.month i.is-down {
		top: 50%;
		bottom: auto;
		border-radius: 0 0 1px 1px;
		background-color: var(--amber);
	}
	.axis {
		display: flex;
		height: 13px;
		font-size: 10px;
		line-height: 13px;
		color: var(--text-secondary);
	}
	.axis span {
		min-width: 0;
		flex: 1 1 0;
		padding-left: 2px;
		white-space: nowrap;
		opacity: 0.8;
	}
	.axis.is-named span {
		padding-left: 0;
		text-align: center;
	}
	.axis span.is-year {
		font-weight: 600;
	}
	.axis span.is-in {
		color: var(--text);
		opacity: 1;
	}
	@media (prefers-reduced-motion: reduce) {
		.month {
			transition: none;
		}
	}
</style>
