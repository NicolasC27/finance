<script lang="ts">
	import LeadAmount from '$lib/components/LeadAmount.svelte';
	import WeeklyReviewPill from '$lib/components/WeeklyReviewPill.svelte';
	import CultureRequestPill from '$lib/components/CultureRequestPill.svelte';
	import RefundsCard from '$lib/components/RefundsCard.svelte';
	import EmergencyFundCard from '$lib/components/EmergencyFundCard.svelte';
	import { segmented } from '$lib/actions/segmented';
	import type { CategoryId, Transaction } from '$lib/types';
	import { isPending, isPlannedInstalment, signedAmount, spendAmount, cumulativeBalance, isBankTx } from '$lib/data';
	import { accountOf } from '$lib/scope';
	import { flowKind } from '$lib/flow';
	import { monthTotals, monthSpend, monthCutoffDay, lastFlowDate, isBudgetFlow, daysInMonth, expenseBudgetTotal, dailyCumulativeSpend } from '$lib/totals';
	import { dataFreshness, isMonthClosed } from '$lib/freshness';
	import { categorize, getCategory, isWealthMovement, txKey } from '$lib/categories';
	import { getSubcategory, subcategorize } from '$lib/subcategories';
	import { lighten } from '$lib/color';
	import { budgetState } from '$lib/budget.svelte';
	import { getTransactions, getMerchantCategoryMap, txState } from '$lib/store.svelte';
	import { getBudgetTransactions } from '$lib/transfers.svelte';
	import { getAccountsView } from '$lib/wealth.svelte';
	import { onMount, tick, untrack } from 'svelte';
	import Block from '$lib/components/Block.svelte';
	import TileCanvas from '$lib/components/TileCanvas.svelte';
	import MonthTasks from '$lib/components/MonthTasks.svelte';
	import type { BlockElement } from '$lib/layoutModel';
	import NotesCard from '$lib/components/NotesCard.svelte';
	import SavingsGoalCard from '$lib/components/SavingsGoalCard.svelte';
	import { orderedIds, isFullscreen, storeByDefault, layoutState, setFullscreen } from '$lib/layout.svelte';
	import { DASHBOARD_DETAIL_BLOCKS, DASHBOARD_KPI_BLOCKS, DASHBOARD_MAIN_BLOCKS } from '$lib/layoutModel';
	import { isSectionCollapsed, toggleSectionCollapse } from '$lib/ui.svelte';
	import { formatMonth, formatPayDay, formatEUR, sensitiveEUR } from '$lib/format';
	import { periodBoundsOf, periodKeyOf, prevPeriodKeyOf } from '$lib/period.svelte';
	import { formatPeriodLong, inPeriod, isPayPeriodKey, periodEnded, periodPhrase } from '$lib/period';
	import { merchantSearchQuery } from '$lib/merchantSearch';
	import { buildEditorialSummary, monthName as reportMonthName } from '$lib/report';
	import { shiftMonthKey } from '$lib/insights';
	import { biggestSpend, monthCaption } from '$lib/captions';
	import { listLabel } from '$lib/merchantSearch';
	import { isPrivateTx, PRIVATE_LABEL } from '$lib/txPrivate.svelte';
	import Caption from '$lib/components/Caption.svelte';
	import MonthNavigator from '$lib/components/MonthNavigator.svelte';
	import BalanceChart, { type ChartAnnotation } from '$lib/components/BalanceChart.svelte';
	import TransactionRow from '$lib/components/TransactionRow.svelte';
	import QuickEntryRow from '$lib/components/QuickEntryRow.svelte';
	import CategoryDonut, { type DonutSlice } from '$lib/components/CategoryDonut.svelte';
	import InsightsCard from '$lib/components/InsightsCard.svelte';
	import GlanceHero from '$lib/components/GlanceHero.svelte';
	import FreshnessChip from '$lib/components/FreshnessChip.svelte';
	import VisitLine from '$lib/components/VisitLine.svelte';
	import MonthRibbon from '$lib/components/MonthRibbon.svelte';
	import { buildRibbon, ribbonReading } from '$lib/monthRibbon';
	import { getExpectedPay, getOverdue, getRecurring, getSchedule } from '$lib/schedule.svelte';
	import { addDays, scheduleTotal } from '$lib/schedule';
	import { ACCOUNT_DEBIT_KINDS, anySensitive, beforePay } from '$lib/payday';
	import { monthPace, PACE_ENVELOPES } from '$lib/envelopePace';
	import { budgetsFor } from '$lib/envelopeCarry.svelte';
	import { registerVisit } from '$lib/sinceVisit.svelte';
	import TodoStrip from '$lib/components/TodoStrip.svelte';
	import PaydayBar from '$lib/components/PaydayBar.svelte';
	import ForecastSpark from '$lib/components/ForecastSpark.svelte';
	import { forecastPrefs, getBalanceForecast, getDailySpendEstimate } from '$lib/balanceForecast.svelte';
	import SidePanel from '$lib/components/SidePanel.svelte';
	import { refundsState, setDueDays } from '$lib/refunds.svelte';
	import { getCashEntries } from '$lib/wallet.svelte';
	import { todayIso } from '$lib/forecast';
	import Skeleton from '$lib/components/Skeleton.svelte';
	import EmptyState from '$lib/components/EmptyState.svelte';
	import { navigate, pageSnapshot } from '$lib/router.svelte';
	import { uiState } from '$lib/ui.svelte';
	import { contextActions, type MenuInput } from '$lib/contextMenu.svelte';

	// 'À venir' card in a separate chunk (gzip budget of the main bundle)
	const upcomingCard = import('$lib/components/UpcomingCard.svelte');

	/** Dashboard page: asymmetric bento layout (12-column grid ≥1100px). */

	/** Confirmed transactions (pending excluded). */
	const confirmed = $derived(getTransactions().filter((tx) => !isPending(tx)));

	/**
	 * BUDGET scope (SPEC v13 §C.2): excluded internal transfers leave the totals (income/spending,
	 * donut, summary, forecasts, insights); the current balance and the curve keep the full scope
	 * because that is real money moving (counted in balances, see Patrimoine).
	 */
	const confirmedBudget = $derived(getBudgetTransactions().filter((tx) => !isPending(tx)));

	/** Resolved category (overrides, rules, holidays, cross learning). */
	const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

	/**
	 * Months present in the budget FLOWS (bounds of the ‹ month › navigation, shared with the Budget
	 * page): hidden Kraken rows no longer push the navigation back to 2018.
	 */
	const months = $derived.by(() => {
		const flows = confirmedBudget.filter(isBudgetFlow);
		return [...new Set((flows.length > 0 ? flows : confirmed).map((tx) => periodKeyOf(tx.booking_date)))].sort();
	});

	// Selected month: the Budget page's one (budgetState.selectedMonth); defaults to the latest month
	// of the data
	$effect(() => {
		if (months.length > 0 && !months.includes(budgetState.selectedMonth)) {
			budgetState.selectedMonth = months[months.length - 1]!;
		}
	});

	/**
	 * Displayed month (donut, figures, summary, insights): ‹ › selection or latest month of the
	 * data.
	 */
	const currentMonth = $derived(months.includes(budgetState.selectedMonth) ? budgetState.selectedMonth : (months[months.length - 1] ?? ''));

	/** Flows of the displayed month (budget scope, Kraken/Natixis wealth excluded). */
	const txOfMonth = $derived(confirmedBudget.filter((tx) => isBudgetFlow(tx) && inPeriod(currentMonth, tx.booking_date)));

	/** Last bank operation: the cut-off of a partial month and the days awaiting a statement. */
	const lastData = $derived(lastFlowDate(confirmedBudget));
	/** Incomplete month: cutoff day, comparisons at the same day of the previous month. */
	const cutoffDay = $derived(currentMonth ? monthCutoffDay(currentMonth, lastData, todayIso()) : null);
	/** The calendar month is over: labelled as the month, never « au N » (a partial import is said by the freshness chip). */
	const monthClosed = $derived(isMonthClosed(currentMonth, todayIso()));
	/** Day shown in the « au N » labels: only while the month is running. */
	const asOfDay = $derived(monthClosed ? null : cutoffDay);

	/** Editorial summary (SPEC v12 §4): computed one-sentence summary of the month. */
	const summary = $derived(buildEditorialSummary(getBudgetTransactions(), currentMonth, catOf, todayIso(), prevPeriodKeyOf(currentMonth)));
	/** Magazine caption under the month ribbon (#229): the hero figures written out as one sentence. */
	const ribbonCaption = $derived.by((): string | null => {
		if (!currentMonth || isPayPeriodKey(currentMonth) || !summary || summary.sober) return null;
		const txs = getBudgetTransactions();
		const spend = monthSpend(txs, currentMonth, catOf);
		let top: { label: string; amount: number } | null = null;
		for (const [id, v] of spend.byCategory) if (v > 0 && (!top || v > top.amount)) top = { label: getCategory(id).label, amount: v };
		const prevKey = shiftMonthKey(currentMonth, -1);
		const hasPrevious = txs.some((tx) => tx.booking_date.slice(0, 7) === prevKey);
		return monthCaption({
			monthName: summary.monthName,
			closed: summary.closed,
			cutoffDay: summary.cutoffDay,
			spent: spend.total,
			previousSpent: hasPrevious ? monthSpend(txs, prevKey, catOf, summary.cutoffDay).total : null,
			previousMonthName: hasPrevious ? reportMonthName(prevKey) : null,
			topCategory: top,
			biggest: biggestSpend(txs, currentMonth, catOf, (t) => (isPrivateTx(t) ? PRIVATE_LABEL : listLabel(t)))
		});
	});

	const accountsView = $derived(getAccountsView());

	/**
	 * CURRENT accounts (base of the 'Solde actuel', the curve and the projection). Before, the balance
	 * added current + savings + loan accounts (and the Krak card), far above the current account
	 * itself. Savings and loans stay on Patrimoine. null = no register (demo): cumulative bank flows.
	 */
	const liquidIds = $derived.by((): Set<string> | null => {
		if (accountsView.length === 0) return null;
		const currentAccounts = accountsView.filter((a) => a.kind === 'courant');
		const pick = currentAccounts.length > 0 ? currentAccounts : accountsView.filter((a) => a.kind !== 'pret' && a.kind !== 'livret');
		return new Set((pick.length > 0 ? pick : accountsView).map((a) => a.id));
	});
	const liquidConfirmed = $derived(confirmed.filter((tx) => isBankTx(tx) && (!liquidIds || liquidIds.has(accountOf(tx)))));
	/** Cumulative flows of the current accounts (no opening balance). */
	const liquidFlowTotal = $derived(liquidConfirmed.reduce((sum, tx) => sum + signedAmount(tx), 0));
	/**
	 * Current balance = balances of the current accounts (declared by the statement); otherwise
	 * cumulative flows.
	 */
	const balance = $derived.by(() => {
		const ids = liquidIds;
		if (!ids) return Math.round(liquidFlowTotal * 100) / 100;
		return Math.round(accountsView.filter((a) => ids.has(a.id)).reduce((sum, a) => sum + a.balance, 0) * 100) / 100;
	});
	/** Flow → real balance offset: the statement does not contain the opening balance. */
	const balanceOffset = $derived(Math.round((balance - liquidFlowTotal) * 100) / 100);

	/**
	 * Figures of the DISPLAYED month: income and spending per category (totals.ts), and the
	 * current-account balance at the end of the month with its change in € over the month (carrying
	 * the last known balance). A % on a balance says nothing; the € change does.
	 */
	const monthStats = $derived.by(() => {
		if (!currentMonth) return null;
		const cur = monthTotals(txOfMonth, currentMonth, catOf);
		const limit = cutoffDay ?? daysInMonth(currentMonth);
		const byIso = new Map(allChartPoints.map((p) => [p.iso, p.balance]));
		const [periodStart] = periodBoundsOf(currentMonth);
		let bal = allChartPoints.filter((p) => p.iso < periodStart).at(-1)?.balance ?? allChartPoints[0]?.balance ?? balance;
		const startBalance = bal;
		for (let d = 1; d <= limit; d++) bal = byIso.get(addDays(periodStart, d - 1)) ?? bal;
		return { income: cur.income, expenses: cur.expenses, balanceEnd: bal, balanceChange: Math.round((bal - startBalance) * 100) / 100 };
	});

	/** The displayed month is the latest of the data: its balance is the CURRENT balance. */
	const isLatestMonth = $derived(currentMonth === months[months.length - 1]);

	/**
	 * Current-account balance curve: cumulative flows aligned on the real balance (last point =
	 * current balance).
	 */
	const allChartPoints = $derived(cumulativeBalance(liquidConfirmed).map((p) => ({ ...p, balance: Math.round((p.balance + balanceOffset) * 100) / 100 })));

	/** Displayed window (1M, 3M, 6M, 1Y, all), persisted. */
	type ChartRangeKey = '1M' | '3M' | '6M' | '1A' | 'all';
	const RANGE_KEY = 'budget:balance-range';
	const RANGES: { key: ChartRangeKey; label: string; days: number }[] = [
		{ key: '1M', label: '1 mois', days: 31 },
		{ key: '3M', label: '3 mois', days: 92 },
		{ key: '6M', label: '6 mois', days: 183 },
		{ key: '1A', label: '1 an', days: 366 },
		{ key: 'all', label: 'Tout', days: 0 }
	];
	function loadRange(): ChartRangeKey {
		try {
			const v = localStorage.getItem(RANGE_KEY);
			return RANGES.some((r) => r.key === v) ? (v as ChartRangeKey) : '3M';
		} catch {
			return '3M';
		}
	}
	let chartRangeKey = $state<ChartRangeKey>(loadRange());
	function setRange(k: ChartRangeKey) {
		chartRangeKey = k;
		try {
			localStorage.setItem(RANGE_KEY, k);
		} catch {
		}
	}

	/** « Vue détaillée » accordion (session only): the charts and analysis, one gesture away. */
	let detailOpen = $state(false);
	/** The detail canvas mounts on the first opening, then stays mounted (measured tiles, no replay). */
	let detailMounted = $state(false);
	function toggleDetail() {
		detailOpen = !detailOpen;
		if (detailOpen) detailMounted = true;
	}

	/** « À faire » › overdue refunds: unfolds the detail and brings the « À recevoir » block into view. */
	async function showRefunds() {
		detailMounted = true;
		detailOpen = true;
		await tick();
		window.setTimeout(() => document.querySelector('[data-block="dashboard-detail:refunds"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 320);
	}

	/** ⚙ panel of the page (refund alert delay). */
	let settingsOpen = $state(false);
	/** The point just before the window gives the opening balance. */
	const chartPoints = $derived.by(() => {
		const days = RANGES.find((r) => r.key === chartRangeKey)?.days ?? 0;
		if (!days || allChartPoints.length < 2) return allChartPoints;
		const last = allChartPoints[allChartPoints.length - 1]!.date.getTime();
		const start = last - days * 86_400_000;
		const idx = allChartPoints.findIndex((p) => p.date.getTime() >= start);
		if (idx <= 0) return allChartPoints;
		return allChartPoints.slice(idx - 1);
	});

	/** Last 15 transactions, pending first with a badge. */
	/** Recent operations OF THE DISPLAYED MONTH (+ pending ones), most recent first; cash spends included, portage entries left out. */
	const recent = $derived(
		[...getTransactions(), ...getCashEntries()]
			.filter((tx) => (isPending(tx) && !isPlannedInstalment(tx)) || (!isPending(tx) && inPeriod(currentMonth, tx.booking_date)))
			.sort((a, b) => {
				if (isPending(a) !== isPending(b)) return isPending(a) ? -1 : 1;
				return b.booking_date.localeCompare(a.booking_date);
			})
			.slice(0, 15)
	);

	/** Spent amount of the month (monthSpend: the same figure as the KPI, the insights and the Budget page). */
	const spend = $derived(monthSpend(txOfMonth, currentMonth, catOf));
	const spentByCategory = $derived(spend.byCategory);

	/** A category with a net refund (≤ 0) gets no share: it made the arcs overlap. */
	const donut = $derived.by((): DonutSlice[] => {
		return [...spentByCategory.entries()]
			.map(([id, value]) => {
				const cat = getCategory(id);
				return { id, label: cat.label, value: Math.round(value * 100) / 100, color: cat.color };
			})
			.filter((sl) => sl.value > 0)
			.sort((a, b) => b.value - a.value);
	});
	const donutTotal = $derived(donut.reduce((sum, s) => sum + s.value, 0));
	/** Centre of the donut: the month's net spending; refunds above a category's spending are told in its tooltip. */
	const donutCenterTip = $derived(spend.refunded > 0 ? `${formatEUR(spend.total)} dépensés, après ${formatEUR(spend.refunded)} remboursés hors des parts` : '');

	// ---- Donut drill-down (SPEC v11 §3): category → subcategories ----
	/** Detailed category (local state, no route). */
	let drilled = $state<CategoryId | null>(null);

	/** Spending of the month split by subcategory (null key = 'Autres' bucket). */
	const subSpendByCategory = $derived.by(() => {
		const out = new Map<CategoryId, Map<string | null, number>>();
		for (const tx of txOfMonth) {
			const catId = categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
			const spend = spendAmount(tx, catId);
			if (spend === null) continue;
			const sub = subcategorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());
			let m = out.get(catId);
			if (!m) {
				m = new Map<string | null, number>();
				out.set(catId, m);
			}
			m.set(sub, (m.get(sub) ?? 0) + spend);
		}
		return out;
	});

	/**
	 * Drillable categories: at least ONE subcategory detected over the period, never a drill-down into
	 * a single-segment 'Autres' donut.
	 */
	const drillable = $derived.by(() => {
		const set = new Set<CategoryId>();
		for (const [catId, m] of subSpendByCategory) {
			if ([...m.keys()].some((k) => k !== null)) set.add(catId);
		}
		return set;
	});

	// « Depuis ta dernière visite »: compared once the data is loaded
	$effect(() => {
		if (txState.loaded) untrack(registerVisit);
	});

	// Leaves the drill-down when the category is no longer detected (data/filters changed), once the
	// data is loaded (a detail restored by a reload waits for it)
	$effect(() => {
		if (txState.loaded && drilled && !drillable.has(drilled)) drilled = null;
	});

	/** Back, Forward and a reload return to the donut detail on screen (the month is shared by the pages, never rewound). */
	pageSnapshot(
		'dashboard',
		() => ({ drilled }),
		(snap) => {
			if (snap.drilled === null || typeof snap.drilled === 'string') drilled = snap.drilled;
		}
	);

	/** Scale of tints derived from the category colour (lighten, increasing lightness). */
	function subColorLadder(baseColor: string, n: number): string[] {
		return Array.from({ length: n }, (_, i) => (n <= 1 ? baseColor : lighten(baseColor, (i / (n - 1)) * 0.55)));
	}

	/**
	 * Current donut view: categories, or subcategories of `drilled` ('Autres' bucket last, neutral
	 * tint: --debit at 40 %).
	 */
	const donutView = $derived.by(() => {
		if (!drilled) {
			return { slices: donut, total: donutTotal, centerValue: spend.total, centerTip: donutCenterTip, centerLabel: 'Dépensé', title: 'Dépenses du mois par catégorie' };
		}
		const cat = getCategory(drilled);
		const subSpend = subSpendByCategory.get(drilled) ?? new Map<string | null, number>();
		const named = [...subSpend.entries()]
			.filter(([k, v]) => k !== null && v > 0)
			.map(([subId, v]) => ({ subId: subId as string, value: Math.round(v * 100) / 100 }))
			.sort((a, b) => b.value - a.value);
		const otherTotal = Math.round((subSpend.get(null) ?? 0) * 100) / 100;
		const colors = subColorLadder(cat.color, named.length);
		const slices: DonutSlice[] = named.map((s, i) => ({
			id: s.subId,
			label: getSubcategory(s.subId)?.label ?? s.subId,
			value: s.value,
			color: colors[i]!
		}));
		if (otherTotal > 0) {
			slices.push({ id: 'autres', label: 'Autres', value: otherTotal, color: 'color-mix(in srgb, var(--debit) 40%, transparent)' });
		}
		const total = Math.round(slices.reduce((sum, s) => sum + s.value, 0) * 100) / 100;
		return { slices, total, centerValue: total, centerTip: '', centerLabel: cat.label, title: `${cat.label} — détail` };
	});

	/** ISO bounds of the displayed month (Transactions filter). */
	function monthBounds(m: string): { from: string; to: string } {
		const [from, to] = periodBoundsOf(m);
		return { from, to };
	}

	/**
	 * Opens the Transactions page filtered on the category (+ subcategory) and the displayed month.
	 */
	function goToTransactions(categoryId: CategoryId, subId?: string | null) {
		uiState.txFilter = { categoryId, ...(subId !== undefined ? { subId } : {}), ...monthBounds(currentMonth) };
		navigate('/transactions');
	}

	/** At the root: click = detail (when drillable). In detail: click = filtered Transactions. */
	const isDonutSliceClickable = (slice: DonutSlice): boolean => (drilled ? true : drillable.has(slice.id as CategoryId));

	function onDonutSliceClick(slice: DonutSlice) {
		if (drilled) {
			goToTransactions(drilled, slice.id === 'autres' ? null : slice.id);
			return;
		}
		if (isDonutSliceClickable(slice)) drilled = slice.id as CategoryId;
	}

	/**
	 * Right-click entries of a donut slice (segment or legend row): its operations of the month, the
	 * detail by subcategory, the way back from the detail.
	 */
	function sliceActions(slice: DonutSlice): MenuInput[] {
		if (!drilled) {
			const id = slice.id as CategoryId;
			return [
				{ label: 'Voir les opérations', onSelect: () => goToTransactions(id) },
				drillable.has(id) && { label: 'Détailler par sous-catégorie', onSelect: () => (drilled = id) }
			];
		}
		const cat = drilled;
		return [
			{ label: 'Voir les opérations', onSelect: () => goToTransactions(cat, slice.id === 'autres' ? null : slice.id) },
			{ label: `Toutes les opérations ${getCategory(cat).label}`, onSelect: () => goToTransactions(cat) },
			{ label: 'Revenir à toutes les catégories', onSelect: () => (drilled = null) }
		];
	}

	/**
	 * Right-click entries of a recent operation: Transactions on its day and merchant, every operation
	 * of the merchant, its category over the month. The merchant search is always found in the
	 * operation itself (merchantSearch.ts), so neither list comes up empty.
	 */
	function recentActions(tx: Transaction): MenuInput[] {
		const query = merchantSearchQuery(tx);
		const day = isPending(tx) ? {} : { from: tx.booking_date, to: tx.booking_date };
		const cat = catOf(tx);
		return [
			{
				label: 'Ouvrir dans Transactions',
				onSelect: () => {
					uiState.txFilter = { search: query, ...day };
					navigate('/transactions');
				}
			},
			query !== '' && {
				label: 'Toutes les opérations de ce marchand',
				onSelect: () => {
					uiState.txSearch = query;
					navigate('/transactions');
				}
			},
			{ label: `Voir ${getCategory(cat).label} ce mois-ci`, onSelect: () => goToTransactions(cat) }
		];
	}

	/** Expense envelopes of the month (same budget as the Budget page). */
	const budgetTotal = $derived(expenseBudgetTotal(budgetsFor(currentMonth)));

	/**
	 * Insight: largest expense of the month (a transfer to the savings account is not 'the largest
	 * expense').
	 */
	const biggest = $derived.by(() => {
		let worst: (typeof txOfMonth)[number] | null = null;
		let catId: CategoryId = 'autre';
		for (const tx of txOfMonth) {
			if (signedAmount(tx) >= 0) continue;
			if (worst && signedAmount(tx) >= signedAmount(worst)) continue;
			const cat = catOf(tx);
			if (flowKind(cat) !== 'expense') continue;
			worst = tx;
			catId = cat;
		}
		if (!worst) return null;
		return { tx: worst, amount: -signedAmount(worst), category: getCategory(catId), categoryId: catId };
	});

	/**
	 * Automatic chart annotations: salary (teal, largest credit of the current month) + largest
	 * expense of the month (amber) under its category (the chart adds the signed amount, same shape
	 * as 'Salaire'; a chart annotation is not a statement line).
	 */
	const chartAnnotations = $derived.by((): ChartAnnotation[] => {
		const out: ChartAnnotation[] = [];
		let salary: Transaction | null = null;
		for (const tx of txOfMonth) {
			if (signedAmount(tx) <= 0 || isWealthMovement(tx)) continue;
			if (categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap()) !== 'revenus') continue;
			if (!salary || signedAmount(tx) > signedAmount(salary)) salary = tx;
		}
		if (salary) {
			out.push({ iso: salary.booking_date, kind: 'salary', label: 'Salaire', amount: signedAmount(salary) });
		}
		if (biggest) out.push({ iso: biggest.tx.booking_date, kind: 'expense', label: biggest.category.label, amount: biggest.amount });
		return out;
	});

	/** Range of the balance curve, for the card header ('du 1 avr. au 31 juil.'). */
	const chartRange = $derived.by((): string => {
		const first = chartPoints[0];
		const last = chartPoints[chartPoints.length - 1];
		if (!first || !last) return '';
		const fmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
		return `du ${fmt.format(first.date)} au ${fmt.format(last.date)}`;
	});

	/**
	 * « Fil du mois »: spending of the days gone by, debits of the schedule and recurring income
	 * expected on the days to come (a past month shows only what happened).
	 */
	const RIBBON_KINDS = ACCOUNT_DEBIT_KINDS;
	const ribbon = $derived.by(() => {
		if (!currentMonth) return [];
		const today = todayIso();
		const ahead = !periodEnded(currentMonth, today);
		const expectedIncome = ahead
			? getRecurring()
					.filter((r) => r.kind === 'credit' && r.active && r.categoryId === 'revenus')
					.map((r) => ({ date: r.nextDate, label: r.label, amount: r.amount }))
			: [];
		const due = ahead ? getSchedule(45).filter((i) => RIBBON_KINDS.has(i.kind)) : [];
		return buildRibbon({ month: currentMonth, today, txs: confirmedBudget, catOf, due, expectedIncome, lastData });
	});
	const RIBBON_ELEMENTS: BlockElement[] = [{ id: 'legende', label: 'Légende et totaux' }];

	/**
	 * The two lines of the month chart: cumulative spending day by day of the displayed month and of
	 * the previous one (the series the hero sentence compares at the cut-off day), aligned on the day
	 * of the month.
	 */
	const monthLines = $derived.by(() => {
		if (!currentMonth) return null;
		const prevKey = prevPeriodKeyOf(currentMonth);
		const hasPrevious = confirmedBudget.some((tx) => isBudgetFlow(tx) && inPeriod(prevKey, tx.booking_date));
		return {
			current: dailyCumulativeSpend(confirmedBudget, currentMonth, catOf),
			previous: hasPrevious ? dailyCumulativeSpend(confirmedBudget, prevKey, catOf) : null,
			previousName: reportMonthName(prevKey)
		};
	});
	/** Day of the month chart under the pointer (0-based): the hero sentence is read at that day; kept out of every calculation. */
	let ribbonDay = $state<number | null>(null);
	const heroReading = $derived.by(() => {
		if (ribbonDay === null || !monthLines) return null;
		const at = ribbonReading(ribbon, monthLines.current, monthLines.previous, ribbonDay);
		return at.cumulative === null ? null : { day: ribbonDay + 1, spent: at.cumulative, previous: at.previous, previousName: monthLines.previousName };
	});

	/**
	 * Customisable Dashboard blocks, split over three canvases (SPEC-DA, Volet A §2): the figures
	 * keep the historical 'dashboard' namespace, the glance grid answers the day (month ribbon,
	 * recent operations, next deadlines) under the « Ce mois » rule, and the detail grid holds the
	 * charts and analysis under the « Vue détaillée » accordion.
	 */
	const KPI_BLOCKS = DASHBOARD_KPI_BLOCKS;
	const MAIN_BLOCKS = DASHBOARD_MAIN_BLOCKS;
	const DETAIL_BLOCKS = DASHBOARD_DETAIL_BLOCKS;
	/** The palette's page commands act on the detail grid once it is on screen, else on « Ce mois ». */
	const detailShown = $derived(detailOpen);

	/** Expense envelopes of the month against the one « dépensé »: what is left, or the overrun. */
	const budgetLeft = $derived(budgetTotal > 0 ? Math.round((budgetTotal - spend.total) * 100) / 100 : null);
	/** While the calendar month runs on fresh data: what the variable envelopes still allow per day (monthPace, as on Budget). */
	const perDay = $derived.by(() => {
		const pace = currentMonth ? monthPace({ month: currentMonth, today: todayIso(), lastDataIso: lastData, budgets: budgetsFor(currentMonth), spent: spentByCategory, variable: PACE_ENVELOPES }) : null;
		return pace?.kind === 'allowance' && pace.left > 0 ? { amount: pace.perDay, until: isPayPeriodKey(currentMonth) ? formatPayDay(pace.lastDate) : pace.lastDay } : null;
	});
	const budgetTitle = $derived(
		budgetLeft === null
			? ''
			: `${formatEUR(spend.total)} dépensés sur ${formatEUR(budgetTotal)} d'enveloppes${asOfDay ? ` au ${asOfDay}` : ''}${perDay ? `\n≈ ${formatEUR(perDay.amount)} par jour jusqu'au ${perDay.until} sur les enveloppes variables` : ''}`
	);

	/** Scheduled debits that leave the current account (the ribbon's kinds). */
	const accountDebits = $derived(getSchedule(62).filter((i) => RIBBON_KINDS.has(i.kind)));
	/** Next expected pay, from the regular monthly income (null: nothing reliable). */
	const nextPay = $derived(getExpectedPay());
	/** « Avant la paie »: the debits until the pay, the late ones still to leave included, and what the balance keeps by then. */
	const payPlan = $derived(nextPay ? beforePay(balance, [...getOverdue().filter((i) => RIBBON_KINDS.has(i.kind)), ...accountDebits], todayIso(), nextPay) : null);
	/**
	 * The bar needs a real balance: a declared one (not cumulative flows) from recent data. Old data
	 * leaves the debits between the statement and today unknown, so the bar waits for an import.
	 */
	const payBarShown = $derived(!!payPlan && payPlan.days >= 1 && liquidIds !== null && !dataFreshness(lastData, todayIso())?.stale);
	/** Without a reliable pay date: the debits of the next 30 days. */
	const within30 = $derived(accountDebits.filter((i) => i.date <= addDays(todayIso(), 30) && i.amount !== undefined));
	/** Month name alone, lower case, for « en octobre ». */
	const monthName = (key: string) => formatMonth(key).split(' ')[0]!.toLowerCase();
	/** « en octobre », « au 12 », « ce mois »; for a pay period « depuis / sur la paie du 29 oct. ». */
	const periodWord = (key: string, closed: boolean, asOf: number | null) => (isPayPeriodKey(key) ? periodPhrase(key, closed, monthName) : closed ? `en ${monthName(key)}` : asOf ? `au ${asOf}` : 'ce mois');
	const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
	/** Projected balance day by day (balanceForecast.svelte.ts): its low point under the « Avant la paie » figure. */
	const forecast = $derived(getBalanceForecast());
	const forecastTitle = $derived(
		forecast
			? `Solde prévu jour par jour jusqu'au ${shortDate(forecast.to)} : prélèvements, crédits et paie attendus${forecastPrefs.spend ? `, dépenses du quotidien ≈ ${formatEUR(getDailySpendEstimate())} par jour comprises` : ', hors dépenses du quotidien'}${forecast.beforePay ? `\nLa veille de la paie : ${sensitiveEUR(forecast.beforePay.balance)}` : ''}\nLe détail jour par jour est sur l'échéancier`
			: ''
	);

	/** Tooltip of the balance figure: its scope, then what moved it this month. */
	const balanceTitle = $derived(
		`${liquidIds ? `Compte${liquidIds.size > 1 ? 's' : ''} courant${liquidIds.size > 1 ? 's' : ''}, au dernier relevé` : 'Cumul des opérations importées'}${
			monthStats ? `\nEntrées ${sensitiveEUR(monthStats.income)} · sorties ${sensitiveEUR(monthStats.expenses)} ${periodWord(currentMonth, monthClosed, asOfDay)}` : ''
		}`
	);

	/** Height left to the balance chart under its header when its tile has a set height. */
	let balanceArea = $state(0);
	/** Height of the « Points clés » title (the mini chart under it fills the rest of a set tile height). */
	let insightsHead = $state(0);

	/** Ring diameter that fills a donut tile: beside the legend when wide enough, else above it. */
	function donutDiameter(box: { w: number; h: number }, legend: boolean): number {
		const across = legend && box.w >= 440 ? box.w - 240 : box.w - 24;
		return Math.round(Math.max(72, Math.min(320, box.h - 64, across)));
	}

	/** Optional elements of each Dashboard block (user can hide them). */
	const FIGURES_ELEMENTS: BlockElement[] = [
		{ id: 'variation', label: 'Variation du solde sur le mois' },
		{ id: 'paie', label: 'Barre « Avant la paie »' }
	];
	const BALANCE_ELEMENTS: BlockElement[] = [
		{ id: 'periodes', label: 'Choix de la période' },
		{ id: 'legende', label: 'Légende' },
		{ id: 'reperes', label: 'Repères des grosses opérations' }
	];
	const DONUT_ELEMENTS: BlockElement[] = [
		{ id: 'legende', label: 'Liste des catégories' },
		{ id: 'total', label: 'Total au centre' }
	];
	const SAVINGS_ELEMENTS: BlockElement[] = [{ id: 'jauge', label: "Jauge de l'objectif" }];
	const RECENT_ELEMENTS: BlockElement[] = [
		{ id: 'date', label: 'Date' },
		{ id: 'categorie', label: 'Catégorie' },
		{ id: 'plus', label: '12 opérations au lieu de 6', default: false },
		{ id: 'lien', label: 'Lien « Tout voir »' }
	];
	const INSIGHTS_ELEMENTS: BlockElement[] = [
		{ id: 'phrases', label: "Phrases d'analyse" },
		{ id: 'courbe', label: 'Courbe du mois vs mois précédent' },
		{ id: 'rapport', label: 'Bouton « Rapport du mois »' }
	];
	const UPCOMING_ELEMENTS: BlockElement[] = [
		{ id: 'total', label: 'Total à 30 jours', default: false },
		{ id: 'liste', label: 'Prochaines échéances' },
		{ id: 'fiabilite', label: 'Échéances incertaines estompées' }
	];
	const NOTES_ELEMENTS: BlockElement[] = [
		{ id: 'statut', label: "Heure d'enregistrement" },
		{ id: 'compteur', label: 'Nombre de mots' }
	];

	/** The Bloc-notes shows once it holds text (empty, it was 200 px of blank); the palette still opens it. */
	const hasNotes = (() => {
		try {
			return String(JSON.parse(localStorage.getItem('budget:notes') ?? 'null')?.text ?? '').trim() !== '';
		} catch {
			return false;
		}
	})();

	/**
	 * The command palette opens the Bloc-notes fullscreen by its historical key ('dashboard:notes');
	 * the block lives in the detail canvas now — forward the request and unfold the accordion so the
	 * block is on screen.
	 */
	$effect(() => {
		if (layoutState.fullscreen !== 'dashboard:notes') return;
		detailMounted = true;
		detailOpen = true;
		setFullscreen('dashboard-detail', 'notes', true);
	});

	/**
	 * One-time hand-over of the former notepad collapse (`notes` section, collapsed by default): the
	 * Bloc-notes block starts stored (out of the tiles, in the « blocs rangés » chip of the detail
	 * canvas); the section is then marked expanded.
	 */
	/** The former « Coup d'œil / À fond » switch is gone: its saved choice goes too. */
	onMount(() => {
		try {
			localStorage.removeItem('budget:accueil-mode');
		} catch {
		}
	});

	onMount(() => {
		if (!isSectionCollapsed('notes')) return;
		storeByDefault('dashboard-detail', 'notes');
		toggleSectionCollapse('notes');
	});
