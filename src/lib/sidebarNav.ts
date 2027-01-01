/**
 * Sidebar model (pure module, testable with tsx): link groups, pinned Transactions views and their
 * relative periods, the modes of the bottom card and the dates the badges count from.
 */

import type { CategoryId } from './types';

export type NavHref = '/' | '/budget' | '/echeancier' | '/analyse' | '/transactions' | '/trier' | '/patrimoine' | '/crypto' | '/voiture' | '/energie' | '/maison' | '/portage' | '/avantages' | '/cra' | '/envies' | '/sante' | '/ia' | '/rapport' | '/simulateur' | '/impot' | '/bilan';

export interface NavLink {
	href: NavHref;
	label: string;
	short: string;
	/** G + key shortcut. */
	key: string;
}

export interface NavGroup {
	id: 'daily' | 'understand' | 'owned';
	label: string;
	links: readonly NavLink[];
}

/** Sidebar links in three groups: what is checked every day, what explains, what is owned. */
export const NAV_GROUPS: readonly NavGroup[] = [
	{
		id: 'daily',
		label: 'Au quotidien',
		links: [
			{ href: '/', label: 'Accueil', short: 'Accueil', key: 'D' },
			{ href: '/budget', label: 'Budget', short: 'Budget', key: 'B' },
			{ href: '/echeancier', label: 'Échéancier', short: 'Échéances', key: 'E' },
			{ href: '/transactions', label: 'Transactions', short: 'Transac.', key: 'T' },
			{ href: '/trier', label: 'À traiter', short: 'Traiter', key: 'I' },
			{ href: '/envies', label: 'Envies', short: 'Envies', key: 'L' }
		]
	},
	{
		id: 'understand',
		label: 'Comprendre',
		links: [
			{ href: '/bilan', label: 'Bilan', short: 'Bilan', key: 'Q' },
			{ href: '/analyse', label: 'Analyse', short: 'Analyse', key: 'A' },
			{ href: '/rapport', label: 'Rapport du mois', short: 'Rapport', key: 'R' },
			{ href: '/simulateur', label: 'Simulateur', short: 'Simulateur', key: 'W' },
			{ href: '/ia', label: 'Analyse IA', short: 'IA', key: 'J' }
		]
	},
	{
		id: 'owned',
		label: "Ce que j'ai",
		links: [
			{ href: '/patrimoine', label: 'Patrimoine', short: 'Patrimoine', key: 'P' },
			{ href: '/crypto', label: 'Crypto', short: 'Crypto', key: 'C' },
			{ href: '/voiture', label: 'Voiture', short: 'Voiture', key: 'V' },
			{ href: '/energie', label: 'Énergie', short: 'Énergie', key: 'N' },
			{ href: '/maison', label: 'Maison', short: 'Maison', key: 'M' },
			{ href: '/portage', label: 'Portage', short: 'Portage', key: 'O' },
			{ href: '/avantages', label: 'Avantages', short: 'Avantages', key: 'K' },
			{ href: '/cra', label: 'CRA', short: 'CRA', key: 'U' },
			{ href: '/sante', label: 'Santé', short: 'Santé', key: 'S' },
			{ href: '/impot', label: 'Impôt', short: 'Impôt', key: 'F' }
		]
	}
];

/** Every grouped link, in sidebar order. */
export const NAV_LINKS: readonly NavLink[] = NAV_GROUPS.flatMap((g) => g.links);

