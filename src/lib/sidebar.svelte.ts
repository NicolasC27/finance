/**
 * Sidebar state, app side: pinned Transactions views (with their live totals), the mode of the
 * bottom card, the month of the last report read, and the live badges of the links.
 */

import { CATEGORIES, categorize, getCategory, txKey } from './categories';
import { subcategorize, getSubcategory } from './subcategories';
import { budgetState } from './budget.svelte';
import { getMerchantCategoryMap } from './store.svelte';
import { getBudgetTransactions, getListedTransactions, isExcluded } from './transfers.svelte';
import { getCurrentMonth, getSpentThisMonth } from './envelopes.svelte';
import { budgetsFor } from './envelopeCarry.svelte';
import { getSchedule } from './schedule.svelte';
import { accountLabel } from './accounts.svelte';
import { accountOf } from './scope';
import { isComputedEntry, isPending, signedAmount } from './data';
import { isBudgetFlow, monthTotals } from './totals';
import { flowKind } from './flow';
import { hasTag } from './tags';
import { transactionSearchText } from './merchantSearch';
import { fold } from './searchQuery';
import { formatDateShort, monthKeyOf } from './format';
import { todayIso } from './rangeCalendar';
import { persistJson, persistRaw } from './storage';
import {
	CARD_MODES,
	compactFilters,
	defaultViewName,
	dueWithin,
	envelopesLeft,
	isUsefulView,
	periodLabel,
	periodOf,
	pinView,
	baselineRanges,
	gapToAverage,
	resolvePeriod,
	sameView,
	sanitizeViews,
	unreadReport,
	type CardMode,
	type PinnedView,
	type ViewFilters
} from './sidebarNav';
import type { CategoryId, Transaction } from './types';

const VIEWS_KEY = 'budget:sidebar-views';
const CARD_KEY = 'budget:sidebar-card';
const REPORT_SEEN_KEY = 'budget:report-seen';

const CATEGORY_IDS = new Set<string>(CATEGORIES.map((c) => c.id));

function readRaw(key: string): string | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

function loadViews(): PinnedView[] {
	try {
		return sanitizeViews(JSON.parse(readRaw(VIEWS_KEY) ?? '[]'), (id) => CATEGORY_IDS.has(id));
	} catch {
		return [];
	}
}

function loadCard(): CardMode {
	const raw = readRaw(CARD_KEY);
	return CARD_MODES.includes(raw as CardMode) ? (raw as CardMode) : 'patrimoine';
}

export const sidebarState = $state({
	views: loadViews(),
	card: loadCard(),
	reportSeen: readRaw(REPORT_SEEN_KEY) ?? ''
});

/** Day the badges and the relative periods count from, checked every minute (a tab left open past midnight moves on). */
let today = $state(todayIso());
if (typeof window !== 'undefined') {
	setInterval(() => {
		const d = todayIso();
		if (d !== today) today = d;
	}, 60_000);
}

/** Today (« AAAA-MM-JJ »), refreshed every minute: what the sidebar dates count from. */
export function getToday(): string {
	return today;
}

function saveViews(): void {
	persistJson(VIEWS_KEY, sidebarState.views);
}

/** Current Transactions filters, as the page holds them. */
export interface CurrentFilters extends ViewFilters {
	from: string;
	to: string;
}

/** View a set of filters stands for (its dates read as « ce mois », « cette année »… when they match). */
function viewOf(current: CurrentFilters): Pick<PinnedView, 'filters' | 'period'> {
	const { from, to, ...rest } = current;
	return { filters: compactFilters(rest), period: periodOf(from, to, today) };
}

/** Can these filters be pinned (they filter something)? */
export function canPin(current: CurrentFilters): boolean {
	const v = viewOf(current);
	return isUsefulView(v.filters, v.period);
}

