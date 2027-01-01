import type { RoutePath } from './router.svelte';
import { shiftMonth, shortMonth } from './rangeCalendar';

/**
 * Geometry of the « Carte » design (#230, #231): the home page is one plane of islands (world
 * coordinates, px at scale 1) seen through a viewport with a pan/zoom view. Everything here is
 * pure: positions, zoom clamping, zooming around a point, pan limits, the fitted view, the
 * minimap projection, the level-of-detail threshold, the semantic zoom (an island zoomed past
 * PAGE_SCALE becomes its page), the time axis (#235: the plane is one strip of a band of months,
 * one strip per month, slid sideways) and the stored view.
 */

export type IslandId = 'month' | 'budget' | 'schedule' | 'transactions' | 'triage' | 'analysis' | 'report' | 'simulator' | 'ai' | 'wealth' | 'crypto' | 'car' | 'energy' | 'house' | 'portage' | 'tax';

/** The sidebar's three groups, in the same order. */
export type IslandGroup = 'daily' | 'understand' | 'owned';

export interface Island {
	id: IslandId;
	title: string;
	/** Short name for the navigation chips. */
	short: string;
	/** Page the island turns into when zoomed in. */
	href: RoutePath;
	group: IslandGroup;
	x: number;
	y: number;
	w: number;
	h: number;
}

/** Props every island component takes: the month it shows and whether the view is detailed. */
export interface IslandProps {
	month: string;
	detailed: boolean;
	/** The month is ahead of the data: planned envelopes and projected deadlines, marked « prévu ». */
	projected: boolean;
}

export const GROUP_LABELS: Record<IslandGroup, string> = { daily: 'Au quotidien', understand: 'Comprendre', owned: 'Ce que j’ai' };

/**
 * One island per page, placed by meaning. The month at the origin with the daily pages around it
 * (schedule above, envelopes right, operations and the sorting queue left); the « Comprendre »
 * pages in a row above; what is owned below (wealth under the month, crypto next to it, portage
 * next to tax) and on the far left (energy above the house); the car at the north-east edge.
 * The plane is 1920 × 1220 world px; the bottom-left corner under the house stays free for the
 * minimap.
 */
export const ISLANDS: readonly Island[] = [
	{ id: 'month', title: 'Ce mois', short: 'Accueil', href: '/', group: 'daily', x: 0, y: 0, w: 560, h: 300 },
	{ id: 'schedule', title: 'Échéances à venir', short: 'Échéances', href: '/echeancier', group: 'daily', x: 0, y: -300, w: 560, h: 260 },
	{ id: 'budget', title: 'Enveloppes', short: 'Budget', href: '/budget', group: 'daily', x: 600, y: -120, w: 380, h: 420 },
	{ id: 'transactions', title: 'Transactions récentes', short: 'Transac.', href: '/transactions', group: 'daily', x: -520, y: -300, w: 460, h: 260 },
	{ id: 'triage', title: 'À traiter', short: 'Traiter', href: '/trier', group: 'daily', x: -520, y: 0, w: 460, h: 300 },
	{ id: 'analysis', title: 'Analyse', short: 'Analyse', href: '/analyse', group: 'understand', x: -520, y: -660, w: 460, h: 320 },
	{ id: 'report', title: 'Rapport du mois', short: 'Rapport', href: '/rapport', group: 'understand', x: 0, y: -660, w: 270, h: 140 },
	{ id: 'simulator', title: 'Simulateur', short: 'Simulateur', href: '/simulateur', group: 'understand', x: 300, y: -660, w: 260, h: 140 },
	{ id: 'ai', title: 'Analyse IA', short: 'IA', href: '/ia', group: 'understand', x: 0, y: -500, w: 560, h: 160 },
	{ id: 'wealth', title: 'Patrimoine', short: 'Patrimoine', href: '/patrimoine', group: 'owned', x: 0, y: 340, w: 560, h: 220 },
	{ id: 'crypto', title: 'Crypto', short: 'Crypto', href: '/crypto', group: 'owned', x: 600, y: 340, w: 380, h: 220 },
	{ id: 'car', title: 'Voiture', short: 'Voiture', href: '/voiture', group: 'owned', x: 600, y: -660, w: 380, h: 320 },
	{ id: 'energy', title: 'Énergie', short: 'Énergie', href: '/energie', group: 'owned', x: -940, y: -300, w: 360, h: 300 },
	{ id: 'house', title: 'Maison', short: 'Maison', href: '/maison', group: 'owned', x: -940, y: 40, w: 360, h: 300 },
	{ id: 'portage', title: 'Portage', short: 'Portage', href: '/portage', group: 'owned', x: -520, y: 340, w: 220, h: 220 },
	{ id: 'tax', title: 'Impôt', short: 'Impôt', href: '/impot', group: 'owned', x: -280, y: 340, w: 220, h: 220 }
];