</script>

{#if txState.loadError}
	<div class="card p-6 text-sm" style="color: var(--amber);">
		{txState.loadError} — vérifiez que <code>/data/transactions.json</code> est accessible.
	</div>
{:else if !txState.loaded}
	<!-- First load: shimmer skeletons instead of data -->
	<header class="mb-6">
		<Skeleton h={28} w={220} class="mb-2" />
		<Skeleton h={14} w={140} />
	</header>
	<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-12">
		{#each [0, 1, 2, 3] as i (i)}
			<div class="lg:col-span-3"><Skeleton h={108} rounded={8} /></div>
		{/each}
		<div class="sm:col-span-2 lg:col-span-8"><Skeleton h={310} rounded={8} /></div>
		<div class="sm:col-span-2 lg:col-span-4"><Skeleton h={310} rounded={8} /></div>
		<div class="sm:col-span-2 lg:col-span-8"><Skeleton h={310} rounded={8} /></div>
		<div class="sm:col-span-2 lg:col-span-4"><Skeleton h={310} rounded={8} /></div>
	</div>
{:else}
	<!-- Editorial hero (SPEC-DA, Volet A §1): dateline and weather, the month as the title with its
	     ‹ › arrows, the computed summary sentence (SPEC v12 §4), then what there is to do -->
	<header class="mb-3 flex flex-wrap items-start justify-between gap-3">
		<div class="min-w-0 flex-[1_1_20rem] space-y-2">
			<GlanceHero title={currentMonth ? formatPeriodLong(currentMonth) : 'Accueil'} summary={currentMonth ? summary : null} closed={monthClosed} reading={heroReading}>
				{#snippet aside()}
					{#if months.length > 1}<MonthNavigator {months} arrows />{/if}
				{/snippet}
			</GlanceHero>
			<!-- What changed since the previous visit, nothing when nothing did -->
			<VisitLine />
			<TodoStrip onRefunds={showRefunds} />
		</div>
		<div class="page-tools flex max-w-full shrink-0 flex-wrap items-center gap-2">
			<WeeklyReviewPill />
			<CultureRequestPill />
			<FreshnessChip />
			<button type="button" class="icon-btn" class:icon-on={settingsOpen} title="Réglages de l'accueil : alerte des remboursements" aria-label="Réglages" aria-expanded={settingsOpen} data-panel-toggle onclick={() => (settingsOpen = !settingsOpen)}>
				<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" /></svg>
			</button>
		</div>
	</header>

	<SidePanel open={settingsOpen} title="Réglages Accueil" onClose={() => (settingsOpen = false)} width={360} closeOutside>
		<div class="grid gap-2 text-[12px]">
			<h2 class="label-xs">Remboursements</h2>
			<label class="flex items-center gap-1.5">
				Alerte après
				<input type="text" inputmode="numeric" class="input-surface tabular w-12 !px-1.5 !py-0.5 text-right text-xs" value={String(refundsState.dueDays)} aria-label="Jours avant l'alerte" onchange={(e) => setDueDays(Number((e.target as HTMLInputElement).value))} />
				jours sans remboursement
			</label>
		</div>
	</SidePanel>

	{#if confirmed.length === 0}
		<!-- No data: a single welcome card, not an empty bento -->
		<div class="card p-6">
			<EmptyState
				icon="import"
				title="Aucune transaction pour l’instant"
				text="Importez un relevé Crédit Mutuel (CSV ou XLSX) ou Natixis (CSV) : le tableau de bord, le budget et le patrimoine se remplissent automatiquement."
				ctaLabel="Importer un relevé"
				onCta={() => (uiState.importPanelOpen = true)}
			/>
			<p class="meta-xs mt-3 text-center">
				Crypto : page <a href="/crypto" class="font-medium hover:underline" style="color: var(--accent);">Crypto</a> (clés Kraken, relevé Kraken CSV) ·
				épargne salariale : page <a href="/patrimoine" class="font-medium hover:underline" style="color: var(--accent);">Patrimoine</a> (avis Natixis PDF).
			</p>
		</div>
	{:else}
	<!-- The three figures: balance, what the envelopes leave, what leaves before the pay; the
	     « Avant la paie » bar under them when the balance is a real, recent one -->
	<MonthTasks />
	<TileCanvas page="dashboard" defaults={KPI_BLOCKS} primary={false}>
		{#each orderedIds('dashboard', KPI_BLOCKS) as id (id)}
			{#if id === 'figures'}
				<Block page="dashboard" {id} defaults={KPI_BLOCKS} title="Chiffres clés" size="XL" elements={FIGURES_ELEMENTS} class="hero-in-1">
					{#snippet children(show)}
						<div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
							<div class="min-w-0" title={balanceTitle}>
								<p class="meta-xs">{isLatestMonth ? 'Solde actuel' : 'Solde fin de mois'}</p>
								<p class="stat-amount mt-0.5"><LeadAmount value={monthStats?.balanceEnd ?? balance} sensitive /></p>
								{#if show('variation') && monthStats && monthStats.balanceChange !== 0}
									<p class="meta-xs tabular mt-1" style={monthStats.balanceChange > 0 ? 'color: var(--gain);' : ''}>
										{monthStats.balanceChange > 0 ? '+' : '−'}{sensitiveEUR(Math.abs(monthStats.balanceChange))} {periodWord(currentMonth, monthClosed, null)}
									</p>
								{/if}
							</div>
							<div class="min-w-0" title={budgetTitle}>
								{#if budgetLeft !== null}
									<p class="meta-xs">{budgetLeft < 0 ? 'Budget dépassé' : monthClosed ? 'Sous le budget' : 'Reste du budget'}</p>
									<p class="stat-amount mt-0.5" style={budgetLeft < 0 ? 'color: var(--amber);' : ''}><LeadAmount value={Math.abs(budgetLeft)} /></p>
									<p class="meta-xs tabular mt-1">sur {formatEUR(budgetTotal)}</p>
								{:else}
									<p class="meta-xs">{asOfDay ? `Dépensé au ${asOfDay}` : 'Dépensé'}</p>
									<p class="amount-md tabular mt-1">{formatEUR(spend.total)}</p>
									<p class="meta-xs mt-1">aucune enveloppe</p>
								{/if}
							</div>
							<div class="min-w-0" title={payPlan ? `Prélèvements prévus du ${shortDate(payPlan.from)} au ${shortDate(payPlan.pay.date)}, jour de la paie compris` : 'Prélèvements prévus sous 30 jours : aucune paie régulière détectée'}>
								{#if payPlan}
									<p class="meta-xs">Avant la paie · {shortDate(payPlan.pay.date)}</p>
									<p class="stat-amount mt-0.5"><LeadAmount value={payPlan.total} sensitive={anySensitive(payPlan.debits)} /></p>
									{#if forecast}
										<button type="button" class="mt-1 flex cursor-pointer items-center gap-2 text-left" title={forecastTitle} onclick={() => navigate('/echeancier')}>
											<ForecastSpark {forecast} />
											<span class="meta-xs tabular whitespace-nowrap" style={forecast.low.balance < 0 ? 'color: var(--amber);' : ''}>plus bas : {sensitiveEUR(forecast.low.balance)} le {shortDate(forecast.low.date)}</span>
										</button>
									{:else}
										<p class="meta-xs mt-1">{payPlan.debits.length} prélèvement{payPlan.debits.length > 1 ? 's' : ''}</p>
									{/if}
								{:else}
									<p class="meta-xs">Prélèvements sous 30 jours</p>
									<p class="amount-md tabular mt-1">{within30.some((i) => i.sensitive) ? sensitiveEUR(scheduleTotal(within30)) : formatEUR(scheduleTotal(within30))}</p>
									<p class="meta-xs mt-1">{within30.length} échéance{within30.length > 1 ? 's' : ''}</p>
								{/if}
							</div>
						</div>
						{#if show('paie') && payBarShown && payPlan}
							<div class="mt-3 border-t pt-3" style="border-color: var(--border-subtle);">
								<PaydayBar plan={payPlan} />
							</div>
						{/if}
					{/snippet}
				</Block>
			{/if}
		{/each}
	</TileCanvas>

	<div class="section-rule">Ce mois</div>

	<!-- Glance grid: the daily answer — recent operations and next deadlines -->
	<TileCanvas page="dashboard-main" defaults={MAIN_BLOCKS} primary={!detailShown}>
		{#each orderedIds('dashboard-main', MAIN_BLOCKS) as id (id)}
			{#if id === 'ribbon'}
				<Block page="dashboard-main" {id} defaults={MAIN_BLOCKS} title="Fil du mois" size="XL" sizes={['L', 'XL']} elements={RIBBON_ELEMENTS} class="hero-in-3">
					{#snippet children(show, _size, box)}
						<MonthRibbon
							days={ribbon}
							showLegend={show('legende')}
							cumulative={monthLines?.current ?? []}
							previous={monthLines?.previous ?? null}
							previousName={monthLines?.previousName ?? ''}
							pay={nextPay}
							height={box ? Math.max(72, Math.round(box.h - 46)) : 120}
							onday={(i) => (ribbonDay = i)}
						/>
						<Caption text={ribbonCaption} variant="lede" />
					{/snippet}
				</Block>
			{:else if id === 'recent'}
				<Block page="dashboard-main" {id} defaults={MAIN_BLOCKS} title="Transactions récentes" size="M" sizes={['M', 'L', 'XL']} elements={RECENT_ELEMENTS} class="hero-in-3">
					{#snippet children(show)}
						<div class="mb-3 flex items-center justify-between gap-3">
							<h2 class="label-xs">Transactions récentes</h2>
							{#if show('lien')}
								<a href="/transactions" class="text-xs font-medium transition-colors hover:underline" style="color: var(--accent);">
									Tout voir
								</a>
							{/if}
						</div>
						<div class="rows divide-y divide-[var(--border-subtle)]">
							<QuickEntryRow compact />
							{#each recent.slice(0, show('plus') ? 12 : 6) as tx (txKey(tx))}
								<div class="row" use:contextActions={() => recentActions(tx)}>
									<TransactionRow {tx} compact showDate={show('date')} showCategory={show('categorie')} />
								</div>
							{/each}
						</div>
					{/snippet}
				</Block>
			{:else if id === 'upcoming'}
				<Block page="dashboard-main" {id} defaults={MAIN_BLOCKS} title="Échéances à venir" size="M" sizes={['S', 'M', 'L', 'XL']} elements={UPCOMING_ELEMENTS} class="hero-in-3">
					{#snippet children(show)}
						<div class="@container">
							{#await upcomingCard}
								<Skeleton h={120} rounded={8} />
							{:then { default: UpcomingCard }}
								<UpcomingCard showTotal={show('total')} showList={show('liste')} showConfidence={show('fiabilite')} />
							{/await}
						</div>
					{/snippet}
				</Block>
			{/if}
		{/each}
	</TileCanvas>

	<!-- Detail grid (charts and analysis), under the « Vue détaillée » accordion -->
	{#snippet detailCanvas()}
		<TileCanvas page="dashboard-detail" defaults={DETAIL_BLOCKS} primary={detailShown}>
			{#each orderedIds('dashboard-detail', DETAIL_BLOCKS) as id (id)}
				{#if id === 'balance'}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="Évolution du solde" size="L" sizes={['M', 'L', 'XL']} elements={BALANCE_ELEMENTS} class="fade-slide" style="--stagger: 240ms;">
					{#snippet children(show, _size, box)}
						<div class="flex flex-col" style={box ? `height: ${box.h}px;` : ''}>
						<div class="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
							<h2 class="label-xs">Évolution du solde</h2>
							{#if show('periodes')}
								<div class="flex flex-wrap items-center gap-1" role="group" aria-label="Période de la courbe" use:segmented>
									{#each RANGES as r (r.key)}
										<button type="button" class="chip cursor-pointer {chartRangeKey === r.key ? 'chip-accent' : 'chip-muted'}" aria-pressed={chartRangeKey === r.key} onclick={() => setRange(r.key)}>{r.label}</button>
									{/each}
								</div>
							{/if}
							{#if show('legende')}
								<p class="meta-xs flex flex-wrap items-center gap-x-3 gap-y-0.5">
									{#if chartRange}<span>{chartRange}</span>{/if}
								</p>
							{/if}
						</div>
						<div class="min-h-0 flex-1" bind:clientHeight={balanceArea}>
							<BalanceChart sensitive points={chartPoints} annotations={show('reperes') ? chartAnnotations : []} height={box ? Math.max(120, balanceArea - 4) : isFullscreen('dashboard-detail', 'balance') ? 520 : 360} />
						</div>
						</div>
					{/snippet}
				</Block>
			{:else if id === 'donut'}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="Dépenses du mois" size="S" sizes={['S', 'M', 'L']} elements={DONUT_ELEMENTS} class="fade-slide" style="--stagger: 300ms;">
					{#snippet children(show, _size, box)}
						<h2 class="label-xs mb-3">{donutView.title}</h2>
						{#if drilled}
							<!-- Outlined back pill (drill-down) -->
							<button
								type="button"
								class="press mb-4 inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors hover:bg-[var(--surface-hover)]"
								style="border-color: var(--border); color: var(--accent);"
								onclick={() => (drilled = null)}
							>
								← Toutes catégories
							</button>
						{/if}
						<CategoryDonut
							slices={donutView.slices}
							total={donutView.total}
							centerValue={donutView.centerValue}
							centerTip={donutView.centerTip}
							centerLabel={donutView.centerLabel}
							isSliceClickable={isDonutSliceClickable}
							onSliceClick={onDonutSliceClick}
							onCenterClick={drilled ? () => (drilled = null) : undefined}
							{sliceActions}
							showLegend={show('legende')}
							showCenter={show('total')}
							diameter={box ? donutDiameter(box, show('legende')) : 180}
						/>
					{/snippet}
				</Block>
			{:else if id === 'savings'}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="Objectif d'épargne" size="S" sizes={['S', 'M']} elements={SAVINGS_ELEMENTS} class="hero-in-3">
					{#snippet children(show)}
						<SavingsGoalCard transactions={txOfMonth} monthKey={currentMonth} showRing={show('jauge')} />
					{/snippet}
				</Block>
			{:else if id === 'insights'}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="Points clés du mois" size="S" sizes={['S', 'M', 'L']} elements={INSIGHTS_ELEMENTS} class="hero-in-3">
					{#snippet children(show, _size, box)}
						<h2 class="label-xs mb-3" bind:clientHeight={insightsHead}>Points clés du mois</h2>
						<InsightsCard
							transactions={confirmedBudget}
							overrides={budgetState.overrides}
							budgets={budgetsFor(currentMonth)}
							monthKey={currentMonth}
							prevKey={prevPeriodKeyOf(currentMonth)}
							{cutoffDay}
							showList={show('phrases')}
							showChart={show('courbe')}
							showReportLink={show('rapport')}
							fill={box ? box.h - insightsHead - 12 : null}
						/>
					{/snippet}
				</Block>
			{:else if id === 'refunds'}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="À recevoir" size="S" sizes={['S', 'M', 'L']}>
					{#snippet children()}
						<RefundsCard />
					{/snippet}
				</Block>
			{:else if id === 'precaution' && accountsView.length > 0}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="Épargne de précaution" size="S" sizes={['S', 'M', 'L']}>
					{#snippet children()}
						<EmergencyFundCard />
					{/snippet}
				</Block>
			{:else if id === 'notes' && (hasNotes || isFullscreen('dashboard-detail', 'notes'))}
				<Block page="dashboard-detail" {id} defaults={DETAIL_BLOCKS} title="Bloc-notes" size="XL" sizes={['M', 'L', 'XL']} elements={NOTES_ELEMENTS} class="hero-in-3">
					{#snippet children(show, _size, box)}
						<!-- With a set tile height the text area fills the tile -->
						<div style={box ? `height: ${box.h}px;` : ''}>
							<NotesCard tall={isFullscreen('dashboard-detail', 'notes')} collapsible={false} showStatus={show('statut')} showCount={show('compteur')} />
						</div>
					{/snippet}
				</Block>
			{/if}
		{/each}
		</TileCanvas>
	{/snippet}

	<!-- The detail grid is one gesture away, under a quiet accordion -->
	<div class="section-rule detail-rule">
		<span>Vue détaillée</span>
		<button type="button" class="detail-toggle" aria-expanded={detailOpen} aria-controls="dashboard-detail-panel" onclick={toggleDetail}>
			<svg class="detail-chevron" class:open={detailOpen} width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
			{detailOpen ? 'Replier' : 'Déplier'}
		</button>
	</div>
	<div class="detail-panel" class:open={detailOpen} id="dashboard-detail-panel" inert={!detailOpen}>
		<div class="detail-panel-inner">
			{#if detailMounted}
				{@render detailCanvas()}
			{/if}
		</div>
	</div>
	{/if}
{/if}

<style>
	.icon-btn {
		display: inline-flex;
		flex-shrink: 0;
		align-items: center;
		justify-content: center;
		width: 26px;
		height: 26px;
		border-radius: 6px;
		border: 1px solid var(--border);
		color: var(--text-secondary);
		cursor: pointer;
	}

	.icon-btn svg {
		width: 15px;
		height: 15px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.8;
		stroke-linecap: round;
		stroke-linejoin: round;
	}

	.icon-btn:hover,
	.icon-on {
		color: var(--text);
		background-color: var(--surface-2);
	}

	/* « Vue détaillée » toggle: quiet, right after the rule label */
	.detail-toggle {
		display: inline-flex;
		align-items: center;
		gap: 5px;
		padding: 2px 4px;
		border-radius: 6px;
		font-size: 10.5px;
		font-weight: 500;
		letter-spacing: 0.08em;
		color: var(--text-3);
		cursor: pointer;
		transition: color var(--motion-base) ease;
	}

	.detail-toggle:hover {
		color: var(--accent);
	}

	.detail-chevron {
		transition: transform var(--motion-base) var(--ease-out);
	}

	.detail-chevron.open {
		transform: rotate(180deg);
	}

	/* Soft accordion: grid-rows 0fr → 1fr animates the height without measuring, opacity follows;
	   visibility waits for the closing fold to finish before hiding the panel */
	.detail-panel {
		display: grid;
		grid-template-rows: 0fr;
		visibility: hidden;
		opacity: 0;
		transition:
			grid-template-rows var(--motion-slow) var(--ease-out),
			opacity var(--motion-base) var(--ease-out),
			visibility 0s var(--motion-slow);
	}

	.detail-panel.open {
		grid-template-rows: 1fr;
		visibility: visible;
		opacity: 1;
		transition:
			grid-template-rows var(--motion-slow) var(--ease-out),
			opacity var(--motion-base) var(--ease-out),
			visibility 0s;
	}

	.detail-panel-inner {
		min-height: 0;
		overflow: hidden;
	}

	@media (prefers-reduced-motion: reduce) {
		.detail-panel,
		.detail-chevron {
			transition: none;
		}
	}
</style>
