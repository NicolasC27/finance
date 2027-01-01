<script lang="ts">
	import SpendingCalendar from '$lib/components/SpendingCalendar.svelte';
	import { segmented } from '$lib/actions/segmented';
	import type { CategoryId, Transaction } from '$lib/types';
	import { CATEGORIES, categorize, getCategory, isWealthMovement } from '$lib/categories';
	import { SUBCATEGORIES, subcategorize } from '$lib/subcategories';
	import { budgetState } from '$lib/budget.svelte';
	import { getTransactions, getMerchantCategoryMap } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { latestMerchantQuery } from '$lib/merchantSearch';
	import { monthDrivers, monthlyAnalytics, movingAverage, pctChange, savingsMonths } from '$lib/analytics';
	import { flowKind, isExpenseCategory } from '$lib/flow';
	import { lastFlowDate } from '$lib/totals';
	import { buildSankeyFlows, type SankeyNode } from '$lib/sankey';
	import SankeyFlow from '$lib/components/SankeyFlow.svelte';
	import MonthRange from '$lib/components/MonthRange.svelte';
	import { dayMonth, meanOver, partialMonthIndexes } from '$lib/freshness';
	import FreshnessChip from '$lib/components/FreshnessChip.svelte';
	import { detectRecurring, normalizeLabel, todayIso } from '$lib/forecast';
	import { formatEUR, formatEURCompact, formatMonth, formatPct } from '$lib/format';
	import { uiState } from '$lib/ui.svelte';
	import { merchantKey, merchantLabel } from '$lib/merchant';
	import { isPending, spendAmount } from '$lib/data';
	import { formatDate } from '$lib/format';
	import { periodBoundsOf, periodKeyOf, periodRangeOf } from '$lib/period.svelte';
	import { navigate, pageSnapshot } from '$lib/router.svelte';
	import PageHeader from '$lib/components/PageHeader.svelte';
	import Caption from '$lib/components/Caption.svelte';
	import { monthSavingsCaption, savingsCaption } from '$lib/captions';
	import { monthName } from '$lib/report';
	import ModuleOptionsButton from '$lib/components/ModuleOptionsButton.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import MultiLineChart, { type LineSeries } from '$lib/components/MultiLineChart.svelte';
	import MonthBars from '$lib/components/MonthBars.svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import SubscriptionsCard from '$lib/components/SubscriptionsCard.svelte';
	import InflationCard from '$lib/components/InflationCard.svelte';
	import { blockPrefs, orderedIds, isFullscreen } from '$lib/layout.svelte';
	import { isElementShown, type BlockElement, type BlockSize } from '$lib/layoutModel';
	import { chartHeight } from '$lib/tileGrid';

	const BLOCKS = ['savings', 'flows', 'curves', 'merchants', 'subscriptions', 'calendar', 'inflation'] as const;

	/** Optional elements of each Analyse block (the user can hide them). */
	const SAVINGS_ELEMENTS: BlockElement[] = [
		{ id: 'chiffres', label: 'Solde moyen et taux' },
		{ id: 'kraken', label: 'Épargne investie (Kraken)' },
		{ id: 'pourquoi', label: 'Pourquoi ce mois ?' }
	];
	const CURVES_ELEMENTS: BlockElement[] = [
		{ id: 'series', label: 'Choix des séries' },
		{ id: 'moyenne', label: 'Ligne de moyenne' }
	];
	const FLOWS_ELEMENTS: BlockElement[] = [{ id: 'mois', label: 'Frise des mois' }];
	const MERCHANTS_ELEMENTS: BlockElement[] = [{ id: 'filtre', label: 'Filtre' }];
	const CALENDAR_ELEMENTS: BlockElement[] = [
		{ id: 'resume', label: 'Jours sans dépense' },
		{ id: 'legende', label: 'Légende' }
	];
	const SUBSCRIPTIONS_ELEMENTS: BlockElement[] = [
		{ id: 'resume', label: 'Résumé (total, alertes)' },
		{ id: 'alertes', label: 'Alertes' }
	];
	const WIDE: readonly BlockSize[] = ['M', 'L', 'XL'];
	const MERCHANTS_FIRST = 8;

	/** Heights of what sits above and below the two charts: with a set tile height, each chart takes what is left. */
	let savingsTop = $state(0);
	let savingsBottom = $state(0);
	let curvesTop = $state(0);
	let curvesBottom = $state(0);
	let flowsTop = $state(0);

	/**
	 * Analyse page: one period (6, 12, 24 months or the whole history) drives the savings bars, the
	 * curves, the merchants and the calendar's weeks; inflation and subscriptions name their own span.
	 * Pairs side by side so the page holds on one screen: savings and curves, merchants and
	 * subscriptions, calendar and inflation.
	 */

	const UI_KEY = 'budget:analyse-ui';
	type Period = 6 | 12 | 24 | 0;
	interface Ui {
		period: Period;
		series: string[];
		smooth: boolean;
	}
	function loadUi(): Ui {
		try {
			const raw = localStorage.getItem(UI_KEY);
			if (raw) {
				const p = JSON.parse(raw) as Partial<Ui>;
				return { period: ([6, 12, 24, 0] as Period[]).includes(p.period as Period) ? (p.period as Period) : 12, series: Array.isArray(p.series) ? p.series : ['expenses', 'alimentation'], smooth: !!p.smooth };
			}
		} catch {
		}
		return { period: 12, series: ['expenses', 'alimentation'], smooth: false };
	}
	const initial = loadUi();
	let period = $state<Period>(initial.period);
	let selected = $state<string[]>(initial.series);
	let smooth = $state(initial.smooth);
	$effect(() => {
		try {
			localStorage.setItem(UI_KEY, JSON.stringify({ period, series: selected, smooth }));
		} catch {
		}
	});

	const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
	const subOf = (tx: Transaction) => subcategorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

	const data = $derived(monthlyAnalytics(getBudgetTransactions(), getTransactions(), catOf, subOf, period || undefined, { keyOf: periodKeyOf, range: periodRangeOf }));
	const hasData = $derived(data.months.length >= 2);

	// ---- Savings ----
	/**
	 * Partial months (running, or an import that stops before the month's end) are drawn as outlines
	 * and months with spending but no income imported in grey: both stay out of the average, the rate
	 * and the best/worst month (a missing salary is not a deficit).
	 */
	const lastData = $derived(lastFlowDate(getBudgetTransactions()));
	const partial = $derived(partialMonthIndexes(data.months, lastData, todayIso()));
	const partialTitle = $derived(lastData ? `Relevé partiel, jusqu'au ${dayMonth(lastData)} : hors moyenne` : '');
	const kept = $derived(savingsMonths(data, partial));
	const statIdx = $derived(kept.kept);
	const noIncome = $derived(kept.noIncome);
	const NO_INCOME_TITLE = 'Aucun revenu importé ce mois : hors moyenne et taux';
	const savingsStats = $derived.by(() => {
		let total = 0;
		let best: { index: number; value: number } | null = null;
		let worst: { index: number; value: number } | null = null;
		for (const i of statIdx) {
			const v = data.savings[i]!;
			total += v;
			if (!best || v > best.value) best = { index: i, value: v };
			if (!worst || v < worst.value) worst = { index: i, value: v };
		}
		return { total: Math.round(total * 100) / 100, best, worst };
	});
	const investedTotal = $derived(data.invested.reduce((a, b) => a + b, 0));
	const incomeTotal = $derived(statIdx.reduce((a, i) => a + data.income[i]!, 0));
	const avgRate = $derived(incomeTotal > 0 ? Math.round((savingsStats.total / incomeTotal) * 1000) / 10 : null);
	const avgSavings = $derived(meanOver(data.savings, statIdx));
	/** Magazine caption under the savings bars (#229). */
	const savingsText = $derived(
		savingsCaption({
			months: statIdx.length,
			average: avgSavings,
			rate: avgRate,
			best: savingsStats.best && savingsStats.best.value > 0 ? { monthName: monthName(data.months[savingsStats.best.index]!), amount: savingsStats.best.value } : null
		})
	);
	const signed = (v: number) => `${v >= 0 ? '+' : '−'}${formatEUR(Math.abs(v))}`;
	const averageTitle = $derived(
		[
			`Revenus − dépenses, moyenne de ${statIdx.length} mois complets — Virements internes exclus`,
			`Cumul : ${signed(savingsStats.total)}`,
			savingsStats.best && savingsStats.worst ? `Meilleur mois : ${formatMonth(data.months[savingsStats.best.index]!)} (${signed(savingsStats.best.value)}) · pire : ${formatMonth(data.months[savingsStats.worst.index]!)} (${signed(savingsStats.worst.value)})` : '',
			partial.length ? partialTitle : '',
			noIncome.length ? `${noIncome.length} mois sans revenu importé exclu${noIncome.length > 1 ? 's' : ''} : ${noIncome.map((i) => formatMonth(data.months[i]!)).join(', ')}` : ''
		]
			.filter(Boolean)
			.join('\n')
	);

	// ---- « Pourquoi ce mois ? » ----
	/** Complete months with spending: the reference of each category's usual level. */
	const spendIdx = $derived(data.months.map((_, i) => i).filter((i) => !partial.includes(i) && data.expenses[i] !== 0));
	const expenseSeries = $derived(Object.fromEntries(Object.entries(data.byCategory).filter(([id]) => isExpenseCategory(id as CategoryId))) as Record<string, number[]>);
	let hoveredMonth = $state<number | null>(null);
	let pinnedMonth = $state<number | null>(null);
	$effect(() => {
		void period;
		pinnedMonth = null;
	});
	/** The month under the pointer: the block's figures and the page sentence read it while it is there. */
	const focusText = $derived(
		hoveredMonth !== null && data.months[hoveredMonth]
			? monthSavingsCaption({ monthName: formatMonth(data.months[hoveredMonth]!).toLowerCase(), savings: data.savings[hoveredMonth]!, rate: data.savingsRate[hoveredMonth] ?? null, partial: partial.includes(hoveredMonth) })
			: null
	);
	const whyMonth = $derived(hoveredMonth ?? pinnedMonth ?? spendIdx[spendIdx.length - 1] ?? null);
	const drivers = $derived(whyMonth === null || partial.includes(whyMonth) ? [] : monthDrivers(expenseSeries, whyMonth, spendIdx));
	function pinMonth(i: number) {
		pinnedMonth = pinnedMonth === i ? null : i;
	}

	// ---- « Où va l'argent » ----
	/**
	 * Flows over several months (the Rapport's Sankey), on the page period unless months were picked
	 * on the strip of the card; the money set aside shown in its parts, Kraken from the analytics
	 * (excluded from the budget scope), an envelope over its budget × months outlined amber.
	 */
	const history = $derived(period === 0 ? data : monthlyAnalytics(getBudgetTransactions(), getTransactions(), catOf, subOf, undefined, { keyOf: periodKeyOf, range: periodRangeOf }));
	let flowPick = $state<{ from: string; to: string } | null>(null);
	const flowSpan = $derived.by(() => {
		const last = history.months.length - 1;
		const page = { from: Math.max(0, history.months.length - data.months.length), to: last };
		if (!flowPick) return page;
		const from = history.months.indexOf(flowPick.from);
		const to = history.months.indexOf(flowPick.to);
		return from < 0 || to < from ? page : { from, to };
	});
	const flowMonths = $derived(history.months.slice(flowSpan.from, flowSpan.to + 1));
	const flowPartial = $derived(flowSpan.to === history.months.length - 1 && partial.includes(data.months.length - 1));
	const sankey = $derived(
		flowMonths.length > 0
			? buildSankeyFlows(getBudgetTransactions(), flowMonths, catOf, subOf, {
					splitSavings: true,
					invested: history.invested.slice(flowSpan.from, flowSpan.to + 1).reduce((a, b) => a + b, 0),
					budgets: budgetState.budgets,
					maxCategories: 11
				})
			: null
	);
	const flowPeriodLabel = $derived(
		flowMonths.length === 0 ? '' : flowMonths.length === 1 ? formatMonth(flowMonths[0]!) : `${formatMonth(flowMonths[0]!)} – ${formatMonth(flowMonths[flowMonths.length - 1]!)} (${flowMonths.length} mois)`
	);
	function pickFlowMonths(from: number, to: number) {
		flowPick = { from: history.months[from]!, to: history.months[to]! };
	}
	function setPeriod(p: Period) {
		period = p;
		flowPick = null;
	}
	/** A flow item opens Transactions on the period, narrowed to its category, subcategory or Kraken. */
	function openFlow(node: SankeyNode) {
		if (!node.categoryId || flowMonths.length === 0) return;
		uiState.txFilter = {
			categoryId: node.categoryId,
			...(node.subId ? { subId: node.subId } : {}),
			...(node.search ? { search: node.search } : {}),
			from: monthBounds(flowMonths[0]!).from,
			to: monthBounds(flowMonths[flowMonths.length - 1]!).to
		};
		navigate('/transactions');
	}

	// ---- Curves ----
	const SPECIAL: { id: string; label: string; color: string }[] = [
		{ id: 'expenses', label: 'Dépenses', color: 'var(--text-secondary)' },
		{ id: 'income', label: 'Revenus', color: 'var(--accent)' },
		{ id: 'savings', label: 'Épargne', color: '#5d94da' }
	];
	const categoriesWithData = $derived(CATEGORIES.filter((c) => isExpenseCategory(c.id) && (data.byCategory[c.id] ?? []).some((v) => v !== 0)));
	/** Subcategories of the selected categories that have data. */
	const subsAvailable = $derived(
		SUBCATEGORIES.filter((s) => selected.includes(s.categoryId) && (data.bySub[s.id] ?? []).some((v) => v !== 0)).map((s) => ({ ...s, color: getCategory(s.categoryId).color }))
	);

	function valuesOf(id: string): number[] | null {
		if (id === 'expenses') return data.expenses;
		if (id === 'income') return data.income;
		if (id === 'savings') return data.savings;
		if (id in data.byCategory) return data.byCategory[id as CategoryId]!;
		if (id in data.bySub) return data.bySub[id]!;
		return null;
	}
	function labelOf(id: string): string {
		return SPECIAL.find((s) => s.id === id)?.label ?? SUBCATEGORIES.find((s) => s.id === id)?.label ?? getCategory(id as CategoryId).label;
	}
	function colorOf(id: string): string {
		const sp = SPECIAL.find((s) => s.id === id);
		if (sp) return sp.color;
		const sub = SUBCATEGORIES.find((s) => s.id === id);
		if (sub) return mix(getCategory(sub.categoryId).color);
		return getCategory(id as CategoryId).color;
	}
	/** Lighter variant of a category colour (subcategory). */
	function mix(hex: string): string {
		return `color-mix(in oklch, ${hex} 70%, white)`;
	}

	const series = $derived.by((): LineSeries[] => {
		const out: LineSeries[] = [];
		for (const id of selected) {
			const values = valuesOf(id);
			if (!values) continue;
			out.push({ id, label: labelOf(id), color: colorOf(id), values });
			if (smooth) out.push({ id: `${id}:ma`, label: `${labelOf(id)} (moy. 3 mois)`, color: colorOf(id), values: movingAverage(values, 3), dashed: true });
		}
		return out;
	});
	const shownSeries = $derived(selected.filter((id) => valuesOf(id) !== null));

	function toggle(id: string) {
		selected = selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id];
	}
	/** Series picker folded behind one chip: the selected series stay visible as chips. */
	let pickerOpen = $state(false);
	let picker = $state<HTMLElement | null>(null);
	function closePicker(e: PointerEvent) {
		if (pickerOpen && picker && !picker.contains(e.target as Node)) pickerOpen = false;
	}

	// ---- Navigation to Transactions ----
	function monthBounds(key: string): { from: string; to: string } {
		const [from, to] = periodBoundsOf(key);
		return { from, to };
	}
	function openMonth(i: number, id?: string) {
		const b = monthBounds(data.months[i]!);
		const filter: NonNullable<typeof uiState.txFilter> = { ...b };
		if (id && id !== 'expenses' && id !== 'savings') {
			if (id === 'income') filter.categoryId = 'revenus';
			else if (id in data.byCategory) filter.categoryId = id as CategoryId;
			else {
				const sub = SUBCATEGORIES.find((s) => s.id === id);
				if (sub) {
					filter.categoryId = sub.categoryId;
					filter.subId = sub.id;
				}
			}
		}
		uiState.txFilter = filter;
		navigate('/transactions');
	}
	/** Click on the chart: the first selected series gives the category filter. */
	function pickFromChart(i: number) {
		openMonth(i, selected[0]);
	}

	// ---- Fixed charges (Subscriptions), kept out of the merchants ----
	const confirmed = $derived(getBudgetTransactions().filter((tx) => !isPending(tx) && !isWealthMovement(tx)));
	const recurring = $derived(lastData ? detectRecurring(confirmed, budgetState.overrides, lastData, getMerchantCategoryMap()).filter((r) => r.kind === 'debit' && flowKind(r.categoryId) === 'expense') : []);
	const fixedKeys = $derived(new Set(recurring.filter((r) => r.fixed && r.active).map((r) => r.key)));

	// ---- By merchant ----
	interface MerchantRow {
		key: string;
		label: string;
		count: number;
		total: number;
		avg: number;
		last: string;
		category: CategoryId;
	}
	let merchantQuery = $state('');
	let filterOpen = $state(false);
	/** The filter only applies while its field is shown: hiding the field never leaves a hidden filter on. */
	const merchantFilterShown = $derived(isElementShown(blockPrefs('analyse', 'merchants'), 'filtre', MERCHANTS_ELEMENTS));
	/** Spending per merchant over the period, fixed charges left out (Subscriptions lists them); purchases count debits only. */
	const allMerchants = $derived.by((): MerchantRow[] => {
		if (data.months.length === 0) return [];
		const first = data.months[0]!;
		const acc = new Map<string, { label: string; count: number; total: number; last: string; cats: Map<CategoryId, number> }>();
		for (const tx of getBudgetTransactions()) {
			if (isPending(tx) || isWealthMovement(tx)) continue;
			const mk = periodKeyOf(tx.booking_date);
			if (mk < first || mk > data.months[data.months.length - 1]!) continue;
			const cat = catOf(tx);
			const sp = spendAmount(tx, cat);
			if (sp === null || sp === 0) continue;
			if (fixedKeys.has(normalizeLabel(tx))) continue;
			const key = merchantKey(tx.remittance_information);
			if (!key) continue;
			const e = acc.get(key) ?? { label: merchantLabel(tx.remittance_information), count: 0, total: 0, last: '', cats: new Map() };
			if (sp > 0) e.count++;
			e.total += sp;
			if (tx.booking_date > e.last) e.last = tx.booking_date;
			e.cats.set(cat, (e.cats.get(cat) ?? 0) + sp);
			acc.set(key, e);
		}
		return [...acc.entries()]
			.map(([key, e]) => {
				const category = [...e.cats.entries()].sort((x, y) => y[1] - x[1])[0]![0];
				return { key, label: e.label, count: e.count, total: Math.round(e.total * 100) / 100, avg: e.count ? Math.round((e.total / e.count) * 100) / 100 : 0, last: e.last, category };
			})
			.filter((r) => r.total > 0)
			.sort((x, y) => y.total - x.total);
	});
	const merchantsTotal = $derived(allMerchants.reduce((a, r) => a + r.total, 0));
	const merchants = $derived.by(() => {
		const q = merchantFilterShown ? merchantQuery.trim().toLowerCase() : '';
		return q ? allMerchants.filter((r) => r.label.toLowerCase().includes(q)) : allMerchants;
	});
	let merchantsShown = $state(MERCHANTS_FIRST);
	/** Back, Forward and a reload bring back the merchant filter, the rows shown and the months picked for the flows (period, series and smoothing are already kept in localStorage). */
	pageSnapshot(
		'analysis',
		() => ({ merchantQuery, merchantsShown, flowPick }),
		(saved) => {
			if (typeof saved?.merchantQuery === 'string') {
				merchantQuery = saved.merchantQuery;
				filterOpen = merchantQuery !== '';
			}
			if (typeof saved?.merchantsShown === 'number' && saved.merchantsShown >= MERCHANTS_FIRST) merchantsShown = saved.merchantsShown;
			const pick = saved?.flowPick as { from?: unknown; to?: unknown } | null | undefined;
			if (pick && typeof pick.from === 'string' && typeof pick.to === 'string') flowPick = { from: pick.from, to: pick.to };
		}
	);
	function openMerchant(r: MerchantRow) {
		uiState.txSearch = latestMerchantQuery(getBudgetTransactions().filter((tx) => !isPending(tx) && merchantKey(tx.remittance_information) === r.key)) || r.label;
		navigate('/transactions');
	}
	const merchantTitle = (r: MerchantRow) => `${getCategory(r.category).label} · ${r.count} achat${r.count > 1 ? 's' : ''} · moy. ${formatEUR(r.avg)} · dernier le ${formatDate(r.last)}`;
	const sharePct = (v: number) => (merchantsTotal > 0 ? Math.round((v / merchantsTotal) * 1000) / 10 : 0);

	const deltaColor = (d: number | null, invert: boolean) => (d === null || Math.abs(d) < 0.05 ? 'var(--text-secondary)' : (d > 0) !== invert ? 'var(--amber)' : 'var(--gain)');
