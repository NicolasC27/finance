<script lang="ts">
	import { setBudget } from '$lib/budget.svelte';
	import { getCategory } from '$lib/categories';
	import { formatEUR } from '$lib/format';
	import { showToast } from '$lib/ui.svelte';
	import { KNOB_MIN, KNOB_STEP, knobMax, knobValue } from '$lib/islandActions';
	import type { CategoryId } from '$lib/types';

	/**
	 * Compact envelope slider of the Budget island (#232): the fill is what was spent, the knob the
	 * budget; the knob slides (grab within 14 px) and persists at most every 150 ms, the release
	 * offers « Annuler ». ← → move it by 10 €, ⇧ by 50 €.
	 */
	let { categoryId, budget, used, color }: { categoryId: CategoryId; budget: number; used: number; color: string } = $props();

	let track = $state<HTMLDivElement | null>(null);
	let dragging = $state(false);
	let dragValue = $state(0);
	let start = 0;
	let lastCommit = 0;

	const shown = $derived(dragging ? dragValue : budget);
	const max = $derived(knobMax(budget, used));
	const thumbPct = $derived((shown / max) * 100);
	const usedPct = $derived((Math.min(used, max) / max) * 100);
	const insidePct = $derived(Math.min(usedPct, thumbPct));
	const beyondPct = $derived(Math.max(0, usedPct - insidePct));
	const label = $derived(getCategory(categoryId).label);

	function valueAt(clientX: number): number {
		if (!track) return budget;
		const r = track.getBoundingClientRect();
		return knobValue((clientX - r.left) / r.width, max);
	}

	function onPointerDown(e: PointerEvent) {
		if (!track || (e.pointerType === 'mouse' && e.button !== 0)) return;
		const r = track.getBoundingClientRect();
		const thumbX = r.left + (thumbPct / 100) * r.width;
		if (Math.abs(e.clientX - thumbX) > 14) return;
		e.stopPropagation();
		try {
			track.setPointerCapture(e.pointerId);
		} catch {
		}
		dragging = true;
		start = budget;
		dragValue = budget;
	}

	function onPointerMove(e: PointerEvent) {
		if (!dragging) return;
		dragValue = valueAt(e.clientX);
		const now = Date.now();
		if (now - lastCommit >= 150) {
			lastCommit = now;
			setBudget(categoryId, dragValue);
		}
	}

	function onPointerUp(e: PointerEvent) {
		if (!dragging) return;
		dragging = false;
		if (track?.hasPointerCapture(e.pointerId)) track.releasePointerCapture(e.pointerId);
		setBudget(categoryId, dragValue);
		if (dragValue !== start) announce(start, dragValue);
	}

	function announce(before: number, after: number) {
		showToast(`${label} : ${formatEUR(before)} → ${formatEUR(after)}`, 'Annuler', () => setBudget(categoryId, before));
	}

	function onKeyDown(e: KeyboardEvent) {
		const delta = e.shiftKey ? 50 : KNOB_STEP;
		let next: number | null = null;
		if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = Math.min(budget + delta, max);
		if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = Math.max(budget - delta, KNOB_MIN);
		if (next === null) return;
		e.preventDefault();
		e.stopPropagation();
		setBudget(categoryId, next);
	}
</script>

<div
	bind:this={track}
	class="env-knob"
	class:dragging
	role="slider"
	tabindex="0"
	aria-label="Enveloppe {label}"
	aria-valuemin={KNOB_MIN}
	aria-valuemax={max}
	aria-valuenow={Math.round(shown)}
	aria-valuetext="{formatEUR(shown)}, dépensé {formatEUR(used)}"
	title="Enveloppe {formatEUR(shown)} · glisser le repère pour la changer, ← → ±10 €"
	data-no-pan
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
	onkeydown={onKeyDown}
>
	<div class="env-knob-track">
		<div class="env-knob-fill" style="width: {insidePct}%; background: {color};"></div>
		{#if beyondPct > 0.05}
			<div class="env-knob-beyond" style="left: {insidePct}%; width: {beyondPct}%;"></div>
		{/if}
	</div>
	<div class="env-knob-thumb" style="left: {thumbPct}%; background: {color};"></div>
</div>
