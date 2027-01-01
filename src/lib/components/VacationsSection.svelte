<script lang="ts">
	import { vacationOf, type VacationPeriod } from '$lib/vacations.svelte';
	import { categorize, VACATION_ELIGIBLE, getCategory } from '$lib/categories';
	import { budgetState } from '$lib/budget.svelte';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { isPending, spendAmount } from '$lib/data';
	import { formatDate, formatEUR } from '$lib/format';
	import { uiState } from '$lib/ui.svelte';
	import { navigate } from '$lib/router.svelte';
	import { contextActions, type MenuInput } from '$lib/contextMenu.svelte';

	/**
	 * 'Vacances' card (Budget page block): the holiday periods that overlap the month shown, each with
	 * the number of reclassified operations and their total. Right click on a period: redate it (the
	 * page's VacationEditor), see its operations, delete it with undo. The dates, operation count and
	 * total follow the block's « Éléments affichés »; how the reclassification works is in the title's
	 * tooltip.
	 */
	let {
		periods,
		editingId = null,
		showDates = true,
		showCount = true,
		showTotal = true,
		fill = null,
		onadd,
		onedit,
		onremove
	}: {
		/** Periods to list (those of the month shown). */
		periods: readonly VacationPeriod[];
		/** Period being redated (row highlighted). */
		editingId?: string | null;
		showDates?: boolean;
		showCount?: boolean;
		showTotal?: boolean;
		/** Height of the tile in px when it is set: the card then stretches down to the tile bottom. */
		fill?: number | null;
		onadd: (anchor: HTMLElement) => void;
		onedit: (anchor: HTMLElement, p: VacationPeriod) => void;
		onremove: (p: VacationPeriod) => void;
	} = $props();

	/**
	 * Per period: operations classified as Vacances (attached manually, otherwise by real date) and
	 * net total (refunds deducted).
	 */
	const stats = $derived.by(() => {
		const out = new Map<string, { count: number; total: number }>();
		for (const p of periods) out.set(p.id, { count: 0, total: 0 });
		for (const tx of getBudgetTransactions()) {
			if (isPending(tx)) continue;
			if (categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap()) !== 'vacances') continue;
			const period = vacationOf(tx);
			const s = period ? out.get(period.id) : undefined;
			if (!s) continue;
			s.count += 1;
			s.total = Math.round((s.total + (spendAmount(tx, 'vacances') ?? 0)) * 100) / 100;
		}
		return out;
	});

	const explanation = `Périodes de vacances — Pendant ces dates, les dépenses variables (${[...VACATION_ELIGIBLE].map((c) => getCategory(c).label).join(', ')}) passent en Vacances. La date réelle du paiement carte est lue dans le libellé, même si la banque comptabilise plus tard. Charges fixes, abonnements, santé et revenus ne bougent pas ; une catégorie choisie à la main garde la priorité.`;

	/** Opens Transactions on the period, widened by 5 days after the end (late bank booking). */
	function openPeriod(p: VacationPeriod) {
		const d = new Date(`${p.end}T12:00:00`);
		d.setDate(d.getDate() + 5);
		uiState.txFilter = { from: p.start, to: d.toISOString().slice(0, 10), vacationId: p.id };
		navigate('/transactions');
	}

	let rows = $state<Record<string, HTMLElement>>({});

	function periodMenu(p: VacationPeriod): MenuInput[] {
		return [
			{ label: 'Modifier la période…', onSelect: () => rows[p.id] && onedit(rows[p.id]!, p) },
			{ label: 'Voir les opérations', onSelect: () => openPeriod(p) },
			{ label: 'Supprimer la période', danger: true, onSelect: () => onremove(p) }
		];
	}

	let addButton = $state<HTMLButtonElement | null>(null);
</script>

<section class="card flex flex-col p-4" style={fill ? `min-height: ${fill}px;` : ''}>
	<div class="mb-2 flex items-center justify-between gap-3">
		<h2 class="card-title" title={explanation}>Vacances<span class="text-secondary tabular"> · {periods.length} période{periods.length > 1 ? 's' : ''} ce mois-ci</span></h2>
		<button type="button" class="btn btn-secondary btn-sm" bind:this={addButton} aria-haspopup="dialog" title="Nouvelle période de vacances" onclick={() => addButton && onadd(addButton)}>+ Période</button>
	</div>
	<ul class="divide-y divide-[var(--border-subtle)]">
		{#each periods as p (p.id)}
			{@const s = stats.get(p.id) ?? { count: 0, total: 0 }}
			<li bind:this={rows[p.id]} class="flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5 text-[13px]" class:vac-editing={editingId === p.id} use:contextActions={() => periodMenu(p)}>
				<button type="button" class="press min-w-0 flex-[1_1_9rem] cursor-pointer truncate text-left font-medium transition-colors hover:text-[var(--accent)] hover:underline" title="Voir les opérations de la période — Et celles comptabilisées jusqu'à 5 jours après, à vérifier" onclick={() => openPeriod(p)}>{p.label}</button>
				{#if showDates}<span class="tabular text-secondary">du {formatDate(p.start)} au {formatDate(p.end)}</span>{/if}
				{#if showCount}<span class="tabular text-secondary">{s.count} opération{s.count > 1 ? 's' : ''}</span>{/if}
				{#if showTotal}<span class="tabular w-24 text-right font-semibold">{formatEUR(s.total)}</span>{/if}
			</li>
		{/each}
	</ul>
</section>

<style>
	.vac-editing {
		background-color: var(--accent-soft);
	}
</style>
