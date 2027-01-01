<script lang="ts">
	import type { Category, CategoryId } from '$lib/types';
	import { tick } from 'svelte';
	import type { AdvisorResult } from '$lib/advisor';
	import { budgetState } from '$lib/budget.svelte';
	import { CATEGORIES, getCategory } from '$lib/categories';
	import { isExpenseCategory } from '$lib/flow';
	import { PACE_ENVELOPES } from '$lib/envelopePace';
	import { goalShift, groupEnvelopes, proposeBudgets } from '$lib/envelopeInput';
	import { acceptProposal, envelopeLive } from '$lib/envelopeLive.svelte';
	import { formatEUR } from '$lib/format';
	import { getSavingsHistory } from '$lib/goalForecast.svelte';
	import { goalsState } from '$lib/goals.svelte';
	import { expenseBudgetTotal } from '$lib/totals';
	import { isPayPeriodKey } from '$lib/period';
	import { showToast } from '$lib/ui.svelte';
	import EnvelopeRow from './EnvelopeRow.svelte';

	/**
	 * Envelopes of the month as one table: everyday envelopes, then the others, each with its subtotal
	 * on the columns of the rows. The pace of the month is one hairline through the everyday rows, at
	 * today's share of the month: it starts in their subtotal row, where it is named once (« auj. 11 »),
	 * and each row on the shared scale draws its own piece (see EnvelopeRow).
	 */
	let {
		categories,
		budgets,
		spentBy,
		trendBy,
		trendMonths,
		paceAtOf,
		paceDay,
		paceDays = 0,
		reservedBy,
		advice,
		showDetail,
		showPercent,
		showPace,
		showTrend
	}: {
		categories: readonly Category[];
		/** Budgets of the month, carry included. */
		budgets: Partial<Record<CategoryId, number>>;
		spentBy: ReadonlyMap<CategoryId, number>;
		trendBy: ReadonlyMap<CategoryId, number[]>;
		trendMonths: string[];
		paceAtOf: (id: CategoryId) => number | null;
		paceDay: number;
		/** Days of the month shown, 0 when unknown. */
		paceDays?: number;
		reservedBy: ReadonlyMap<CategoryId, { amount: number; labels: string[] }>;
		advice: AdvisorResult | null;
		showDetail: boolean;
		showPercent: boolean;
		showPace: boolean;
		showTrend: boolean;
	} = $props();

	const groups = $derived(groupEnvelopes(categories, PACE_ENVELOPES));
	const usedOf = (id: CategoryId) => Math.max(0, spentBy.get(id) ?? 0);
	const sum = (items: readonly Category[], of: (id: CategoryId) => number) => Math.round(items.reduce((s, c) => s + of(c.id), 0) * 100) / 100;
	const live = $derived(envelopeLive.change);
	const allocated = $derived(expenseBudgetTotal(budgetState.budgets) + (live && !live.to ? live.delta : 0));
	const unallocated = $derived(advice ? Math.round((advice.salary - allocated) * 100) / 100 : null);
	const ceiling = $derived(advice ? Math.round(advice.salary * (1 - advice.reference.savings)) : null);
	/** Nearest unreached goal that the change moves by at least a month. */
	const dream = $derived.by(() => {
		if (!live || live.to || live.delta === 0) return null;
		const open = goalsState.goals.filter((g) => g.currentAmount < g.targetAmount).sort((a, b) => a.targetAmount - a.currentAmount - (b.targetAmount - b.currentAmount));
		for (const goal of open) {
			const shift = goalShift(goal.targetAmount - goal.currentAmount, getSavingsHistory(), live.delta);
			if (shift && shift.gained !== 0) return { name: goal.name, gained: shift.gained };
		}
		return null;
	});
	const signed = (n: number) => `${n > 0 ? '+' : '−'}${formatEUR(Math.abs(n))}`;
	const proposedTotal = $derived(envelopeLive.proposal ? Object.entries(envelopeLive.proposal).reduce((s, [id, amount]) => s + amount - (budgetState.budgets[id as CategoryId] ?? 0), expenseBudgetTotal(budgetState.budgets)) : 0);

	async function propose() {
		const proposal = proposeBudgets(
			CATEGORIES.filter((c) => isExpenseCategory(c.id)).map((c) => ({ id: c.id, trend: trendBy.get(c.id) ?? [], daily: PACE_ENVELOPES.has(c.id), current: budgetState.budgets[c.id] ?? 0 })),
			ceiling
		);
		if (Object.keys(proposal).length === 0) {
			showToast('Tes budgets sont déjà au niveau de tes moyennes');
			return;
		}
		envelopeLive.proposal = proposal;
		await tick();
		document.querySelector<HTMLInputElement>('input[data-envelope-budget][data-proposed]')?.focus();
	}

	/** Today's share of the month (%), null when no everyday envelope has a pace to show. */
	const paceShare = $derived(showPace && paceDays > 0 && categories.some((c) => paceAtOf(c.id) !== null) ? (Math.min(paceDay, paceDays) / paceDays) * 100 : null);
	/** Some everyday row is on the shared scale (budget = full width), so the line has somewhere to run. */
	const paceHead = $derived(paceShare !== null && categories.some((c) => paceAtOf(c.id) !== null && usedOf(c.id) + (reservedBy.get(c.id)?.amount ?? 0) <= (budgets[c.id] ?? 0)));
	const paceLabel = $derived(isPayPeriodKey(budgetState.selectedMonth) ? `auj. · jour ${paceDay}` : `auj. ${paceDay}`);

	const fieldHelp = 'Tape un montant — « +50 » ajoute, « -20 » retire ; ↑ ↓ ±10 €, ⇧ ±50 € ; Entrée valide et passe à la suivante, Échap annule';