export const ZOOM_MIN = 0.4;
export const ZOOM_MAX = 2;
/** Below this scale an island shows its title and one figure only. */
export const LOD_SCALE = 0.7;
/** From this scale on, the island under the zoom focus is shown as its page. */
export const PAGE_SCALE = 1.3;
/** World margin kept visible around the islands when panning. */
export const PAN_MARGIN = 120;
/** Size on screen (px) the summary line of an island keeps at least, whatever the zoom. */
export const SUMMARY_SUB_PX = 16;
/**
 * Stored pan/zoom. Outside the `budget:` namespace on purpose: those keys are mirrored into the
 * shared database by the disk storage, and the view belongs to one screen (a phone and a desktop
 * should not fight over it), so it stays in this browser's localStorage.
 */
export const VIEW_KEY = 'carte:view';
/** Bumped when the islands move: a view stored for an older plane is dropped (it could cut an island). */
export const MAP_LAYOUT = 3;

export interface Insets {
	top: number;
	right: number;
	bottom: number;
	left: number;
}

/** Screen room kept around the fitted plane: the top bar (chips and zoom tools) and the margins. */
export const FIT_INSETS: Insets = { top: 72, right: 16, bottom: 24, left: 16 };
/** Minimap frame, anchored to the bottom-left corner with its margin. */
export const MINIMAP = { w: 168, h: 104, margin: 16 } as const;

export interface Size {
	w: number;
	h: number;
}

/** Screen position of the world origin and the scale. */
export interface View {
	x: number;
	y: number;
	scale: number;
}

export interface Bounds {
	minX: number;
	minY: number;
	maxX: number;
	maxY: number;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface Point {
	x: number;
	y: number;
}

export function clampScale(scale: number): number {
	return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale));
}

export function isDetailed(scale: number): boolean {
	return scale >= LOD_SCALE;
}

/**
 * Factor the summary typography grows by when the plane is zoomed out, so a figure stays legible
 * on screen: 1 at the detail threshold, up to 1.8 at the smallest zoom.
 */
export function summaryBoost(scale: number): number {
	return Math.min(1.8, Math.max(1, LOD_SCALE / scale));
}

/** Islands of the pages `enabled` accepts (a switched-off module has no island). */
export function enabledIslands(enabled: (href: RoutePath) => boolean, islands: readonly Island[] = ISLANDS): Island[] {
	return islands.filter((i) => enabled(i.href));
}

/** The islands by group, in sidebar order; a group left empty is dropped. */
export function islandGroups(islands: readonly Island[]): { id: IslandGroup; label: string; islands: Island[] }[] {
	return (['daily', 'understand', 'owned'] as const).map((id) => ({ id, label: GROUP_LABELS[id], islands: islands.filter((i) => i.group === id) })).filter((g) => g.islands.length > 0);
}

/** Island of a page, null for a page without one (history) or a switched-off module. */
export function islandOfRoute(path: string, islands: readonly Island[] = ISLANDS): Island | null {
	return islands.find((i) => i.href === path) ?? null;
}

