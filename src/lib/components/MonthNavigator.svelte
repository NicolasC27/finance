<script lang="ts">
	import { budgetState, shiftMonth } from '$lib/budget.svelte';
	import { formatMonth } from '$lib/format';
	import { isMonthClosed } from '$lib/freshness';
	import { todayIso } from '$lib/rangeCalendar';
	import { monthKeysState, monthStep } from '$lib/monthKeys.svelte';
	import { keyLabel } from '$lib/monthKeys';

	/**
	 * ‹ month › navigation, limited to the months present in the data; a calendar month that is over
	 * reads « clos ». `arrows`: only the two buttons, for a page whose title already names the month.
	 */
	let { months, arrows = false }: { months: string[]; arrows?: boolean } = $props();

	const index = $derived(months.indexOf(budgetState.selectedMonth));
	const canPrev = $derived(index > 0);
	const canNext = $derived(index >= 0 && index < months.length - 1);
	const closed = $derived(isMonthClosed(budgetState.selectedMonth, todayIso()));

	/** The month keys (← → by default, Réglages › Clavier) move to the previous / next month. */
	function onKeydown(e: KeyboardEvent) {
		const step = monthStep(e);
		if (!step || (step < 0 ? !canPrev : !canNext)) return;
		e.preventDefault();
		shiftMonth(months, step);
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="flex items-center gap-1">
	<button
		type="button"
		class="press flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-colors duration-200 disabled:cursor-default disabled:opacity-30 hover:enabled:bg-[var(--surface-hover)]"
		style="border-color: var(--hairline);"
		disabled={!canPrev}
		onclick={() => shiftMonth(months, -1)}
		aria-label="Mois précédent"
		title="Mois précédent ({keyLabel(monthKeysState.keys.prev)})"
	>
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M15 6l-6 6 6 6" />
		</svg>
	</button>
	{#if !arrows}
		<span class="min-w-36 text-center text-sm font-medium">
			{budgetState.selectedMonth ? formatMonth(budgetState.selectedMonth) : '—'}{#if closed}<span class="meta-xs ml-1.5 font-normal">clos</span>{/if}
		</span>
	{/if}
	<button
		type="button"
		class="press flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-colors duration-200 disabled:cursor-default disabled:opacity-30 hover:enabled:bg-[var(--surface-hover)]"
		style="border-color: var(--hairline);"
		disabled={!canNext}
		onclick={() => shiftMonth(months, 1)}
		aria-label="Mois suivant"
		title="Mois suivant ({keyLabel(monthKeysState.keys.next)})"
	>
		<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
			<path d="M9 6l6 6-6 6" />
		</svg>
	</button>
</div>