</script>

<div class="env-table @container card px-4 py-2">
	<div class="env-grid head meta-xs">
		<span class="env-name">Enveloppe</span>
		<span class="env-bar" title="Glisse une barre pour régler le budget — 1 px = 1 €, crans sur la moyenne, le mois dernier et la dépense ; amène la souris sur une autre ligne pour transférer ; Échap annule">Consommé</span>
		<span class="env-spent text-right">Dépensé</span>
		<span class="env-budget text-right" title={fieldHelp}>Budget</span>
		<span class="env-left text-right">Reste</span>
		<span class="env-trend text-right" title="Courbe des derniers mois complets, et leur moyenne : un clic la met en budget">{showTrend ? 'Moyenne' : ''}</span>
	</div>
	{#each groups as group (group.id)}
		{@const spent = sum(group.items, usedOf)}
		{@const budget = sum(group.items, (id) => budgets[id] ?? 0)}
		{@const left = Math.round((budget - spent - sum(group.items, (id) => reservedBy.get(id)?.amount ?? 0)) * 100) / 100}
		<div class="env-grid subtotal text-[12px]">
			<span class="env-name font-semibold">{group.label}</span>
			{#if group.id === 'daily' && paceShare !== null && paceHead}
				<span class="env-bar pace-head gap-2">
					<span class="relative min-w-0 flex-1">
						<span class="pace-line" style="left: {paceShare}%;" aria-hidden="true"></span>
						<span class="pace-label meta-xs tabular" class:flip={paceShare > 70} style="--at: {paceShare}%;" title="Rythme du mois — Jour {paceDay} sur {paceDays} : une enveloppe dépensée régulièrement en serait à ce trait ; une barre qui s’arrête avant est sous son rythme, une barre qui le dépasse est en avance">{paceLabel}</span>
					</span>
					{#if showPercent}<span class="pace-tail meta-xs shrink-0"></span>{/if}
				</span>
			{:else}
				<span class="env-bar"></span>
			{/if}
			<span class="env-spent tabular text-right">{formatEUR(spent)}</span>
			<span class="env-budget tabular pr-[1.05rem] text-right">{formatEUR(budget)}</span>
			<span class="env-left tabular text-right font-semibold" style={left < 0 ? 'color: var(--amber);' : ''}>{left < 0 ? '−' : ''}{formatEUR(Math.abs(left))}</span>
			<span class="env-trend"></span>
		</div>
		{#each group.items as cat (cat.id)}
			<EnvelopeRow categoryId={cat.id} spent={spentBy.get(cat.id) ?? 0} {showDetail} {showPercent} trend={showTrend ? (trendBy.get(cat.id) ?? []) : []} {trendMonths} paceAt={showPace ? paceAtOf(cat.id) : null} paceShare={paceShare === null ? null : paceShare / 100} {paceDay} reserved={reservedBy.get(cat.id)?.amount ?? 0} reservedLabels={reservedBy.get(cat.id)?.labels ?? []} />
		{/each}
	{/each}
	<div class="foot flex min-h-8 flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[12px]">
		{#if envelopeLive.proposal}
			<p class="tabular min-w-0">Proposition : <b class="font-semibold">{formatEUR(proposedTotal)}</b>{ceiling !== null ? ` pour ${formatEUR(ceiling)} à dépenser` : ''}. <span class="text-secondary">Entrée valide la ligne, Échap la refuse.</span></p>
			<span class="flex shrink-0 gap-2">
				<button type="button" class="btn btn-sm" onclick={() => (envelopeLive.proposal = null)}>Annuler</button>
				<button type="button" class="btn btn-accent btn-sm" onclick={acceptProposal}>Tout valider</button>
			</span>
		{:else if live?.to}
			<p class="tabular min-w-0">{getCategory(live.delta <= 0 ? live.id : live.to).label} → {getCategory(live.delta <= 0 ? live.to : live.id).label} : <b class="font-semibold">{formatEUR(Math.abs(live.delta))}</b>, total inchangé</p>
		{:else if dream}
			<p class="tabular min-w-0"><b class="font-semibold">{signed(live?.delta ?? 0)}/mois</b> : {dream.name} <b class="font-semibold">{Math.abs(dream.gained)} mois plus {dream.gained > 0 ? 'tôt' : 'tard'}</b> <span class="text-secondary">si ces euros y vont</span></p>
		{:else}
			{#if unallocated !== null && advice}
				<p class="tabular min-w-0" title="Revenu de référence moins toutes les enveloppes — Revenu {formatEUR(advice.salary)}, enveloppes {formatEUR(allocated)}">
					{#if unallocated >= 0}<b class="font-semibold">{formatEUR(unallocated)}</b> non alloués{:else}<b class="font-semibold" style="color: var(--amber);">{formatEUR(-unallocated)}</b> alloués de trop{/if}
					<span class="text-secondary">sur {formatEUR(advice.salary)} de revenu</span>
				</p>
			{:else}
				<span></span>
			{/if}
			<button type="button" class="btn btn-sm shrink-0" title="Chaque enveloppe à ta moyenne, le quotidien réduit si le total dépasse ton revenu moins l'épargne — À valider ligne par ligne" onclick={propose}>Proposer mes budgets</button>
		{/if}
	</div>
</div>

<style>
	.env-table :global(.env-grid) {
		display: grid;
		grid-template-columns: minmax(8rem, 1.1fr) minmax(7rem, 2fr) 5.75rem 6.75rem 5.75rem 7.25rem;
		grid-template-areas: 'name bar spent budget left trend';
		align-items: center;
		column-gap: 0.75rem;
	}

	.env-table :global(.env-name) {
		grid-area: name;
	}
	.env-table :global(.env-bar) {
		grid-area: bar;
	}
	.env-table :global(.env-spent) {
		grid-area: spent;
	}
	.env-table :global(.env-budget) {
		grid-area: budget;
	}
	.env-table :global(.env-left) {
		grid-area: left;
	}
	.env-table :global(.env-trend) {
		grid-area: trend;
	}

	.head {
		padding-block: 2px 6px;
	}

	.foot {
		padding-block: 6px 2px;
		border-top: 1px solid var(--border);
	}

	.subtotal {
		padding-block: 8px 4px;
		border-top: 1px solid var(--border);
	}

	.pace-head {
		display: flex;
		align-self: stretch;
		margin-block: -8px -4px;
	}

	.pace-tail {
		width: 4.5em;
	}

	.pace-line {
		position: absolute;
		top: 50%;
		bottom: 0;
		width: 1px;
		transform: translateX(-50%);
		background-color: color-mix(in srgb, var(--text) 62%, transparent);
	}

	.pace-label {
		position: absolute;
		top: 50%;
		left: calc(var(--at) + 5px);
		transform: translateY(-50%);
		font-weight: 600;
		line-height: 1;
		white-space: nowrap;
		color: var(--text);
	}

	.pace-label.flip {
		left: auto;
		right: calc(100% - var(--at) + 5px);
	}

	@container (max-width: 44rem) {
		.env-table :global(.env-grid) {
			grid-template-columns: minmax(0, 1fr) 6.75rem 5.75rem;
			grid-template-areas:
				'name budget left'
				'bar bar bar';
			row-gap: 3px;
		}

		.env-table :global(.env-spent),
		.env-table :global(.env-trend),
		.env-table :global(.pace-seg),
		.head :global(.env-bar),
		.subtotal :global(.env-bar) {
			display: none;
		}

		.env-table :global(.tick) {
			display: block;
		}
	}
</style>