export function worldBounds(islands: readonly Island[] = ISLANDS): Bounds {
	const b: Bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
	for (const i of islands) {
		b.minX = Math.min(b.minX, i.x);
		b.minY = Math.min(b.minY, i.y);
		b.maxX = Math.max(b.maxX, i.x + i.w);
		b.maxY = Math.max(b.maxY, i.y + i.h);
	}
	return b;
}

/** Zooms by `factor` keeping the world point under the screen point (cx, cy) in place. */
export function zoomAt(view: View, factor: number, cx: number, cy: number): View {
	const scale = clampScale(view.scale * factor);
	const ratio = scale / view.scale;
	return { x: cx - (cx - view.x) * ratio, y: cy - (cy - view.y) * ratio, scale };
}

/** Which neighbour strips of the time band exist, so the pan may cross into them. */
export interface Slide {
	prev: boolean;
	next: boolean;
}

export const NO_SLIDE: Slide = { prev: false, next: false };

/**
 * Keeps the centre of the screen over the islands (plus a margin): the plane can never be lost
 * off-screen, and any island, even one at the edge, can be brought to the centre. Sideways the
 * centre may run one strip further where the band has a neighbour month (wrapView then brings it
 * back onto the base strip).
 */
export function clampPan(view: View, viewport: Size, bounds: Bounds = worldBounds(), slide: Slide = NO_SLIDE): View {
	const s = view.scale;
	const w = planeWidth(bounds);
	const minX = viewport.w / 2 - (bounds.maxX + PAN_MARGIN + (slide.next ? w : 0)) * s;
	const maxX = viewport.w / 2 - (bounds.minX - PAN_MARGIN - (slide.prev ? w : 0)) * s;
	const minY = viewport.h / 2 - (bounds.maxY + PAN_MARGIN) * s;
	const maxY = viewport.h / 2 - (bounds.minY - PAN_MARGIN) * s;
	return { x: Math.min(maxX, Math.max(minX, view.x)), y: Math.min(maxY, Math.max(minY, view.y)), scale: s };
}

/** View showing every island, centred in the viewport left free by the insets. */
export function fitView(viewport: Size, bounds: Bounds = worldBounds(), insets: Insets = FIT_INSETS): View {
	const availW = viewport.w - insets.left - insets.right;
	const availH = viewport.h - insets.top - insets.bottom;
	const w = bounds.maxX - bounds.minX;
	const h = bounds.maxY - bounds.minY;
	const scale = clampScale(Math.min(availW / w, availH / h));
	return {
		x: insets.left + (availW - w * scale) / 2 - bounds.minX * scale,
		y: insets.top + (availH - h * scale) / 2 - bounds.minY * scale,
		scale
	};
}

/** Screen rectangle of an island under a view. */
export function toScreen(view: View, island: Island): Rect {
	return { x: view.x + island.x * view.scale, y: view.y + island.y * view.scale, w: island.w * view.scale, h: island.h * view.scale };
}

/** Screen rectangle of the minimap. */
export function minimapRect(viewport: Size): Rect {
	return { x: MINIMAP.margin, y: viewport.h - MINIMAP.margin - MINIMAP.h, w: MINIMAP.w, h: MINIMAP.h };
}