/** Pins the current filters in the sidebar (a view already there keeps its name); null when nothing is filtered. */
export function pinCurrentView(current: CurrentFilters): { name: string; existed: boolean } | null {
	const { filters, period } = viewOf(current);
	if (!isUsefulView(filters, period)) return null;
	const name = defaultViewName(
		{
			category: filters.categoryId ? getCategory(filters.categoryId).label : undefined,
			sub: filters.subId === null ? 'sans sous-catégorie' : filters.subId ? (getSubcategory(filters.subId)?.label ?? filters.subId) : undefined,
			search: filters.search,
			account: filters.accountId ? accountLabel(filters.accountId) : undefined,
			tag: filters.tag,
			type: filters.type
		},
		periodLabel(period, (iso) => formatDateShort(iso))
	);
	const existing = sidebarState.views.find((v) => sameView(v, { filters, period }));
	if (existing) return { name: existing.name, existed: true };
	sidebarState.views = pinView(sidebarState.views, { id: `v${Date.now().toString(36)}`, name, filters, period });
	saveViews();
	return { name, existed: false };
}

export function renameView(id: string, name: string): void {
	const clean = name.trim().slice(0, 60);
	if (!clean) return;
	sidebarState.views = sidebarState.views.map((v) => (v.id === id ? { ...v, name: clean } : v));
	saveViews();
}

export function unpinView(id: string): PinnedView | null {
	const view = sidebarState.views.find((v) => v.id === id) ?? null;
	sidebarState.views = sidebarState.views.filter((v) => v.id !== id);
	saveViews();
	return view;
}

/** Puts back a view removed by mistake (toast « Annuler »), at its place. */
export function restoreView(view: PinnedView, index: number): void {
	if (sidebarState.views.some((v) => v.id === view.id)) return;
	const views = [...sidebarState.views];
	views.splice(Math.min(index, views.length), 0, view);
	sidebarState.views = views;
	saveViews();
}

/** Moves a view one place up or down. */
export function moveView(id: string, step: -1 | 1): void {
	const i = sidebarState.views.findIndex((v) => v.id === id);
	const j = i + step;
	if (i < 0 || j < 0 || j >= sidebarState.views.length) return;
	const views = [...sidebarState.views];
	[views[i], views[j]] = [views[j]!, views[i]!];
	sidebarState.views = views;
	saveViews();
}

/** Period of a view in words (« ce mois », « toute la période »). */
export function viewPeriodLabel(view: PinnedView): string {
	return periodLabel(view.period, (iso) => formatDateShort(iso)) || 'toute la période';
}

/** Filter the Transactions page applies when a view opens (its period resolved on today). */
export function viewTxFilter(view: PinnedView) {
	const { from, to } = resolvePeriod(view.period, today);
	const f = view.filters;
	return { categoryId: f.categoryId, subId: f.subId, search: f.search, accountId: f.accountId, tag: f.tag, type: f.type, minAmount: f.minAmount, maxAmount: f.maxAmount, from, to };
}

/**
 * Does an operation pass these filters (same rules as the Transactions list; `q` folded)? Shared by
 * the pinned views' totals and the palette's instant answers.
 */
export function matchesTxFilters(tx: Transaction, f: ViewFilters, from: string, to: string, q: string): boolean {
	if (f.type && tx.credit_debit_indicator !== f.type) return false;
	if (f.accountId && (isComputedEntry(tx) ? '' : accountOf(tx)) !== f.accountId) return false;
	if (f.tag && !hasTag(tx.tags, f.tag)) return false;
	if (f.categoryId && categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap()) !== f.categoryId) return false;
	if (f.subId !== undefined && subcategorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap()) !== f.subId) return false;
	if (from && tx.booking_date < from) return false;
	if (to && tx.booking_date > to) return false;
	if (f.minAmount !== undefined && Math.abs(signedAmount(tx)) < f.minAmount) return false;
	if (f.maxAmount !== undefined && Math.abs(signedAmount(tx)) > f.maxAmount) return false;
	if (q && !transactionSearchText(tx).includes(q)) return false;
	return true;
}

/** Total of a view, counted like the Transactions header: spending when there is some, else income. */
export interface ViewTotal {
	amount: number;
	kind: 'expense' | 'income' | 'none';
	count: number;
	/** Monthly spending view: gap to its average over the 6 previous months (0.32 = +32 %), at the same day for « ce mois ». */
	gap: number | null;
	/** That average (€). */
	average: number | null;
}

