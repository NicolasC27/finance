<script lang="ts">
	import { normalizeSplit, type SavingsSplit } from '$lib/budgetReview';

	/**
	 * Where the monthly savings go, as one bar cut in three (savings account, shares, crypto) with
	 * two handles to drag. The first handle moves the border between the savings account and the
	 * shares, the second one the border between the shares and crypto; both move by steps of 5 %.
	 * Arrow keys do the same on a focused handle.
	 */
	let { split = $bindable() }: { split: SavingsSplit } = $props();

	const STEP = 5;
	const PARTS = [
		{ id: 'livret', label: 'Livret' },
		{ id: 'actions', label: 'Actions' },
		{ id: 'crypto', label: 'Crypto' }
	] as const;

	let bar = $state<HTMLElement | null>(null);
	let dragging = $state<0 | 1 | null>(null);
	const first = $derived(split.livret);
	const second = $derived(split.livret + split.actions);

	function move(handle: 0 | 1, to: number) {
		const at = Math.round(Math.max(0, Math.min(100, to)) / STEP) * STEP;
		split = handle === 0 ? normalizeSplit({ livret: 0, actions: second - Math.min(at, second), crypto: split.crypto }) : normalizeSplit({ livret: 0, actions: Math.max(at, first) - first, crypto: 100 - Math.max(at, first) });
	}
	function seek(e: PointerEvent) {
		if (dragging === null || !bar) return;
		const box = bar.getBoundingClientRect();
		move(dragging, ((e.clientX - box.left) / box.width) * 100);
	}
	function press(handle: 0 | 1, e: PointerEvent) {
		if (e.button !== 0) return;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		dragging = handle;
	}
	function onKey(handle: 0 | 1, e: KeyboardEvent) {
		const by = e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -STEP : e.key === 'ArrowRight' || e.key === 'ArrowUp' ? STEP : 0;
		if (!by) return;
		e.preventDefault();
		move(handle, (handle === 0 ? first : second) + by);
	}
</script>

<div class="split" bind:this={bar} class:is-dragging={dragging !== null}>
	{#each PARTS as part (part.id)}
		<div class="part {part.id}" class:is-empty={split[part.id] === 0} style="flex-basis: {split[part.id]}%;" aria-hidden="true">
			{#if split[part.id] >= 14}<span>{part.label} <b>{split[part.id]} %</b></span>{:else if split[part.id] > 0}<span><b>{split[part.id]}</b></span>{/if}
		</div>
	{/each}
	{#each [first, second] as at, i (i)}
		<button
			type="button"
			class="handle"
			style="left: {at}%;"
			role="slider"
			aria-label={i === 0 ? 'Part du livret' : 'Part du livret et des actions'}
			aria-valuemin={0}
			aria-valuemax={100}
			aria-valuenow={at}
			aria-valuetext="Livret {split.livret} %, actions {split.actions} %, crypto {split.crypto} %"
			onpointerdown={(e) => press(i as 0 | 1, e)}
			onpointermove={seek}
			onpointerup={() => (dragging = null)}
			onpointercancel={() => (dragging = null)}
			onkeydown={(e) => onKey(i as 0 | 1, e)}
		></button>
	{/each}
</div>

<style>
	.split {
		position: relative;
		display: flex;
		height: 30px;
		border: 1px solid var(--ink);
		user-select: none;
	}
	.part {
		display: flex;
		min-width: 0;
		align-items: center;
		overflow: hidden;
		padding-left: 9px;
		white-space: nowrap;
		font-size: 12px;
		color: var(--ink);
		transition: flex-basis 160ms ease-out;
	}
	.is-dragging .part {
		transition: none;
	}
	.part.is-empty {
		padding-left: 0;
	}
	.part b {
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.part.livret {
		background-color: var(--shallows);
	}
	.part.actions {
		background-image: repeating-linear-gradient(135deg, color-mix(in srgb, var(--ink) 16%, transparent) 0 1px, transparent 1px 6px);
	}
	.part.crypto {
		background-image: repeating-linear-gradient(45deg, color-mix(in srgb, var(--course) 55%, transparent) 0 1.5px, transparent 1.5px 5px);
	}
	.part span {
		padding: 1px 4px;
		background-color: color-mix(in srgb, var(--water) 82%, transparent);
	}
	.part.livret span {
		background-color: transparent;
		padding-left: 0;
	}
	.handle {
		position: absolute;
		top: -6px;
		bottom: -6px;
		width: 18px;
		margin-left: -9px;
		cursor: ew-resize;
		touch-action: none;
		transition: left 160ms ease-out;
	}
	.is-dragging .handle {
		transition: none;
	}
	.handle::before {
		position: absolute;
		top: 0;
		bottom: 0;
		left: 7px;
		width: 4px;
		border: 1px solid var(--ink);
		background-color: var(--water);
		content: '';
	}
	.handle:hover::before,
	.handle:focus-visible::before {
		background-color: var(--course);
		border-color: var(--course);
	}
	.handle:focus-visible {
		outline: 2px solid var(--course);
		outline-offset: 1px;
	}
	@media (prefers-reduced-motion: reduce) {
		.part,
		.handle {
			transition: none;
		}
	}
</style>