export function intersects(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function contains(r: Rect, p: Point): boolean {
	return p.x >= r.x && p.x < r.x + r.w && p.y >= r.y && p.y < r.y + r.h;
}

/**
 * Default view (no stored view, « Recentrer »): every island fully visible under the top bar; when
 * one would sit under the minimap, the plane is fitted above the minimap instead.
 */
export function defaultView(viewport: Size, islands: readonly Island[] = ISLANDS): View {
	const bounds = worldBounds(islands);
	const fit = fitView(viewport, bounds);
	const mini = minimapRect(viewport);
	if (!islands.some((i) => intersects(toScreen(fit, i), mini))) return fit;
	return fitView(viewport, bounds, { ...FIT_INSETS, bottom: MINIMAP.h + MINIMAP.margin * 2 });
}

/** View centred on one island at the given scale. */
export function centerOn(island: Island, viewport: Size, scale: number): View {
	const s = clampScale(scale);
	return { x: viewport.w / 2 - (island.x + island.w / 2) * s, y: viewport.h / 2 - (island.y + island.h / 2) * s, scale: s };
}

/** Screen point → world point. */
export function toWorld(view: View, sx: number, sy: number): Point {
	return { x: (sx - view.x) / view.scale, y: (sy - view.y) / view.scale };
}

/** Island under a screen point, null between islands. */
export function islandAt(view: View, islands: readonly Island[], sx: number, sy: number): Island | null {
	return islands.find((i) => contains(toScreen(view, i), { x: sx, y: sy })) ?? null;
}

/**
 * Semantic zoom: from PAGE_SCALE on, the island under the zoom focus (the cursor, the pinch
 * midpoint, else the viewport centre) is shown as its page. Null below the scale or between
 * islands: zooming into empty ground opens nothing.
 */
export function pageIsland(view: View, viewport: Size, islands: readonly Island[], focus?: Point): Island | null {
	if (view.scale < PAGE_SCALE) return null;
	const p = focus ?? { x: viewport.w / 2, y: viewport.h / 2 };
	return islandAt(view, islands, p.x, p.y);
}

/** View the plane animates to before an island turns into its page: the island centred at PAGE_SCALE. */
export function pageView(island: Island, viewport: Size): View {
	return centerOn(island, viewport, PAGE_SCALE);
}

/**
 * View the plane comes back to after a page: the one before the zoom when it was below PAGE_SCALE
 * (it can never reopen the page by itself), else the island centred just under the threshold; a
 * page reached by its address (no island, no earlier view) returns to the island at scale 1.
 */
export function returnView(island: Island | null, viewport: Size, before: View | null): View | null {
	if (before && before.scale < PAGE_SCALE) return before;
	if (!island) return null;
	return centerOn(island, viewport, before ? PAGE_SCALE * 0.75 : 1);
}

export interface Minimap {
	/** World px → minimap px. */
	scale: number;
	islands: (Rect & { id: IslandId })[];
	/** The viewport as seen on the minimap, clipped to the frame. */
	viewport: Rect;
}

/** Projection of the islands and of the current viewport into a minimap frame. */
export function minimap(view: View, viewport: Size, frame: Size, islands: readonly Island[] = ISLANDS): Minimap {
	const b = worldBounds(islands);
	const pad = PAN_MARGIN;
	const w = b.maxX - b.minX + pad * 2;
	const h = b.maxY - b.minY + pad * 2;
	const scale = Math.min(frame.w / w, frame.h / h);
	const ox = (frame.w - w * scale) / 2 - (b.minX - pad) * scale;
	const oy = (frame.h - h * scale) / 2 - (b.minY - pad) * scale;
	const project = (x: number, y: number) => ({ x: ox + x * scale, y: oy + y * scale });
	const tl = toWorld(view, 0, 0);
	const br = toWorld(view, viewport.w, viewport.h);
	const p1 = project(tl.x, tl.y);
	const p2 = project(br.x, br.y);
	const vx = Math.max(0, p1.x);
	const vy = Math.max(0, p1.y);
	return {
		scale,
		islands: islands.map((i) => ({ id: i.id, ...project(i.x, i.y), w: i.w * scale, h: i.h * scale })),
		viewport: { x: vx, y: vy, w: Math.max(0, Math.min(frame.w, p2.x) - vx), h: Math.max(0, Math.min(frame.h, p2.y) - vy) }
	};
}

/** Minimap click → view centred on that world point, same scale. */
export function viewFromMinimap(view: View, viewport: Size, frame: Size, mx: number, my: number, islands: readonly Island[] = ISLANDS): View {
	const m = minimap(view, viewport, frame, islands);
	const b = worldBounds(islands);
	const pad = PAN_MARGIN;
	const w = b.maxX - b.minX + pad * 2;
	const h = b.maxY - b.minY + pad * 2;
	const ox = (frame.w - w * m.scale) / 2 - (b.minX - pad) * m.scale;
	const oy = (frame.h - h * m.scale) / 2 - (b.minY - pad) * m.scale;
	const wx = (mx - ox) / m.scale;
	const wy = (my - oy) / m.scale;
	return { x: viewport.w / 2 - wx * view.scale, y: viewport.h / 2 - wy * view.scale, scale: view.scale };
}

/**
 * A stored view carries the month it was looking at (null for a view saved before the time axis)
 * and whether it was looking at the phone ribbon (#234): a view of the other layout is of no use.
 */
export interface StoredView extends View {
	month: string | null;
	ribbon: boolean;
}

const MONTH_KEY = /^\d{4}-\d{2}$/;

/** Stored view → view, null when missing, malformed or saved for another layout of the plane. */
export function parseView(raw: string | null | undefined): StoredView | null {
	if (!raw) return null;
	try {
		const v = JSON.parse(raw) as Partial<View & { layout: number; month: unknown; ribbon: unknown }>;
		if (v.layout !== MAP_LAYOUT) return null;
		if (typeof v.x !== 'number' || typeof v.y !== 'number' || typeof v.scale !== 'number') return null;
		if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.scale)) return null;
		return { x: v.x, y: v.y, scale: clampScale(v.scale), month: typeof v.month === 'string' && MONTH_KEY.test(v.month) ? v.month : null, ribbon: v.ribbon === true };
	} catch {
		return null;
	}
}