</script>

<svelte:window onpointerdown={closePicker} />

<PageHeader title="Analyse" class="mb-4" sentence={hasData ? (focusText ?? savingsText) : null}>
	{#snippet tools()}
		<div class="flex items-center gap-1" role="group" aria-label="Période" use:segmented>
			{#each [[6, '6 mois'], [12, '12 mois'], [24, '24 mois'], [0, 'Tout']] as [p, label] (p)}
				<button type="button" class="chip cursor-pointer {period === p ? 'chip-accent' : 'chip-muted'}" aria-pressed={period === p} onclick={() => setPeriod(p as Period)}>{label}</button>
			{/each}
		</div>
		<ModuleOptionsButton module="analyse" />
	{/snippet}
</PageHeader>

{#if !hasData}
	<section class="card p-4">
		<EmptyState inline icon="import" title="Pas assez d'historique" text="Il faut au moins deux mois d'opérations. Importez un export Crédit Mutuel plus long depuis Transactions." />
	</section>
{:else}
	<!-- Customisable blocks on a 12-column grid (one column on small screens) -->
	<TileCanvas page="analyse" defaults={BLOCKS}>
		{#each orderedIds('analyse', BLOCKS) as id (id)}
			{#if id === 'savings'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Épargne par mois" size="M" sizes={WIDE} elements={SAVINGS_ELEMENTS} class="hero-in-1">
					{#snippet children(show, _size, box)}
						<div class="flow-root" bind:clientHeight={savingsTop}>
							<div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
								<h2 class="label-xs" title="Revenus − dépenses du mois — Virements internes exclus{show('kraken') && investedTotal > 0 ? ' ; barre fine : virements vers Kraken (épargne investie, hors dépenses)' : ''}">Épargne par mois</h2>
								<div class="flex flex-wrap items-baseline gap-x-4 gap-y-1">
									{#if show('chiffres')}
										{@const focus = hoveredMonth !== null && data.months[hoveredMonth] ? hoveredMonth : null}
										{@const lead = focus === null ? avgSavings : data.savings[focus]!}
										{@const rate = focus === null ? avgRate : (data.savingsRate[focus] ?? null)}
										<span title={averageTitle}><span class="meta-xs inline-block min-w-[9.6em]">{focus === null ? 'Solde moyen / mois' : formatMonth(data.months[focus]!)}</span> <span class="amount-md inline-block min-w-[6.6em]" style="color: {lead >= 0 ? 'var(--gain)' : 'var(--amber)'};">{signed(lead)}</span></span>
										<span title="Solde cumulé ÷ revenus des mêmes mois — Mois sans revenu importé exclus"><span class="meta-xs">Taux</span> <span class="amount-md inline-block min-w-[3.6em]">{rate === null ? '—' : formatPct(rate, 1)}</span></span>
									{/if}
									{#if show('kraken') && investedTotal > 0}
										<span title="Virements vers Kraken sur la période : épargne investie, hors dépenses (barre fine)"><span class="meta-xs">Kraken</span> <span class="amount-md">{formatEURCompact(investedTotal)}</span></span>
									{/if}
								</div>
							</div>
						</div>
						<MonthBars
							months={data.months}
							values={data.savings}
							income={data.income}
							expenses={data.expenses}
							secondary={show('kraken') ? data.invested : []}
							secondaryLabel="Vers Kraken"
							{partial}
							{partialTitle}
							flagged={noIncome}
							flaggedTitle={NO_INCOME_TITLE}
							mean={avgSavings}
							active={show('pourquoi') ? pinnedMonth : null}
							height={isFullscreen('analyse', 'savings') ? 420 : chartHeight(box, savingsTop, savingsBottom, 170)}
							onHover={(i) => (hoveredMonth = i)}
							onPick={(i) => (show('pourquoi') ? pinMonth(i) : openMonth(i))}
						/>
						<Caption text={savingsText} />
						<div class="flow-root" bind:clientHeight={savingsBottom}>
							{#if show('pourquoi') && whyMonth !== null}
								<div class="mt-2 flex min-h-6 flex-wrap items-center gap-1.5 text-xs" title="Pourquoi ce mois ? — Les catégories les plus éloignées de leur médiane sur les mois complets de la période">
									<button type="button" class="cursor-pointer font-medium hover:underline" title="Voir les opérations de {formatMonth(data.months[whyMonth]!).toLowerCase()}" onclick={() => openMonth(whyMonth!)}>{formatMonth(data.months[whyMonth]!)}</button>
									{#if partial.includes(whyMonth)}
										<span class="meta-xs">{partialTitle}</span>
									{:else if drivers.length === 0}
										<span class="meta-xs">{spendIdx.length < 4 ? 'Pas assez de mois complets pour comparer' : 'Aucune catégorie loin de sa normale'}</span>
									{:else}
										{#each drivers as d (d.id)}
											<button
												type="button"
												class="chip chip-muted cursor-pointer tabular"
												title="{getCategory(d.id as CategoryId).label} : {formatEUR(d.value)} ce mois — Médiane des autres mois complets : {formatEUR(d.median)}"
												onclick={() => openMonth(whyMonth!, d.id)}
											>
												<span class="inline-block h-2 w-2 rounded-full" style="background-color: {getCategory(d.id as CategoryId).color};"></span>{getCategory(d.id as CategoryId).label}
												<span style="color: {d.delta > 0 ? 'var(--amber)' : 'var(--gain)'};">{d.delta > 0 ? '+' : '−'}{formatEURCompact(Math.abs(d.delta))}</span>
											</button>
										{/each}
										<span class="meta-xs">vs ta normale</span>
									{/if}
								</div>
							{/if}
						</div>
					{/snippet}
				</Block>
			{:else if id === 'flows'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Où va l'argent" size="M" sizes={WIDE} elements={FLOWS_ELEMENTS} class="hero-in-2">
					{#snippet children(show, _size, box)}
						<div class="flow-root" bind:clientHeight={flowsTop}>
							<div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-2">
								<h2 class="label-xs" title="Revenus de la période → dépenses nettes par poste (remboursements déduits), épargne investie (Kraken), virements d'épargne, « Non affecté » resté sur le compte — Virements internes exclus. Survol : le détail ; clic sur un poste : ses opérations">Où va l'argent</h2>
								{#if sankey}
									<p class="meta-xs tabular" title="Revenus − dépenses sur la période"><span>{flowPeriodLabel}</span> · <span style="color: {sankey.net >= 0 ? 'var(--gain)' : 'var(--amber)'};">{signed(sankey.net)}</span></p>
								{/if}
							</div>
							{#if show('mois') && history.months.length > 1}
								<div class="mb-2 flex items-start gap-1.5">
									<MonthRange months={history.months} values={history.savings} from={flowSpan.from} to={flowSpan.to} label="Mois des flux" onPick={pickFlowMonths} />
									<button type="button" class="text-secondary shrink-0 cursor-pointer rounded px-1 hover:bg-[var(--surface-2)]" class:invisible={!flowPick} disabled={!flowPick} title="Revenir à la période de la page" aria-label="Revenir à la période de la page" onclick={() => (flowPick = null)}>↺</button>
								</div>
							{/if}
						</div>
						{#if sankey}
							<SankeyFlow flows={sankey} monthLabel={flowPeriodLabel} partial={flowPartial} height={isFullscreen('analyse', 'flows') ? 480 : box ? chartHeight(box, flowsTop, 0, 0, show('mois') ? 164 : 200) : undefined} compactBelow={440} onSelect={openFlow} />
						{:else}
							<p class="meta-xs">Aucun flux sur la période.</p>
						{/if}
					{/snippet}
				</Block>
			{:else if id === 'merchants'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Par commerçant" size="M" sizes={WIDE} elements={MERCHANTS_ELEMENTS} class="hero-in-3">
					{#snippet children(show)}
						<div class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
							<h2 class="label-xs" title="Dépenses de la période par commerçant — Charges fixes à part (Abonnements & prélèvements), remboursements déduits">Par commerçant</h2>
							<div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
								<p class="meta-xs tabular" title="{allMerchants.length} commerçants, {formatEUR(merchantsTotal)} sur la période — Hors charges fixes">{allMerchants.length} · {formatEUR(merchantsTotal)}</p>
								{#if show('filtre')}
									{#if filterOpen}
										<!-- svelte-ignore a11y_autofocus -->
										<input type="search" class="input-surface w-32 max-w-full" placeholder="Filtrer…" bind:value={merchantQuery} aria-label="Filtrer les commerçants" autofocus onblur={() => (filterOpen = merchantQuery !== '')} />
									{:else}
										<button type="button" class="btn btn-secondary btn-sm cursor-pointer" aria-label="Filtrer les commerçants" title="Filtrer les commerçants" onclick={() => (filterOpen = true)}>
											<svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="M10.5 10.5 14 14" stroke-linecap="round" /></svg>
										</button>
									{/if}
								{/if}
							</div>
						</div>
						{#if merchants.length === 0}
							<p class="meta-xs">Aucune dépense sur la période.</p>
						{:else}
							<table class="w-full text-xs">
								<thead>
									<tr class="text-left" style="color: var(--text-secondary);">
										<th class="py-1 pr-3 font-medium">Commerçant</th>
										<th class="tabular py-1 pr-3 text-right font-medium">Total</th>
										<th class="tabular w-px py-1 text-right font-medium" title="Part des dépenses de la période, hors charges fixes">Part</th>
									</tr>
								</thead>
								<tbody class="rows">
									{#each merchants.slice(0, merchantsShown) as r (r.key)}
										<tr class="row row-hover border-t" style="border-color: var(--border-subtle);" title={merchantTitle(r)}>
											<td class="max-w-0 truncate py-1 pr-3">
												<button type="button" class="block w-full cursor-pointer truncate text-left font-medium hover:underline" onclick={() => openMerchant(r)}><span class="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style="background-color: {getCategory(r.category).color};"></span>{r.label}</button>
											</td>
											<td class="tabular py-1 pr-3 text-right font-medium whitespace-nowrap">{formatEUR(r.total)}</td>
											<td class="tabular py-1 text-right whitespace-nowrap text-secondary">{sharePct(r.total).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</td>
										</tr>
									{/each}
								</tbody>
							</table>
							{#if merchants.length > merchantsShown}
								<button type="button" class="btn btn-secondary btn-sm mt-2" onclick={() => (merchantsShown += 25)}>Voir plus ({merchants.length - merchantsShown})</button>
							{/if}
						{/if}
					{/snippet}
				</Block>
			{:else if id === 'calendar'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Calendrier des dépenses" size="L" sizes={WIDE} elements={CALENDAR_ELEMENTS}>
					{#snippet children(show)}
						<SpendingCalendar from="{data.months[0]}-01" showSummary={show('resume')} showLegend={show('legende')} />
					{/snippet}
				</Block>
			{:else if id === 'subscriptions'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Abonnements & prélèvements" size="M" sizes={WIDE} elements={SUBSCRIPTIONS_ELEMENTS} class="hero-in-3">
					{#snippet children(show)}
						<SubscriptionsCard items={recurring} {confirmed} lastIso={lastData} showSummary={show('resume')} showAlerts={show('alertes')} />
					{/snippet}
				</Block>
			{:else if id === 'inflation'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Inflation" size="S" sizes={WIDE} class="hero-in-3">
					{#snippet children()}
						<InflationCard />
					{/snippet}
				</Block>
			{:else if id === 'curves'}
				<Block page="analyse" {id} defaults={BLOCKS} title="Courbes mensuelles" size="M" sizes={WIDE} elements={CURVES_ELEMENTS} class="hero-in-2">
					{#snippet children(show, _size, box)}
						{@const full = isFullscreen('analyse', 'curves')}
						<div class="flow-root" bind:clientHeight={curvesTop}>
							<div class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
								<h2 class="label-xs" title={show('moyenne') && !smooth ? 'Pointillés : moyenne des mois complets de la période' : undefined}>Courbes mensuelles</h2>
								{#if show('series')}
									<div class="relative flex flex-wrap items-center justify-end gap-1" role="group" aria-label="Séries" bind:this={picker}>
										{#each shownSeries as sid (sid)}
											<button type="button" class="chip chip-muted cursor-pointer" title="Retirer « {labelOf(sid)} »" onclick={() => toggle(sid)}>
												<span class="inline-block h-2 w-2 rounded-full" style="background-color: {colorOf(sid)};"></span>{labelOf(sid)}
											</button>
										{/each}
										{#if smooth}<button type="button" class="chip chip-muted cursor-pointer" title="Retirer le lissage" onclick={() => (smooth = false)}>lissé</button>{/if}
										<button type="button" class="chip chip-outline cursor-pointer" aria-expanded={pickerOpen} aria-haspopup="true" title="Choisir les séries" onclick={() => (pickerOpen = !pickerOpen)}>+</button>
										{#if pickerOpen}
											<div class="card absolute top-full right-0 z-30 mt-1 w-72 p-3 shadow-lg">
												<div class="flex flex-wrap gap-1">
													{#each SPECIAL as s (s.id)}
														<button type="button" class="chip cursor-pointer {selected.includes(s.id) ? 'chip-accent' : 'chip-muted'}" aria-pressed={selected.includes(s.id)} onclick={() => toggle(s.id)}>{s.label}</button>
													{/each}
													<button type="button" class="chip cursor-pointer {smooth ? 'chip-accent' : 'chip-muted'}" aria-pressed={smooth} title="Moyenne mobile sur 3 mois, en pointillés" onclick={() => (smooth = !smooth)}>lissé 3 mois</button>
												</div>
												<div class="mt-2 flex flex-wrap gap-1">
													{#each categoriesWithData as c (c.id)}
														<button type="button" class="chip cursor-pointer {selected.includes(c.id) ? 'chip-accent' : 'chip-muted'}" aria-pressed={selected.includes(c.id)} onclick={() => toggle(c.id)}>
															<span class="inline-block h-2 w-2 rounded-full" style="background-color: {c.color};"></span>{c.label}
														</button>
													{/each}
												</div>
												{#if subsAvailable.length > 0}
													<div class="mt-2 flex flex-wrap gap-1" aria-label="Sous-catégories">
														{#each subsAvailable as s (s.id)}
															<button type="button" class="chip cursor-pointer {selected.includes(s.id) ? 'chip-accent' : 'chip-outline'}" aria-pressed={selected.includes(s.id)} onclick={() => toggle(s.id)}>
																<span class="inline-block h-1.5 w-1.5 rounded-full" style="background-color: {s.color};"></span>{s.label}
															</button>
														{/each}
													</div>
												{/if}
											</div>
										{/if}
									</div>
								{/if}
							</div>
						</div>
						<MultiLineChart months={data.months} {series} height={full ? 480 : chartHeight(box, curvesTop, curvesBottom, 200, 120)} showMean={show('moyenne') && !smooth} {partial} {partialTitle} meanOver={statIdx} onPick={pickFromChart} />
						<div class="flow-root" bind:clientHeight={curvesBottom}>
							{#if full && series.length > 0}
								<div class="mt-3 overflow-x-auto">
									<table class="w-full text-xs">
										<thead>
											<tr class="text-left" style="color: var(--text-secondary);">
												<th class="sticky left-0 py-1 pr-3 font-medium" style="background-color: var(--surface);">Série</th>
												{#each data.months as m, mi (m)}
													<th class="tabular py-1 pr-3 text-right font-medium whitespace-nowrap capitalize" title={partial.includes(mi) ? partialTitle : undefined}>{formatMonth(m).replace(/^(\w+)\.? (\d{4})$/, '$1 $2')}{partial.includes(mi) ? ' *' : ''}</th>
												{/each}
												<th class="tabular py-1 text-right font-medium">Moy.</th>
											</tr>
										</thead>
										<tbody>
											{#each series.filter((s) => !s.dashed) as s (s.id)}
												{@const invert = s.id === 'income' || s.id === 'savings'}
												<tr class="border-t" style="border-color: var(--border-subtle);">
													<td class="sticky left-0 py-1.5 pr-3 font-medium whitespace-nowrap" style="background-color: var(--surface);">
														<span class="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style="background-color: {s.color};"></span>{s.label}
													</td>
													{#each s.values as v, i (data.months[i])}
														{@const d = i > 0 && !partial.includes(i) && !partial.includes(i - 1) && v * s.values[i - 1]! >= 0 ? pctChange(v, s.values[i - 1]!) : null}
														<td class="tabular py-1.5 pr-3 text-right whitespace-nowrap">
															<button type="button" class="cursor-pointer hover:underline" onclick={() => openMonth(i, s.id)}>{formatEUR(v)}</button>
															{#if d !== null}
																<span class="ml-1 text-[10px]" style="color: {deltaColor(d, invert)};">{d > 0 ? '+' : ''}{d.toLocaleString('fr-FR', { maximumFractionDigits: 0 })} %</span>
															{/if}
														</td>
													{/each}
													<td class="tabular py-1.5 text-right font-medium">{formatEUR(meanOver(s.values, statIdx))}</td>
												</tr>
											{/each}
										</tbody>
									</table>
								</div>
							{/if}
						</div>
					{/snippet}
				</Block>
			{/if}
		{/each}
	</TileCanvas>
{/if}
