<script lang="ts">
	import { signedAmount } from '$lib/data';
	import { formatEUR } from '$lib/sensitiveFormat';
	import { railMarks } from '$lib/dateRail';
	import { portal } from '$lib/actions/portal';
	import type { Transaction } from '$lib/types';

	/**
	 * Date rail of Transactions (#330, trial): the whole list sorted by date along the right edge, the
	 * months (the year at January) and the big spends as ticks, the rows of the page shown as a band. A
	 * click or a drag jumps to that row, whatever its page.
	 */
	let { rows, from, to, onJump }: { rows: readonly Transaction[]; from: number; to: number; onJump: (index: number) => void } = $props();

	const marks = $derived(railMarks(rows.map((t) => ({ date: t.booking_date, amount: signedAmount(t) }))));
	let rail = $state<HTMLDivElement | null>(null);
	let railHeight = $state(600);
	let dragging = false;
	let hoverIndex = $state<number | null>(null);
	const total = $derived(Math.max(1, rows.length));
	/** Month labels kept 16 px apart at least. */
	const labels = $derived.by(() => {
		let lastY = -Infinity;
		return marks.months.filter((m) => {
			const y = (m.index / total) * railHeight;
			if (y - lastY < 16) return false;
			lastY = y;
			return true;
		});
	});

	function indexAt(e: PointerEvent): number {
		const r = rail!.getBoundingClientRect();
		return Math.min(rows.length - 1, Math.max(0, Math.floor(((e.clientY - r.top) / r.height) * rows.length)));
	}
	function down(e: PointerEvent) {
		dragging = true;
		rail?.setPointerCapture(e.pointerId);
		onJump(indexAt(e));
	}
	function move(e: PointerEvent) {
		hoverIndex = indexAt(e);
		if (dragging) onJump(hoverIndex);
	}
	const hovered = $derived(hoverIndex !== null ? rows[hoverIndex] : undefined);
	const dayText = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));
</script>

<div
	bind:this={rail}
	bind:clientHeight={railHeight}
	use:portal
	class="date-rail hidden md:block"
	role="scrollbar"
	aria-orientation="vertical"
	aria-controls="tx-list"
	aria-valuemin={0}
	aria-valuemax={rows.length}
	aria-valuenow={from}
	aria-label="Barre des dates : clic pour aller à une date"
	tabindex="-1"
	onpointerdown={down}
	onpointermove={move}
	onpointerup={() => (dragging = false)}
	onpointerleave={() => (hoverIndex = null)}
	title={hovered ? `${dayText(hovered.booking_date)}\n${formatEUR(Math.abs(signedAmount(hovered)))}` : undefined}
>
	<span class="band" style="top: {(from / total) * 100}%; height: {Math.max(0.6, ((to - from) / total) * 100)}%;" aria-hidden="true"></span>
	{#each marks.big as b (b.index)}<span class="tick" style="top: {(b.index / total) * 100}%;" aria-hidden="true"></span>{/each}
	{#each labels as m (m.index)}
		<span class="month" class:year={m.year} style="top: {(m.index / total) * 100}%;" aria-hidden="true">{m.label}</span>
	{/each}
	{#if hoverIndex !== null}<span class="cursor" style="top: {(hoverIndex / total) * 100}%;" aria-hidden="true"></span>{/if}
</div>

<style>
	.date-rail {
		position: fixed;
		top: 7.5rem;
		right: 4px;
		bottom: 1.5rem;
		z-index: 20;
		width: 38px;
		border-radius: 8px;
		cursor: pointer;
		user-select: none;
		touch-action: none;
	}
	.date-rail:hover {
		background-color: color-mix(in srgb, var(--surface) 85%, transparent);
		box-shadow: var(--shadow-soft);
	}
	.band {
		position: absolute;
		right: 2px;
		width: 4px;
		border-radius: 999px;
		background-color: var(--accent);
		opacity: 0.55;
	}
	.tick {
		position: absolute;
		right: 2px;
		width: 10px;
		height: 1.5px;
		background-color: var(--chart-spend);
		opacity: 0.7;
	}
	.month {
		position: absolute;
		right: 12px;
		transform: translateY(-50%);
		font-size: 9.5px;
		line-height: 1;
		color: var(--text-secondary);
		white-space: nowrap;
	}
	.month.year {
		font-weight: 600;
		color: var(--text);
	}
	.cursor {
		position: absolute;
		left: 0;
		right: 0;
		height: 1px;
		background-color: var(--accent);
	}
</style>
