<script lang="ts">
	import { toCss } from '$lib/zoom';
	import { onDestroy } from 'svelte';
	import type { Transaction } from '$lib/types';
	import { txKey } from '$lib/categories';
	import { signedAmount } from '$lib/data';
	import { merchantLabel } from '$lib/merchant';
	import { formatDateShort, sensitiveEUR } from '$lib/format';
	import { contextActions, openContextMenu, portal } from '$lib/contextMenu.svelte';
	import { catOf } from '$lib/islands.svelte';
	import { DRAG_MIME, IDLE_PRESS, LONG_PRESS_MS, encodeDrag, pressDown, pressMove, pressTick, pressUp, targetAt, type PressState } from '$lib/islandActions';
	import { categoryMenu, dragState, moveToCategory, targetRects } from '$lib/islandActions.svelte';
	import MerchantMark from '../MerchantMark.svelte';

	/**
	 * Operation row of an island (#232): dragged onto an envelope row of the Budget island, it
	 * changes category. The mouse uses the browser's drag; a finger lifts the row after a long press
	 * and the drop is resolved from where it lands. Entrée or a right click lists the categories.
	 */
	let { tx }: { tx: Transaction } = $props();

	const amount = $derived(signedAmount(tx));
	const label = $derived(merchantLabel(tx.remittance_information));
	const categoryId = $derived(catOf(tx));
	const payload = $derived(() => ({ key: txKey(tx), categoryId, label }));

	let lifted = $state(false);
	let press: PressState = IDLE_PRESS;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let row: HTMLLIElement | null = null;

	const dragging = $derived(dragState.drag?.key === txKey(tx));

	/** Keeps the moves on the row; a pointer the browser does not track (synthetic events) is left alone. */
	function capture(el: Element | null, pointerId: number) {
		try {
			el?.setPointerCapture(pointerId);
		} catch {
		}
	}

	function onDragStart(e: DragEvent) {
		if (!e.dataTransfer) return;
		e.dataTransfer.setData(DRAG_MIME, encodeDrag(payload()));
		e.dataTransfer.effectAllowed = 'move';
		lifted = true;
	}

	function onDragEnd() {
		lifted = false;
	}

	/** A finger: the row lifts after the hold time (a slide before that is a scroll of the plane). */
	function onPointerDown(e: PointerEvent) {
		if (e.pointerType === 'mouse') return;
		press = pressDown(e.clientX, e.clientY, e.timeStamp);
		capture(row, e.pointerId);
		clearTimeout(timer);
		timer = setTimeout(() => {
			press = pressTick(press, press.at + LONG_PRESS_MS);
			if (press.phase === 'dragging') lift(press.x, press.y);
		}, LONG_PRESS_MS);
	}

	function lift(x: number, y: number) {
		dragState.drag = { ...payload(), x, y };
		dragState.over = targetAt(targetRects(), x, y);
	}

	function onPointerMove(e: PointerEvent) {
		if (press.phase === 'idle') return;
		const was = press.phase;
		press = pressMove(press, e.clientX, e.clientY, e.timeStamp);
		if (press.phase === 'idle') clearTimeout(timer);
		if (press.phase !== 'dragging') return;
		if (was !== 'dragging') lift(e.clientX, e.clientY);
		else {
			dragState.drag = { ...payload(), x: e.clientX, y: e.clientY };
			dragState.over = targetAt(targetRects(), e.clientX, e.clientY);
		}
	}

	function onPointerUp(e: PointerEvent) {
		clearTimeout(timer);
		if (row?.hasPointerCapture(e.pointerId)) row.releasePointerCapture(e.pointerId);
		if (press.phase === 'dragging' && dragState.over) moveToCategory(tx, dragState.over);
		press = pressUp();
		dragState.drag = null;
		dragState.over = null;
	}

	function onKeyDown(e: KeyboardEvent) {
		if (e.key !== 'Enter' && e.key !== ' ') return;
		e.preventDefault();
		e.stopPropagation();
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		openContextMenu(categoryMenu(tx), r.left + 28, r.bottom, true);
	}

	onDestroy(() => clearTimeout(timer));
</script>

<!-- A list row that is also a button: the drag handle of the operation and the trigger of its category menu -->
<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
<li
	bind:this={row}
	class="tx-row"
	class:lifted={lifted || dragging}
	role="button"
	aria-label="{label}, {sensitiveEUR(amount)} : glisser sur une enveloppe ou Entrée pour changer de catégorie"
	draggable="true"
	tabindex="0"
	data-no-pan
	title="Glisser sur une enveloppe pour changer de catégorie · Entrée : les catégories"
	use:contextActions={() => categoryMenu(tx)}
	ondragstart={onDragStart}
	ondragend={onDragEnd}
	onpointerdown={onPointerDown}
	onpointermove={onPointerMove}
	onpointerup={onPointerUp}
	onpointercancel={onPointerUp}
	onkeydown={onKeyDown}
>
	<MerchantMark {label} id={categoryId} size={20} />
	<span class="truncate">{label}</span>
	<span class="meta-xs shrink-0">{formatDateShort(tx.booking_date)}</span>
	<span class="tabular shrink-0" style={amount > 0 ? 'color: var(--accent);' : ''}>{sensitiveEUR(amount)}</span>
</li>

{#if dragging && dragState.drag}
	<div class="map-drag-ghost chip chip-accent" style="left: {toCss(dragState.drag.x)}px; top: {toCss(dragState.drag.y)}px;" use:portal aria-hidden="true">{label} · {sensitiveEUR(amount)}</div>
{/if}
