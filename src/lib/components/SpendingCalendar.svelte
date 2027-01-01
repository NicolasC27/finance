<script lang="ts">
	import { categorize } from '$lib/categories';
	import { budgetState } from '$lib/budget.svelte';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { isBudgetFlow, lastFlowDate } from '$lib/totals';
	import { flowKind } from '$lib/flow';
	import { signedAmount } from '$lib/data';
	import { merchantLabel } from '$lib/merchant';
	import { cleanLabel, formatEUR, formatEURCompact } from '$lib/format';
	import { uiState } from '$lib/ui.svelte';
	import { navigate } from '$lib/router.svelte';
	import { buildCalendar, weeksSpanning, type DayTotal } from '$lib/spendCharts';
	import { todayIso } from '$lib/rangeCalendar';

	/**
	 * Spending calendar (Analyse): one cell per day from `from` (the page period) to the last bank
	 * operation, a year at most, champagne intensity by quantile of the spending days. When the period
	 * is longer than a year or the tile too narrow, the weeks shown are named in the header. Hover or
	 * arrow keys show the day total and its top merchants; click or Enter opens that day's operations.
	 */
	let { from = '', showSummary = true, showLegend = true }: { from?: string; showSummary?: boolean; showLegend?: boolean } = $props();

	const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'];
	const MIN_CELL = 7;
	const MAX_WEEKS = 53;
	const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
	const LABEL_W = 28;
	const TOP = 16;
	const GAP = 2;
	const LEVELS = ['var(--surface-2)', 'color-mix(in srgb, var(--accent) 28%, var(--surface-2))', 'color-mix(in srgb, var(--accent) 52%, var(--surface-2))', 'color-mix(in srgb, var(--accent) 76%, var(--surface-2))', 'var(--accent)'];

	let width = $state(0);
	let hover = $state<number | null>(null);
	let focusIdx = $state<number | null>(null);

	const days = $derived.by(() => {
		const mm = getMerchantCategoryMap();
		const out = new Map<string, DayTotal>();
		for (const tx of getBudgetTransactions()) {
			if (!isBudgetFlow(tx)) continue;
			const cat = categorize(tx, budgetState.overrides, undefined, mm);
			if (flowKind(cat) !== 'expense') continue;
			const amount = -signedAmount(tx);
			const d = out.get(tx.booking_date) ?? { amount: 0, merchants: new Map<string, number>() };
			d.amount += amount;
			const label = merchantLabel(tx.remittance_information) || cleanLabel(tx.remittance_information);
			d.merchants.set(label, (d.merchants.get(label) ?? 0) + amount);
			out.set(tx.booking_date, d);
		}
		return out;
	});

	const end = $derived(lastFlowDate(getBudgetTransactions()) || todayIso());
	const wanted = $derived(from ? weeksSpanning(from, end) : MAX_WEEKS);
	const fitting = $derived(width > 0 ? Math.max(4, Math.floor((width - LABEL_W) / (MIN_CELL + GAP))) : MAX_WEEKS);
	const weeks = $derived(Math.min(wanted, MAX_WEEKS, fitting));
	const cal = $derived(buildCalendar(days, end, weeks));
	const cell = $derived(width > 0 ? Math.max(MIN_CELL, Math.min(16, Math.floor((width - LABEL_W) / weeks) - GAP)) : 12);
	const svgW = $derived(LABEL_W + weeks * (cell + GAP));
	const svgH = $derived(TOP + 7 * (cell + GAP));

	const active = $derived(hover ?? focusIdx);
	const activeCell = $derived(active !== null ? (cal.cells[active] ?? null) : null);
	/** Month labels at least 30 px apart (« déc. » and « janv. » touched on narrow cells), none cut by the right edge. */
	const monthLabels = $derived(cal.months.filter((m, i, all) => (i === 0 || (m.col - all[i - 1]!.col) * (cell + GAP) >= 30) && LABEL_W + m.col * (cell + GAP) + 26 <= svgW));
	const monthTotals = $derived.by(() => {
		const m = new Map<string, number>();
		for (const c of cal.cells) m.set(c.date.slice(0, 7), (m.get(c.date.slice(0, 7)) ?? 0) + c.amount);
		return [...m.entries()];
	});

	const xOf = (col: number) => LABEL_W + col * (cell + GAP);
	const yOf = (row: number) => TOP + row * (cell + GAP);
	const longDate = (d: string) => new Intl.DateTimeFormat('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${d}T12:00:00`));

	function openDay(date: string) {
		uiState.txFilter = { from: date, to: date };
		navigate('/transactions');
	}

	function onKey(e: KeyboardEvent) {
		const n = cal.cells.length;
		const i = focusIdx ?? n - 1;
		const moves: Record<string, number> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1, Home: -i, End: n - 1 - i };
		if (e.key in moves) {
			e.preventDefault();
			focusIdx = Math.max(0, Math.min(n - 1, i + moves[e.key]!));
		} else if ((e.key === 'Enter' || e.key === ' ') && focusIdx !== null) {
			e.preventDefault();
			openDay(cal.cells[focusIdx]!.date);
		}
	}