export function serializeView(view: View, month?: string, ribbon = false): string {
	return JSON.stringify({ x: Math.round(view.x), y: Math.round(view.y), scale: Math.round(view.scale * 1000) / 1000, layout: MAP_LAYOUT, ...(month ? { month } : {}), ...(ribbon ? { ribbon } : {}) });
}

/** Wheel delta → zoom factor (pixel deltas; a trackpad pinch arrives as a wheel with ctrlKey). */
export function wheelFactor(deltaY: number, pinch: boolean): number {
	return Math.exp(-deltaY * (pinch ? 0.01 : 0.0018));
}

/* ---- Time axis (#235): one strip per month, the islands drawn once for the month under the centre ---- */

/** World gap between the plane of one month and its neighbour's. */
export const MONTH_GAP = PAN_MARGIN * 2;
/** Months after today the band reaches (projected deadlines, planned envelopes). */
export const FUTURE_MONTHS = 3;

/** Width of one month's strip: the plane plus the gap to the next one. */
export function planeWidth(bounds: Bounds = worldBounds()): number {
	return bounds.maxX - bounds.minX + MONTH_GAP;
}

/** Months from `a` to `b` ('YYYY-MM' keys), negative when `b` comes first. */
export function monthsBetween(a: string, b: string): number {
	const [ya, ma] = a.split('-').map(Number) as [number, number];
	const [yb, mb] = b.split('-').map(Number) as [number, number];
	return (yb - ya) * 12 + (mb - ma);
}

/** Offsets (months from the base month) the band spans. */
export interface TimeBounds {
	/** Earliest data month, ≤ 0. */
	min: number;
	/** Today plus FUTURE_MONTHS, ≥ 0. */
	max: number;
}

export function timeBounds(base: string, earliest: string, today: string): TimeBounds {
	return { min: Math.min(0, monthsBetween(base, earliest)), max: Math.max(0, monthsBetween(base, today.slice(0, 7)) + FUTURE_MONTHS) };
}

export function clampOffset(offset: number, time: TimeBounds): number {
	return Math.min(time.max, Math.max(time.min, offset));
}

/** World x under the centre of the screen. */
export function centreX(view: View, viewport: Size): number {
	return (viewport.w / 2 - view.x) / view.scale;
}

/** Strip the centre of the screen is over, counted from the base strip: −1 one strip to the left, +1 to the right. */
export function monthAtX(view: View, viewport: Size, bounds: Bounds = worldBounds()): number {
	return Math.round((centreX(view, viewport) - (bounds.minX + bounds.maxX) / 2) / planeWidth(bounds));
}

