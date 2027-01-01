<script lang="ts">
	import { withBreakdown } from '$lib/breakdown';
	import MonthWaterfall from '$lib/components/MonthWaterfall.svelte';
	import { periodBoundsOf, periodKeyOf, periodsEndingAtOf } from '$lib/period.svelte';
	import { inPeriod, isCurrentPeriod, periodDayIndex } from '$lib/period';
	import { onMount } from 'svelte';
	import type { CategoryId } from '$lib/types';
	import { isPending } from '$lib/data';
	import { CATEGORIES, categorize, getCategory } from '$lib/categories';
	import { isExpenseCategory } from '$lib/flow';
	import { monthSpend, monthTotals, isBudgetFlow, lastFlowDate, expenseBudgetTotal, daysInMonth } from '$lib/totals';
	import { isPartialMonth } from '$lib/freshness';
	import { monthPace, paceMark, PACE_ENVELOPES } from '$lib/envelopePace';
	import { budgetsFor } from '$lib/envelopeCarry.svelte';
	import { dueByMonthEnd, scheduleTotal } from '$lib/schedule';
	import { getSchedule, getScheduleFrom } from '$lib/schedule.svelte';
	import { budgetState } from '$lib/budget.svelte';
	import { goalsState } from '$lib/goals.svelte';
	import { vacationState } from '$lib/vacations.svelte';
	import { getTransactions, getMerchantCategoryMap, txState } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { formatEUR, formatPct, sensitiveEUR } from '$lib/format';
	import { navigate } from '$lib/router.svelte';
	import MonthNavigator from '$lib/components/MonthNavigator.svelte';
	import EnvelopeTable from '$lib/components/EnvelopeTable.svelte';
	import Skeleton from '$lib/components/Skeleton.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Caption from '$lib/components/Caption.svelte';
	import LeadAmount from '$lib/components/LeadAmount.svelte';
	import { envelopesCaption } from '$lib/captions';
	import BudgetIndexation from '$lib/components/BudgetIndexation.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import { isStored, orderedIds, setBlockElement, storeByDefault } from '$lib/layout.svelte';
	import type { BlockElement, BlockSize } from '$lib/layoutModel';
	import { LIST_COLUMNS } from '$lib/tileGrid';
	import { isSectionCollapsed, toggleSectionCollapse, uiState } from '$lib/ui.svelte';
	import { BUDGET_BLOCKS, categoriesToShow, sectionsToMigrate, type BudgetBlockId } from '$lib/budgetLayout';
	import { todayIso } from '$lib/rangeCalendar';
	import { contextActions, type MenuInput } from '$lib/contextMenu.svelte';
	import type { AdvisorResult } from '$lib/advisor';

	/** 'Intelligence' sections and the advice engine in separate chunks (gzip budget of the main bundle). */
	const goalsSection = import('$lib/components/GoalsSection.svelte');
	const vacationsSection = import('$lib/components/VacationsSection.svelte');
	const vacationEditor = import('$lib/components/VacationEditor.svelte');
	const advisorCard = import('$lib/components/AdvisorCard.svelte');
	const advisorLib = import('$lib/advisor');

	/**
	 * Budget page: envelope tracking per category, per month. A summary strip in the header, then the envelopes
	 * (one table: typed budgets, what is left, the pace of the month as one line through the variable ones), then
	 * goals and holiday periods only when there is something to show. Pointing at « N enveloppes dépassées » or at
	 * the debits still to come in the strip leaves only the envelopes concerned at full strength in the table. « ≈ N €/jour » next to the month says what the variable
	 * envelopes still allow each day. Every section is a tile of the page canvas (moved, resized,
	 * stored, optional elements); the waterfall and the former collapsed sections start stored, once
	 * (see budgetLayout.ts).
	 */

	const GOALS_ELEMENTS: BlockElement[] = [
		{ id: 'rythme', label: 'Rythme mensuel à tenir' },
		{ id: 'anneau', label: 'Anneau de progression' },
		{ id: 'boutons', label: 'Boutons + / − rapides' }
	];
	const VACATIONS_ELEMENTS: BlockElement[] = [
		{ id: 'dates', label: 'Dates de chaque période' },
		{ id: 'operations', label: "Nombre d'opérations" },
		{ id: 'total', label: 'Total par période' }
	];
	const CATEGORIES_ELEMENTS: BlockElement[] = [
		{ id: 'indexation', label: "Indexation sur l'inflation" },
		{ id: 'detail', label: 'Détail des reports et remboursements' },
		{ id: 'pourcentage', label: 'Pourcentage consommé' },
		{ id: 'rythme', label: 'Repère du rythme du mois' },
		{ id: 'vides', label: 'Catégories sans budget ni dépense' },
		{ id: 'tendance', label: 'Tendance sur 6 mois' }
	];
	const CASCADE_ELEMENTS: BlockElement[] = [{ id: 'montants', label: 'Montants sur les barres' }];
	const ADVICE_ELEMENTS: BlockElement[] = [
		{ id: 'base', label: 'Base de calcul' },
		{ id: 'liste', label: 'Cibles par catégorie' },
		{ id: 'capacite', label: "Capacité d'épargne" },
		{ id: 'appliquer', label: 'Bouton « Tout appliquer »' }
	];
	const WIDE: readonly BlockSize[] = ['M', 'L', 'XL'];
	const FULL: readonly BlockSize[] = ['L', 'XL'];

	/** Budgets when the page opened: a category whose budget changed since stays on screen (« vides » hidden). */
	const budgetsAtOpen: Partial<Record<CategoryId, number>> = $state.snapshot(budgetState.budgets);
	const touched = (id: string): boolean => (budgetState.budgets[id as CategoryId] ?? 0) !== (budgetsAtOpen[id as CategoryId] ?? 0);

	/**
	 * One-time hand-over: a former section that was collapsed (stored choice, or Conseils collapsed by
	 * default) starts as a stored block, and so does the waterfall; the section is then marked
	 * expanded so the next visit leaves the block to the user. Conseils only moves once it exists
	 * (advice needs enough history), so nothing is stored for an absent block.
	 */
	async function migrateSections(): Promise<void> {
		const { buildAdvice } = await advisorLib;
		const hasAdvice = buildAdvice(getBudgetTransactions(), budgetState.overrides, budgetState.budgets, getMerchantCategoryMap()) !== null;
		const present = (block: BudgetBlockId): boolean => block !== 'conseils' || hasAdvice;
		for (const { section, block } of sectionsToMigrate(isSectionCollapsed, present)) {
			storeByDefault('budget', block);
			toggleSectionCollapse(section);
		}
	}

	onMount(() => {
		void migrateSections();
	});

	/**
	 * Months present in the budget flows (navigator bounds; no more hidden Kraken months since 2018).
	 */
	const months = $derived.by(() => {
		const flows = getBudgetTransactions().filter(isBudgetFlow);
		const src = flows.length > 0 ? flows : getTransactions().filter((tx) => !isPending(tx));
		return [...new Set(src.map((tx) => periodKeyOf(tx.booking_date)))].sort();
	});

	// Envelopes: SPENDING categories (neither income nor savings & transfers)
	const expenseCategories = CATEGORIES.filter((c) => isExpenseCategory(c.id));

	// Initialises the selected month to the latest available month
	$effect(() => {
		if (months.length > 0 && !months.includes(budgetState.selectedMonth)) {
			budgetState.selectedMonth = months[months.length - 1]!;
		}
	});

	const catOf = (tx: Parameters<typeof categorize>[0]): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

	/**
	 * Spent amount of the selected month (monthSpend, the same figure as the Dashboard, the Rapport and
	 * the insights): internal transfers, wealth and savings excluded, refunds deducted.
	 */
	const spend = $derived(monthSpend(getBudgetTransactions(), budgetState.selectedMonth, catOf));
	const spentByCategory = $derived(spend.byCategory);
	const today = todayIso();
	const lastIso = $derived(lastFlowDate(getBudgetTransactions()));
	const partial = $derived(isPartialMonth(budgetState.selectedMonth, lastIso, today));

	/**
	 * The 6 complete months ending with the selected one (envelope sparklines): a partial month (running,
	 * or an import that stops early) would read as a drop in spending.
	 */
	const trendMonths = $derived.by(() => {
		const end = budgetState.selectedMonth || periodKeyOf(today);
		return periodsEndingAtOf(end, 7)
			.filter((m) => !isPartialMonth(m, lastIso, today))
			.slice(-6);
	});
	const trendByCategory = $derived.by(() => {
		const txs = getBudgetTransactions();
		const per = trendMonths.map((m) => monthSpend(txs, m, catOf).byCategory);
		return new Map(expenseCategories.map((c) => [c.id, per.map((b) => Math.max(0, b.get(c.id) ?? 0))]));
	});

	/** Budgets of the month with their carry applied (rolling envelopes and pots, #236). */
	const monthBudgets = $derived(budgetsFor(budgetState.selectedMonth));
	const totalBudgeted = $derived(expenseBudgetTotal(monthBudgets));
	/** What the carry adds to (or takes from) the month's envelopes. */
	const carriedTotal = $derived(Math.round((totalBudgeted - expenseBudgetTotal(budgetState.budgets)) * 100) / 100);
	const totalSpent = $derived(spend.total);
	/** Envelopes past their budget (spending without a budget counts, like the amber pill of its card). */
	const overList = $derived(
		expenseCategories.filter((c) => {
			const used = Math.max(0, spentByCategory.get(c.id) ?? 0);
			return used > 0 && used > (monthBudgets[c.id] ?? 0);
		})
	);
	/** Savings rate of the month, only once the month is fully covered (a partial month misses income or spending). */
	const totals = $derived(monthTotals(getBudgetTransactions(), budgetState.selectedMonth, catOf));
	const savingsRate = $derived(partial ? null : totals.savingsRate);

	/** « ≈ N €/jour » of the running month, or the real daily average of a finished one. */
	const pace = $derived(monthPace({ month: budgetState.selectedMonth, today, lastDataIso: lastIso, budgets: monthBudgets, spent: spentByCategory, variable: PACE_ENVELOPES }));
	const paceDay = $derived(periodDayIndex(budgetState.selectedMonth, today));
	/** Magazine caption under the summary strip (#229). */
	const envelopesText = $derived(envelopesCaption({ spent: totalSpent, budgeted: totalBudgeted, over: overList.map((c) => c.label), daysLeft: pace?.kind === 'allowance' ? pace.daysLeft : null }));
	const variableLabels = [...PACE_ENVELOPES].map((c) => getCategory(c).label).join(', ');
	const paceTitle = $derived(
		!pace
			? ''
			: pace.kind === 'allowance'
				? `Ce que permettent encore les enveloppes variables — Reste ${formatEUR(pace.left)} en ${variableLabels} pour ${pace.daysLeft} jour${pace.daysLeft > 1 ? 's' : ''}, aujourd'hui compris`
				: `Moyenne réelle des dépenses variables — ${formatEUR(pace.spent)} en ${variableLabels} sur ${pace.days} jours`
	);
	/** Where an even spending of a variable envelope stands at the end of today (running month only). */
	function paceAtOf(id: CategoryId): number | null {
		const budget = monthBudgets[id] ?? 0;
		return pace?.kind === 'allowance' && PACE_ENVELOPES.has(id) && budget > 0 ? paceMark(budget, paceDay, daysInMonth(budgetState.selectedMonth)) : null;
	}

	/** Known deadlines left in the running month (Échéancier), for the « À venir » line. */
	const due = $derived(isCurrentPeriod(budgetState.selectedMonth, today) && inPeriod(budgetState.selectedMonth, getScheduleFrom()) ? dueByMonthEnd(getSchedule(40), getScheduleFrom(), periodBoundsOf(budgetState.selectedMonth)[1]) : []);
	const dueText = $derived(due.some((i) => i.sensitive) ? sensitiveEUR(scheduleTotal(due)) : formatEUR(scheduleTotal(due)));
	/** Known debits still to come, by envelope: taken off what is left (masked amounts stay out). */
	const reservedBy = $derived.by(() => {
		const out = new Map<CategoryId, { amount: number; labels: string[] }>();
		for (const i of due) {
			if (!i.categoryId || i.done || i.sensitive || i.amount === undefined || !isExpenseCategory(i.categoryId)) continue;
			const entry = out.get(i.categoryId) ?? { amount: 0, labels: [] };
			entry.amount = Math.round((entry.amount + i.amount) * 100) / 100;
			entry.labels.push(i.label);
			out.set(i.categoryId, entry);
		}
		return out;
	});
	const reservedTotal = $derived(Math.round([...reservedBy.values()].reduce((s, r) => s + r.amount, 0) * 100) / 100);
	const remaining = $derived(Math.round((totalBudgeted - totalSpent - reservedTotal) * 100) / 100);

	/** Reference income and savings share (advice engine, in its own chunk). */
	let advice = $state<AdvisorResult | null>(null);
	$effect(() => {
		const args = [getBudgetTransactions(), budgetState.overrides, budgetState.budgets, getMerchantCategoryMap()] as const;
		void advisorLib.then(({ buildAdvice }) => (advice = buildAdvice(...args)));
	});

	/** Holiday periods that overlap the month shown. */
	const monthPeriods = $derived.by(() => {
		const [from, to] = periodBoundsOf(budgetState.selectedMonth);
		return vacationState.periods.filter((p) => p.start <= to && p.end >= from);
	});

	type VacationEditorApi = { openAdd: (anchor: HTMLElement) => void; openEdit: (anchor: HTMLElement, p: (typeof vacationState.periods)[number]) => void; remove: (p: (typeof vacationState.periods)[number]) => void };
	let vacEditor = $state<VacationEditorApi | null>(null);
	let vacEditingId = $state<string | null>(null);
	let indexation = $state<{ menuItems: () => MenuInput[] } | null>(null);
	let envelopesHeading = $state<HTMLElement | null>(null);
	/** Figure of the summary strip under the pointer: the table dims the envelopes it does not count. */
	let lit = $state<'over' | 'reserved' | null>(null);

	/** Goal creation asked (block menu or Conseils card): the goals block shows its form even without goals. */
	let addingGoal = $state(false);
	$effect(() => {
		if (uiState.goalPrefill) addingGoal = true;
	});

	/** Entries the envelopes block adds to its menu: yearly indexation, a goal, a holiday period. */
	function envelopesMenu(withIndexation: boolean): MenuInput[] {
		return [
			...(withIndexation ? (indexation?.menuItems() ?? []) : []),
			!isStored('budget', 'objectifs') && {
				label: "Nouvel objectif d'épargne…",
				onSelect: () => (uiState.goalPrefill = { name: '', targetAmount: 0 })
			},
			{ label: 'Ajouter une période de vacances…', onSelect: () => envelopesHeading && vacEditor?.openAdd(envelopesHeading) }
		];
	}