</script>

<div bind:clientWidth={width} class="w-full">
	<div class="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
		<h2 class="label-xs">Calendrier des dépenses</h2>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
			{#if weeks < wanted}<span class="meta-xs" title="La période choisie est plus longue : le calendrier s'arrête à un an, ou à la largeur du bloc">{weeks} dernières semaines</span>{/if}
			{#if showSummary}
				<span class="meta-xs tabular" title="{formatEUR(cal.total)} dépensés sur ces {weeks} semaines — Jours sans aucun achat ni remboursement">{cal.emptyDays} jour{cal.emptyDays > 1 ? 's' : ''} sans dépense</span>
			{/if}
			{#if showLegend}
				<span class="flex items-center gap-1" aria-hidden="true">
					{#each LEVELS as color, l (l)}
						<span class="inline-block h-2.5 w-2.5 rounded-[3px]" style="background: {color};" title={l === 0 ? 'Aucune dépense' : l < 4 ? `Jusqu'à ${formatEURCompact(cal.thresholds[l - 1]!)}` : `Plus de ${formatEURCompact(cal.thresholds[2])}`}></span>
					{/each}
				</span>
			{/if}
		</div>
	</div>
	<div class="relative">
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
		<svg
			width={svgW}
			height={svgH}
			class="block cursor-pointer"
			role="application"
			tabindex="0"
			aria-label="Calendrier des dépenses : {formatEUR(cal.total)} sur {weeks} semaines. Flèches pour parcourir les jours, Entrée pour voir les opérations."
			onkeydown={onKey}
			onfocus={() => (focusIdx ??= cal.cells.length - 1)}
			onblur={() => (focusIdx = null)}
			onpointerleave={() => (hover = null)}
		>
			{#each monthLabels as m (m.key)}
				<text x={xOf(m.col)} y={10} font-size="10" fill="var(--text-secondary)">{MONTHS[Number(m.key.slice(5, 7)) - 1]}</text>
			{/each}
			{#each [0, 2, 4] as r (r)}
				<text x={0} y={yOf(r) + cell - 2} font-size="9" fill="var(--text-secondary)">{DAYS[r]!.slice(0, 3)}</text>
			{/each}
			{#each cal.cells as c, i (c.date)}
				<rect
					x={xOf(c.col)}
					y={yOf(c.row)}
					width={cell}
					height={cell}
					rx={Math.min(3, cell / 4)}
					fill={LEVELS[c.level]}
					class="cal-cell"
					class:cal-active={active === i}
					style="--d: {Math.min(c.col * 8, 420)}ms;"
					role="presentation"
					onpointerenter={() => (hover = i)}
					onclick={() => openDay(c.date)}
				/>
			{/each}
		</svg>

		{#if activeCell}
			{@const x = xOf(activeCell.col)}
			{@const onRight = x + cell / 2 < svgW / 2}
			<!-- Beside the hovered day, bottom-aligned with the grid: the tile never grows a scrollbar for it -->
			<div class="pointer-events-none absolute bottom-0 z-10 rounded-lg border px-3 py-2 text-xs" style="left: {onRight ? x + cell + 8 : x - 8}px; transform: translateX({onRight ? '0' : '-100%'}); border-color: var(--border); background-color: var(--surface); min-width: 180px;">
				<p class="font-medium whitespace-nowrap text-secondary first-letter:uppercase">{longDate(activeCell.date)}</p>
				<p class="tabular mt-0.5 text-[13px] font-medium" style="color: {activeCell.amount > 0 ? 'var(--accent)' : 'var(--text-secondary)'};">{activeCell.amount > 0 ? formatEUR(activeCell.amount) : 'Aucune dépense'}</p>
				{#each activeCell.top as t (t.label)}
					<p class="tabular flex justify-between gap-3 whitespace-nowrap"><span class="truncate text-secondary">{t.label}</span><span>{formatEUR(t.amount)}</span></p>
				{/each}
			</div>
		{/if}
	</div>

	<!-- Monthly totals for screen readers: the wrapper hides the caption too (a table caption escapes the table's own clipping) -->
	<div class="sr-only">
		<table>
			<caption>Dépenses par mois</caption>
			<tbody>
				{#each monthTotals as [m, total] (m)}
					<tr><th scope="row">{MONTHS[Number(m.slice(5, 7)) - 1]} {m.slice(0, 4)}</th><td>{formatEUR(total)}</td></tr>
				{/each}
			</tbody>
		</table>
	</div>
</div>

<style>
	.cal-cell {
		animation: cal-in 360ms var(--ease-out) backwards;
		animation-delay: var(--d);
		transition:
			stroke-width var(--motion-fast) ease,
			opacity var(--motion-fast) ease;
		stroke: var(--text);
		stroke-width: 0;
	}
	.cal-active {
		stroke-width: 1.5;
	}
	@keyframes cal-in {
		from {
			opacity: 0;
		}
	}
</style>