/** The view slid by `delta` strips: the spot under the centre is now the same spot of the month `delta` away. */
export function offsetForMonth(view: View, delta: number, bounds: Bounds = worldBounds()): View {
	return { ...view, x: view.x - delta * planeWidth(bounds) * view.scale };
}

/**
 * Once the centre has crossed half a strip, the view is shifted back by a whole strip and the month
 * moves by one: what is on screen stays where it is (the neighbour's ghost becomes the real islands).
 * The band stops at its bounds.
 */
export function wrapView(view: View, viewport: Size, offset: number, time: TimeBounds, bounds: Bounds = worldBounds()): { view: View; offset: number } {
	const w = planeWidth(bounds);
	let v = view;
	let o = offset;
	while (monthAtX(v, viewport, bounds) > 0 && o < time.max) {
		v = { ...v, x: v.x + w * v.scale };
		o += 1;
	}
	while (monthAtX(v, viewport, bounds) < 0 && o > time.min) {
		v = { ...v, x: v.x - w * v.scale };
		o -= 1;
	}
	return { view: v, offset: o };
}

const longMonth = new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' });

const utcMonth = (month: string): number => {
	const [y, m] = month.split('-').map(Number) as [number, number];
	return Date.UTC(y, m - 1, 1);
};

/** Short French label of a month key (« oct. »), with its year when it is not `refYear`. */
export function shortMonthLabel(month: string, refYear?: string): string {
	const label = shortMonth.format(utcMonth(month));
	return refYear !== undefined && month.slice(0, 4) !== refYear ? `${label} ${month.slice(0, 4)}` : label;
}

/** Long French label of a month key (« octobre »). */
export function monthLabel(month: string): string {
	return longMonth.format(utcMonth(month));
}

export interface MonthStrip {
	prev: string | null;
	current: string;
	next: string | null;
}

/** The time strip of the top bar: the month under the centre and its neighbours, within the band. */
export function monthStrip(base: string, offset: number, time: TimeBounds): MonthStrip {
	const current = shiftMonth(base, offset);
	const year = current.slice(0, 4);
	return {
		prev: offset > time.min ? shortMonthLabel(shiftMonth(base, offset - 1), year) : null,
		current: monthLabel(current),
		next: offset < time.max ? shortMonthLabel(shiftMonth(base, offset + 1), year) : null
	};
}

/* ---- Phone ribbon (#234): below RIBBON_BREAKPOINT the islands line up on one column ---- */

/** Viewport width (px) under which the plane is a ribbon. */
export const RIBBON_BREAKPOINT = 768;
/** Screen gutter on each side of the ribbon at scale 1. */
export const RIBBON_GUTTER = 16;
/** World gap between two islands of the ribbon. */
export const RIBBON_GAP = 16;
/** An island of the ribbon is never shorter than this (world px). */
export const RIBBON_MIN_H = 180;
/** Screen room above the ribbon: the phone bar (brand, month strip, menu). */
export const RIBBON_INSETS: Insets = { top: 64, right: RIBBON_GUTTER, bottom: 16, left: RIBBON_GUTTER };
/** The minimap of the ribbon: a thin strip down the right edge, under the bar. */
export const MINIMAP_STRIP = { w: 8, top: 64, margin: 6 } as const;
/** The daily pages first, then what explains and what is owned; every other island follows in ISLANDS order. */
export const RIBBON_ORDER: readonly IslandId[] = ['month', 'schedule', 'budget', 'transactions', 'triage', 'analysis', 'wealth'];

export function isRibbon(viewport: Size): boolean {
	return viewport.w < RIBBON_BREAKPOINT;
}

/**
 * The islands repositioned on one column, in RIBBON_ORDER then ISLANDS order: each one as wide as
 * the screen minus the gutters (world px = screen px at scale 1), one under the other from the
 * origin. An island keeps its height on the plane (narrower, its content needs at least as much),
 * never under RIBBON_MIN_H.
 */