</script>

{#if txState.loadError}
	<div class="card p-6 text-sm" style="color: var(--amber);">
		{txState.loadError} — vérifiez que <code>/data/transactions.json</code> est accessible.
	</div>
{:else if !txState.loaded}
	<!-- First load: shimmer skeletons -->
	<header class="mb-8">
		<Skeleton h={28} w={140} class="mb-2" />
		<Skeleton h={14} w={240} />
	</header>
	<section class="grid gap-4 sm:grid-cols-3">
		{#each [0, 1, 2] as i (i)}
			<Skeleton h={108} rounded={8} />
		{/each}
	</section>
	<section class="mt-6 grid gap-4 md:grid-cols-2">
		{#each [0, 1, 2, 3] as i (i)}
			<Skeleton h={150} rounded={8} />
		{/each}
	</section>
{:else}
	<div class="mb-3">
		<PageHeader title="Budget" class="">
			{#snippet tools()}
				{#if pace}
					<span class="meta-xs tabular whitespace-nowrap" title={paceTitle}>
						{#if pace.kind === 'allowance'}
							≈ <b class="font-semibold" style="color: {pace.left > 0 ? 'var(--text)' : 'var(--amber)'};">{pace.perDay.toLocaleString('fr-FR')} €/jour</b> jusqu'au {pace.lastDay}
						{:else}
							moyenne réelle <b class="font-semibold" style="color: var(--text);">{pace.perDay.toLocaleString('fr-FR')} €/jour</b>
						{/if}
					</span>
				{/if}
				<MonthNavigator {months} />
			{/snippet}
		</PageHeader>
		<!-- One strip: spent / budget, left, envelopes over, savings rate; the deadlines still due on the right -->
		<div class="summary mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-[13px]">
			<span class="whitespace-nowrap" title={withBreakdown(`Dépenses du mois sur le total des enveloppes${carriedTotal ? ` (dont ${carriedTotal > 0 ? '+' : '−'} ${formatEUR(Math.abs(carriedTotal))} reportés des mois précédents)` : ''} — Nettes des remboursements ; épargne, virements internes et patrimoine exclus`, expenseCategories.map((c) => ({ label: c.label, amount: spentByCategory.get(c.id) ?? 0 })))}>
				<span class="meta-xs">Dépensé</span>
				<span class="stat-amount lead"><LeadAmount value={totalSpent} /></span>
				<span class="meta-xs tabular">/ {formatEUR(totalBudgeted)}</span>
			</span>
			<span class="sep whitespace-nowrap" title={withBreakdown(remaining >= 0 ? `Enveloppes moins dépenses du mois${reservedTotal > 0 ? ` et ${formatEUR(reservedTotal)} de prélèvements à venir` : ''} — Les dépassements sont déduits des enveloppes encore pleines ; ce qui reste par enveloppe :` : 'Les dépenses du mois dépassent le total des enveloppes ; par enveloppe :', expenseCategories.filter((c) => (monthBudgets[c.id] ?? 0) > 0).map((c) => ({ label: c.label, amount: Math.round(((monthBudgets[c.id] ?? 0) - Math.max(0, spentByCategory.get(c.id) ?? 0)) * 100) / 100 })), 8)}>
				{#if remaining >= 0}
					<span class="meta-xs">reste</span> <span class="amount-md tabular">{formatEUR(remaining)}</span>
				{:else}
					<span class="amount-md tabular" style="color: var(--amber);">−{formatEUR(-remaining)}</span>
				{/if}
			</span>
			<span class="sep whitespace-nowrap" role="note" title={overList.length ? overList.map((c) => c.label).join(', ') : 'Aucune enveloppe dépassée'} onpointerenter={() => (lit = overList.length ? 'over' : null)} onpointerleave={() => (lit = null)}>
				<span class="tabular font-semibold" style={overList.length ? 'color: var(--amber);' : ''}>{overList.length}</span>
				<span class="meta-xs">enveloppe{overList.length > 1 ? 's' : ''} dépassée{overList.length > 1 ? 's' : ''}</span>
			</span>
			{#if savingsRate !== null}
				<span class="sep whitespace-nowrap" title="Part des revenus gardée sur le mois — Revenus {formatEUR(totals.income)} − dépenses {formatEUR(totals.expenses)} = {formatEUR(totals.net)}">
					<span class="meta-xs">taux d'épargne</span>
					<span class="tabular font-semibold" style={savingsRate < 0 ? 'color: var(--amber);' : ''}>{formatPct(savingsRate, 0)}</span>
				</span>
			{/if}
			{#if due.length > 0}
				<button type="button" class="ml-auto cursor-pointer whitespace-nowrap hover:underline" title="Échéancier jusqu'à la fin du mois — {due.map((i) => i.label).join(' · ')}" onclick={() => navigate('/echeancier')} onpointerenter={() => (lit = reservedBy.size ? 'reserved' : null)} onpointerleave={() => (lit = null)} onfocus={() => (lit = reservedBy.size ? 'reserved' : null)} onblur={() => (lit = null)}>
					<span class="meta-xs">À venir d'ici fin de mois :</span>
					<span class="tabular">{due.length} prélèvement{due.length > 1 ? 's' : ''} · <b class="font-semibold">{dueText}</b></span>
					<span class="text-secondary" aria-hidden="true">›</span>
				</button>
			{/if}
		</div>
		<Caption text={envelopesText} />
	</div>

	<!-- Customisable blocks on a 12-column grid (one column on small screens) -->
	<TileCanvas page="budget" defaults={BUDGET_BLOCKS}>
		{#each orderedIds('budget', BUDGET_BLOCKS) as id (id)}
			{#if id === 'cascade'}
				<Block page="budget" {id} defaults={BUDGET_BLOCKS} title="Le mois en cascade" size="XL" sizes={WIDE} elements={CASCADE_ELEMENTS}>
					{#snippet children(show, _size, box)}
						<h2 class="card-title mb-2">Le mois en cascade</h2>
						<MonthWaterfall month={budgetState.selectedMonth} showAmounts={show('montants')} height={box ? Math.max(160, Math.min(420, box.h - 36)) : 220} />
					{/snippet}
				</Block>
			{:else if id === 'objectifs'}
				<!-- Savings goals: only once there is one, or while one is being created -->
				{#if goalsState.goals.length > 0 || addingGoal}
					<Block page="budget" {id} defaults={BUDGET_BLOCKS} title="Objectifs d'épargne" size="XL" sizes={WIDE} elements={GOALS_ELEMENTS} bare>
						{#snippet children(show)}
							<div class="@container">
								{#await goalsSection then { default: GoalsSection }}
									<GoalsSection showPace={show('rythme')} showRing={show('anneau')} showAdjust={show('boutons')} columns={LIST_COLUMNS} onclose={() => (addingGoal = false)} />
								{/await}
							</div>
						{/snippet}
					</Block>
				{/if}
			{:else if id === 'vacances'}
				<!-- Holiday periods of the month shown (reclassification of variable spending) -->
				{#if monthPeriods.length > 0}
					<Block page="budget" {id} defaults={BUDGET_BLOCKS} title="Périodes de vacances" size="XL" sizes={WIDE} elements={VACATIONS_ELEMENTS} bare>
						{#snippet children(show, _size, box)}
							{#await vacationsSection then { default: VacationsSection }}
								<VacationsSection
									periods={monthPeriods}
									editingId={vacEditingId}
									showDates={show('dates')}
									showCount={show('operations')}
									showTotal={show('total')}
									fill={box?.h ?? null}
									onadd={(anchor) => vacEditor?.openAdd(anchor)}
									onedit={(anchor, p) => vacEditor?.openEdit(anchor, p)}
									onremove={(p) => vacEditor?.remove(p)}
								/>
							{/await}
						{/snippet}
					</Block>
				{/if}
			{:else if id === 'categories'}
				<!-- Envelope per category -->
				<Block page="budget" {id} defaults={BUDGET_BLOCKS} title="Enveloppes" size="XL" sizes={FULL} elements={CATEGORIES_ELEMENTS} bare class="hero-in-2">
					{#snippet children(show)}
						{@const shown = categoriesToShow(expenseCategories, (c) => budgetState.budgets[c as CategoryId] ?? 0, (c) => spentByCategory.get(c as CategoryId) ?? 0, show('vides'), touched)}
						{@const masked = expenseCategories.length - shown.length}
						<section class="envelopes @container pt-3" data-lit={lit ?? undefined} use:contextActions={() => envelopesMenu(show('indexation'))}>
							<h2 class="card-title mb-2" bind:this={envelopesHeading} title={pace?.kind === 'allowance' && show('rythme') ? "Trait fin à travers les enveloppes du quotidien — Ce qu'une dépense régulière aurait atteint aujourd'hui ; la marge sous ce rythme est teintée" : undefined}>Enveloppes</h2>
							{#if show('indexation')}<BudgetIndexation bind:this={indexation} />{/if}
							{#if shown.length > 0}
								<EnvelopeTable categories={shown} budgets={monthBudgets} spentBy={spentByCategory} trendBy={trendByCategory} {trendMonths} {paceAtOf} {paceDay} paceDays={daysInMonth(budgetState.selectedMonth)} {reservedBy} {advice} showDetail={show('detail')} showPercent={show('pourcentage')} showPace={show('rythme')} showTrend={show('tendance')} />
							{/if}
							{#if masked > 0}
								<p class="meta-xs mt-2">
									{masked} catégorie{masked > 1 ? 's' : ''} sans budget ni dépense masquée{masked > 1 ? 's' : ''} ·
									<button type="button" class="cursor-pointer underline-offset-2 hover:text-[var(--accent)] hover:underline" onclick={() => setBlockElement('budget', 'categories', 'vides', true)}>Afficher</button>
								</p>
							{/if}
						</section>
					{/snippet}
				</Block>
			{:else if id === 'conseils'}
				<!-- Envelope advice (recalibrated 50/30/20): only once there is advice, like before the blocks -->
				{#await advisorLib then { buildAdvice }}
					{@const advice = buildAdvice(getBudgetTransactions(), budgetState.overrides, budgetState.budgets, getMerchantCategoryMap())}
					{#if advice}
						<Block page="budget" {id} defaults={BUDGET_BLOCKS} title="Conseils" size="XL" sizes={WIDE} elements={ADVICE_ELEMENTS} bare>
							{#snippet children(show, _size, box)}
								<!-- The card stretches to the bottom of a tile whose height is set -->
								<div class="@container *:min-h-[var(--tile-fill)]" style={box ? `--tile-fill: ${box.h}px;` : ''}>
									{#await advisorCard then { default: AdvisorCard }}
										<AdvisorCard {advice} showBasis={show('base')} showList={show('liste')} showCapacity={show('capacite')} showApplyAll={show('appliquer')} />
									{/await}
								</div>
							{/snippet}
						</Block>
					{/if}
				{/await}
			{/if}
		{/each}
	</TileCanvas>

	{#await vacationEditor then { default: VacationEditor }}
		<VacationEditor bind:this={vacEditor} bind:editingId={vacEditingId} />
	{/await}
{/if}

<style>
	.summary .sep::before {
		content: '·';
		margin-right: 0.75rem;
		color: var(--text-2);
	}

	.summary .lead {
		line-height: 0;
	}

	.envelopes :global([data-envelope-row]) {
		transition: opacity 140ms ease-out;
	}

	.envelopes[data-lit='over'] :global([data-envelope-row]:not([data-over])),
	.envelopes[data-lit='reserved'] :global([data-envelope-row]:not([data-reserved])) {
		opacity: 0.32;
	}

	@media (prefers-reduced-motion: reduce) {
		.envelopes :global([data-envelope-row]) {
			transition: none;
		}
	}
</style>