/** Groups keeping only the links `enabled` accepts; a group left empty is dropped. */
export function visibleGroups(enabled: (href: NavHref) => boolean): NavGroup[] {
	return NAV_GROUPS.map((g) => ({ ...g, links: g.links.filter((l) => enabled(l.href)) })).filter((g) => g.links.length > 0);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO day `days` after `iso` (negative: before). */
export function shiftDay(iso: string, days: number): string {
	const d = new Date(`${iso}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + days);
	return d.toISOString().slice(0, 10);
}

/** First and last day of a 'YYYY-MM' month. */
function monthRange(key: string): { from: string; to: string } {
	const [y, m] = key.split('-').map(Number);
	const last = new Date(Date.UTC(y!, m!, 0)).getUTCDate();
	return { from: `${key}-01`, to: `${key}-${pad(last)}` };
}

/** Month before a 'YYYY-MM' month. */
export function previousMonth(key: string): string {
	const [y, m] = key.split('-').map(Number);
	return m === 1 ? `${y! - 1}-12` : `${y}-${pad(m! - 1)}`;
}

/**
 * Period of a pinned view. The relative ones follow the calendar (« ce mois » is always the
 * current month), a fixed one keeps its dates.
 */
export type ViewPeriod = { kind: 'all' } | { kind: 'month' } | { kind: 'last-month' } | { kind: 'year' } | { kind: '30d' } | { kind: 'range'; from: string; to: string };

/** Dates a period covers on `today` ('' = open end). */
export function resolvePeriod(p: ViewPeriod, today: string): { from: string; to: string } {
	switch (p.kind) {
		case 'all':
			return { from: '', to: '' };
		case 'month':
			return monthRange(today.slice(0, 7));
		case 'last-month':
			return monthRange(previousMonth(today.slice(0, 7)));
		case 'year':
			return { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
		case '30d':
			return { from: shiftDay(today, -29), to: today };
		case 'range':
			return { from: p.from, to: p.to };
	}
}

/**
 * Months a monthly view is measured against: the 6 before it, « ce mois » cut at the same day
 * (1st–15th against 1st–15th), « mois dernier » whole. null for the other periods.
 */
export function baselineRanges(p: ViewPeriod, today: string, months = 6): { month: string; from: string; to: string }[] | null {
	if (p.kind !== 'month' && p.kind !== 'last-month') return null;
	let key = p.kind === 'month' ? today.slice(0, 7) : previousMonth(today.slice(0, 7));
	const day = today.slice(8, 10);
	const out: { month: string; from: string; to: string }[] = [];
	for (let i = 0; i < months; i++) {
		key = previousMonth(key);
		const r = monthRange(key);
		out.push({ month: key, from: r.from, to: p.kind === 'month' && `${key}-${day}` < r.to ? `${key}-${day}` : r.to });
	}
	return out;
}

/** Gap of a total to the average of its past months (0.32 = +32 %); null with fewer than 3 months or no spending. */
export function gapToAverage(total: number, past: readonly number[], minMonths = 3): number | null {
	if (past.length < minMonths) return null;
	const avg = past.reduce((s, x) => s + x, 0) / past.length;
	return avg > 0.005 ? Math.round((total / avg - 1) * 1000) / 1000 : null;
}

/** Period a filter's dates stand for on `today`: a relative one when they match it, else fixed dates. */
export function periodOf(from: string, to: string, today: string): ViewPeriod {
	if (!from && !to) return { kind: 'all' };
	for (const kind of ['month', 'last-month', 'year', '30d'] as const) {
		const r = resolvePeriod({ kind }, today);
		if (r.from === from && r.to === to) return { kind };
	}
	return { kind: 'range', from, to };
}

/** Words of a period in a view name (« ce mois »), '' for all time. */
export function periodLabel(p: ViewPeriod, formatDay: (iso: string) => string): string {
	switch (p.kind) {
		case 'all':
			return '';
		case 'month':
			return 'ce mois';
		case 'last-month':
			return 'mois dernier';
		case 'year':
			return 'cette année';
		case '30d':
			return '30 jours';
		case 'range':
			return p.from && p.to ? `${formatDay(p.from)} → ${formatDay(p.to)}` : p.from ? `depuis ${formatDay(p.from)}` : `jusqu'au ${formatDay(p.to)}`;
	}
}

/** Filters a pinned view gives back to the Transactions page. */
export interface ViewFilters {
	categoryId?: CategoryId;
	/** Subcategory; null = operations without one. */
	subId?: string | null;
	search?: string;
	accountId?: string;
	tag?: string;
	type?: 'CRDT' | 'DBIT';
	minAmount?: number;
	maxAmount?: number;
}

export interface PinnedView {
	id: string;
	name: string;
	filters: ViewFilters;
	period: ViewPeriod;
}

/** Most views kept in the sidebar: past it the oldest one makes room. */
export const MAX_VIEWS = 8;

/** Does a pinned view filter anything (a view of every operation is no view)? */
export function isUsefulView(filters: ViewFilters, period: ViewPeriod): boolean {
	return Object.keys(filters).length > 0 || period.kind !== 'all';
}

/** Filters without their empty fields (a stored view keeps only what it filters on). */
export function compactFilters(f: ViewFilters): ViewFilters {
	const out: ViewFilters = {};
	if (f.categoryId) out.categoryId = f.categoryId;
	if (f.subId !== undefined) out.subId = f.subId;
	if (f.search?.trim()) out.search = f.search.trim();
	if (f.accountId) out.accountId = f.accountId;
	if (f.tag) out.tag = f.tag;
	if (f.type) out.type = f.type;
	if (typeof f.minAmount === 'number') out.minAmount = f.minAmount;
	if (typeof f.maxAmount === 'number') out.maxAmount = f.maxAmount;
	return out;
}

/** Default name of a view: what it filters on (« Alimentation »), else its period (« Ce mois »); the sidebar shows the period under it. */
export function defaultViewName(parts: { category?: string; sub?: string; search?: string; account?: string; tag?: string; type?: 'CRDT' | 'DBIT' }, period: string): string {
	const words = [
		parts.sub ? `${parts.category ?? ''} › ${parts.sub}`.replace(/^ › /, '') : parts.category,
		parts.search ? `« ${parts.search} »` : undefined,
		parts.tag ? `#${parts.tag}` : undefined,
		parts.account,
		parts.type === 'CRDT' ? 'Entrées' : parts.type === 'DBIT' ? 'Sorties' : undefined
	].filter((w): w is string => !!w);
	const head = words.slice(0, 2).join(' · ');
	return head || (period ? period.charAt(0).toUpperCase() + period.slice(1) : 'Toutes les opérations');
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function sanitizePeriod(raw: unknown): ViewPeriod | null {
	if (!raw || typeof raw !== 'object') return null;
	const p = raw as Record<string, unknown>;
	if (p.kind === 'range') {
		const from = typeof p.from === 'string' && (p.from === '' || ISO_DAY.test(p.from)) ? p.from : null;
		const to = typeof p.to === 'string' && (p.to === '' || ISO_DAY.test(p.to)) ? p.to : null;
		return from !== null && to !== null && (from || to) ? { kind: 'range', from, to } : null;
	}
	return p.kind === 'all' || p.kind === 'month' || p.kind === 'last-month' || p.kind === 'year' || p.kind === '30d' ? { kind: p.kind } : null;
}

function sanitizeFilters(raw: unknown, isCategory: (id: string) => boolean): ViewFilters {
	if (!raw || typeof raw !== 'object') return {};
	const f = raw as Record<string, unknown>;
	return compactFilters({
		categoryId: typeof f.categoryId === 'string' && isCategory(f.categoryId) ? (f.categoryId as CategoryId) : undefined,
		subId: f.subId === null || typeof f.subId === 'string' ? f.subId : undefined,
		search: typeof f.search === 'string' ? f.search : undefined,
		accountId: typeof f.accountId === 'string' ? f.accountId : undefined,
		tag: typeof f.tag === 'string' ? f.tag : undefined,
		type: f.type === 'CRDT' || f.type === 'DBIT' ? f.type : undefined,
		minAmount: typeof f.minAmount === 'number' && Number.isFinite(f.minAmount) ? f.minAmount : undefined,
		maxAmount: typeof f.maxAmount === 'number' && Number.isFinite(f.maxAmount) ? f.maxAmount : undefined
	});
}

/** Stored views, invalid entries dropped (never throws). */
export function sanitizeViews(raw: unknown, isCategory: (id: string) => boolean): PinnedView[] {
	if (!Array.isArray(raw)) return [];
	const seen = new Set<string>();
	const out: PinnedView[] = [];
	for (const v of raw) {
		if (!v || typeof v !== 'object') continue;
		const r = v as Record<string, unknown>;
		const period = sanitizePeriod(r.period);
		if (typeof r.id !== 'string' || !r.id || seen.has(r.id) || typeof r.name !== 'string' || !r.name.trim() || !period) continue;
		const filters = sanitizeFilters(r.filters, isCategory);
		if (!isUsefulView(filters, period)) continue;
		seen.add(r.id);
		out.push({ id: r.id, name: r.name.trim().slice(0, 60), filters, period });
	}
	return out.slice(-MAX_VIEWS);
}

/** Same filters and period: pinning it again only renames it. */
export function sameView(a: Pick<PinnedView, 'filters' | 'period'>, b: Pick<PinnedView, 'filters' | 'period'>): boolean {
	return JSON.stringify(compactFilters(a.filters)) === JSON.stringify(compactFilters(b.filters)) && JSON.stringify(a.period) === JSON.stringify(b.period);
}

/** Views after pinning `view`: an identical view is replaced in place, the oldest drops past MAX_VIEWS. */
export function pinView(views: readonly PinnedView[], view: PinnedView): PinnedView[] {
	const i = views.findIndex((v) => sameView(v, view));
	if (i >= 0) return [...views];
	return [...views, view].slice(-MAX_VIEWS);
}

/** Bottom card of the sidebar: net worth, what is left of the month's envelopes, spent this month. */
export type CardMode = 'patrimoine' | 'reste' | 'depense';

export const CARD_MODES: readonly CardMode[] = ['patrimoine', 'reste', 'depense'];

/** Next mode among the available ones (the current one when it is the only one). */
export function nextCardMode(current: CardMode, available: readonly CardMode[]): CardMode {
	if (available.length === 0) return current;
	const i = available.indexOf(current);
	return available[(i + 1) % available.length]!;
}

/** Mode shown: the stored one when available, else the first available. */
export function shownCardMode(stored: CardMode, available: readonly CardMode[]): CardMode | null {
	return available.includes(stored) ? stored : (available[0] ?? null);
}

/**
 * What is left of the month's envelopes: for each category with a budget, the budget minus its
 * spending (an envelope already past counts as 0, it does not eat the others). null without budgets.
 */
export function envelopesLeft(budgets: Readonly<Record<string, number | undefined>>, spent: ReadonlyMap<string, number>): { left: number; total: number } | null {
	let left = 0;
	let total = 0;
	for (const [id, budget] of Object.entries(budgets)) {
		if (!budget || budget <= 0) continue;
		total += budget;
		left += Math.max(0, budget - Math.max(0, spent.get(id) ?? 0));
	}
	return total > 0 ? { left: Math.round(left * 100) / 100, total: Math.round(total * 100) / 100 } : null;
}

/** Deadlines due from `today` to `today + days` inclusive. */
export function dueWithin<T extends { date: string }>(items: readonly T[], today: string, days: number): T[] {
	const end = shiftDay(today, days);
	return items.filter((i) => i.date >= today && i.date <= end);
}

/** Month whose report the Rapport badge points to: the last closed month, when it has operations and is not seen yet. */
export function unreadReport(today: string, seen: string, monthsWithData: ReadonlySet<string>): string | null {
	const closed = previousMonth(today.slice(0, 7));
	return monthsWithData.has(closed) && seen < closed ? closed : null;
}