export function ribbonLayout(islands: readonly Island[], width: number): Island[] {
	const w = Math.max(120, width - RIBBON_GUTTER * 2);
	const rank = (i: Island) => {
		const k = RIBBON_ORDER.indexOf(i.id);
		return k >= 0 ? k : RIBBON_ORDER.length + ISLANDS.findIndex((j) => j.id === i.id);
	};
	let y = 0;
	return [...islands]
		.sort((a, b) => rank(a) - rank(b))
		.map((i) => {
			const h = Math.max(RIBBON_MIN_H, i.h);
			const placed = { ...i, x: 0, y, w, h };
			y += h + RIBBON_GAP;
			return placed;
		});
}

/** The islands as laid out for this viewport: the plane by meaning, or the ribbon on a phone. */
export function layoutFor(viewport: Size, islands: readonly Island[]): Island[] {
	return isRibbon(viewport) ? ribbonLayout(islands, viewport.w) : [...islands];
}

/** The ribbon's starting view: the first island at scale 1, filling the width under the bar. */
export function ribbonView(): View {
	return { x: RIBBON_GUTTER, y: RIBBON_INSETS.top, scale: 1 };
}

/**
 * On the ribbon a zoom keeps the column centred across the screen (the zoom focus only sets the
 * height), and its top never comes down below the bar: zoomed out, the overview starts at the top.
 */
export function centreColumn(view: View, viewport: Size, islands: readonly Island[]): View {
	const b = worldBounds(islands);
	return { ...view, x: (viewport.w - (b.maxX - b.minX) * view.scale) / 2 - b.minX * view.scale, y: Math.min(view.y, RIBBON_INSETS.top - b.minY * view.scale) };
}

/** Default view of either layout (no stored view, « Recentrer »). */
export function homeView(viewport: Size, islands: readonly Island[]): View {
	return isRibbon(viewport) ? ribbonView() : defaultView(viewport, islands);
}

/** Screen rectangle of the minimap strip (the ribbon's minimap). */
export function minimapStripRect(viewport: Size): Rect {
	return { x: viewport.w - MINIMAP_STRIP.margin - MINIMAP_STRIP.w, y: MINIMAP_STRIP.top, w: MINIMAP_STRIP.w, h: Math.max(80, viewport.h - MINIMAP_STRIP.top - MINIMAP_STRIP.margin) };
}

const stripScale = (frame: Size, b: Bounds) => frame.h / (b.maxY - b.minY + PAN_MARGIN * 2);

/**
 * Projection of the ribbon into its strip: the vertical axis only, every island a bar across the
 * strip, the viewport a thumb clipped to the frame, as a scrollbar would show them.
 */
export function minimapStrip(view: View, viewport: Size, frame: Size, islands: readonly Island[]): Minimap {
	const b = worldBounds(islands);
	const scale = stripScale(frame, b);
	const oy = -(b.minY - PAN_MARGIN) * scale;
	const top = toWorld(view, 0, 0).y;
	const bottom = toWorld(view, 0, viewport.h).y;
	const vy = Math.max(0, oy + top * scale);
	return {
		scale,
		islands: islands.map((i) => ({ id: i.id, x: 0, y: oy + i.y * scale, w: frame.w, h: i.h * scale })),
		viewport: { x: 0, y: vy, w: frame.w, h: Math.max(0, Math.min(frame.h, oy + bottom * scale) - vy) }
	};
}

/** Strip click → view centred on that world height, the ribbon column kept where it is. */
export function viewFromStrip(view: View, viewport: Size, frame: Size, my: number, islands: readonly Island[]): View {
	const b = worldBounds(islands);
	const scale = stripScale(frame, b);
	const wy = (my + (b.minY - PAN_MARGIN) * scale) / scale;
	return { x: view.x, y: viewport.h / 2 - wy * view.scale, scale: view.scale };
}