const viewTotals = $derived.by((): Map<string, ViewTotal> => {
	const out = new Map<string, ViewTotal>();
	if (sidebarState.views.length === 0) return out;
	const txs = getListedTransactions();
	const mm = getMerchantCategoryMap();
	/** Totals of a view over several date ranges that do not overlap, in one pass over the operations. */
	const sum = (filters: ViewFilters, ranges: readonly { from: string; to: string }[], q: string) => {
		const out = ranges.map(() => ({ income: 0, expense: 0, count: 0 }));
		for (const tx of txs) {
			const i = ranges.findIndex((r) => (!r.from || tx.booking_date >= r.from) && (!r.to || tx.booking_date <= r.to));
			if (i < 0 || !matchesTxFilters(tx, filters, '', '', q)) continue;
			const t = out[i]!;
			t.count++;
			if (!isBudgetFlow(tx) || isExcluded(txKey(tx))) continue;
			const kind = flowKind(categorize(tx, budgetState.overrides, undefined, mm));
			if (kind === 'income') t.income += signedAmount(tx);
			else if (kind === 'expense') t.expense -= signedAmount(tx);
		}
		return out;
	};
	const months = new Set(txs.filter((tx) => tx.booking_date).map((tx) => tx.booking_date.slice(0, 7)));
	const r = (n: number) => Math.round(n * 100) / 100;
	for (const view of sidebarState.views) {
		const { from, to } = resolvePeriod(view.period, today);
		const q = fold((view.filters.search ?? '').trim());
		const baseline = (baselineRanges(view.period, today) ?? []).filter((m) => months.has(m.month));
		const [{ income, expense, count }, ...pastTotals] = sum(view.filters, [{ from, to }, ...baseline], q);
		let gap: number | null = null;
		let average: number | null = null;
		if (expense > 0.005 && baselineRanges(view.period, today)) {
			const past = pastTotals.map((t) => t.expense);
			gap = gapToAverage(expense, past);
			average = gap === null ? null : r(past.reduce((s, x) => s + x, 0) / past.length);
		}
		out.set(
			view.id,
			expense > 0.005
				? { amount: r(expense), kind: 'expense', count, gap, average }
				: income > 0.005
					? { amount: r(income), kind: 'income', count, gap: null, average: null }
					: { amount: 0, kind: 'none', count, gap: null, average: null }
		);
	}
	return out;
});

export function getViewTotal(id: string): ViewTotal | null {
	return viewTotals.get(id) ?? null;
}

/** Bottom card mode, remembered. */
export function setCardMode(mode: CardMode): void {
	sidebarState.card = mode;
	persistRaw(CARD_KEY, mode);
}

/** Spending of the current month, counted like the budget. */
const spentThisMonth = $derived(
	monthTotals(getBudgetTransactions(), getCurrentMonth(), (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap())).expenses
);

export function getMonthSpent(): number {
	return spentThisMonth;
}

/** What is left of this month's envelopes (null without any budget). */
export function getEnvelopesLeft(): { left: number; total: number } | null {
	return envelopesLeft(budgetsFor(getCurrentMonth()) as Record<string, number | undefined>, getSpentThisMonth());
}

/** Deadlines of the next 3 days (Échéancier badge). */
const dueSoon = $derived(dueWithin(getSchedule(10).filter((i) => i.kind !== 'income'), today, 3));

export function getDueSoon() {
	return dueSoon;
}

/** Categories past their envelope this month (Budget badge). */
const overEnvelopes = $derived.by((): CategoryId[] => {
	const spent = getSpentThisMonth();
	return (Object.entries(budgetsFor(getCurrentMonth())) as [CategoryId, number | undefined][]).filter(([id, b]) => !!b && b > 0 && (spent.get(id) ?? 0) > b).map(([id]) => id);
});

export function getOverEnvelopes(): CategoryId[] {
	return overEnvelopes;
}

/** Months with confirmed budget operations. */
const monthsWithData = $derived(new Set(getBudgetTransactions().filter((tx) => !isPending(tx)).map((tx) => monthKeyOf(tx.booking_date))));

/** Closed month whose report is not read yet (Rapport badge), null when none. */
export function getUnreadReport(): string | null {
	return unreadReport(today, sidebarState.reportSeen, monthsWithData);
}

/** The report of the last closed month is read: the badge goes away until next month. */
export function markReportSeen(): void {
	const month = getUnreadReport();
	if (!month) return;
	sidebarState.reportSeen = month;
	persistRaw(REPORT_SEEN_KEY, month);
}
