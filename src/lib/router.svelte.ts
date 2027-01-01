import { onDestroy, tick } from 'svelte';
import { beginPageChange, reducedMotion, settleEntrances } from './motion.svelte';
import { toCss, toScreen } from './zoom';

/** Home-made router: History API + View Transitions (graceful fallback). */

export type RoutePath = '/' | '/budget' | '/analyse' | '/trier' | '/transactions' | '/patrimoine' | '/crypto' | '/rapport' | '/ia' | '/portage' | '/avantages' | '/cra' | '/envies' | '/sante' | '/voiture' | '/energie' | '/maison' | '/historique' | '/simulateur' | '/echeancier' | '/impot' | '/bilan';

const KNOWN: RoutePath[] = ['/', '/budget', '/analyse', '/trier', '/transactions', '/patrimoine', '/crypto', '/rapport', '/ia', '/portage', '/avantages', '/cra', '/envies', '/sante', '/voiture', '/energie', '/maison', '/historique', '/simulateur', '/echeancier', '/impot', '/bilan'];

/**
 * Normalises a pathname for static hosting:
 * '/transactions.html' → '/transactions', '/index.html' → '/', trailing '/' removed.
 */
export function normalizePath(pathname: string): RoutePath {
	let p = pathname.replace(/\/+$/, '') || '/';
	if (p.endsWith('.html')) p = p.slice(0, -'.html'.length) || '/';
	if (p === '/index') p = '/';
	return KNOWN.includes(p as RoutePath) ? (p as RoutePath) : '/';
}

/**
 * Current route (reactive). `visit` changes when Back or Forward lands on another history entry of
 * the same page: the app shell re-creates the page so that entry's snapshot is restored.
 */
export const route = $state<{ path: RoutePath; visit: number }>({
	path: normalizePath(typeof location === 'undefined' ? '/' : location.pathname),
	visit: 0
});

/** Loads the code of a page before it is shown (lazy pages), set by the app shell. */
let preload: ((to: RoutePath) => Promise<unknown> | undefined) | null = null;

export function setRoutePreloader(fn: (to: RoutePath) => Promise<unknown> | undefined): void {
	preload = fn;
}

/** Longest wait for the code of a page: past it the page opens anyway and fills in when the code arrives. */
const PRELOAD_WAIT_MS = 400;

/** Latest navigation: an older one still waiting for its page code, or skipped by a newer transition, gives way. */
let navToken = 0;

/** Fade-in of the page on screen, cancelled when another page change comes before its end. */
let pageFade: Animation[] = [];

/**
 * The new page comes into focus where it stands (ms): the old one is gone at once, the new one goes
 * from a light blur to sharp while it fades in, with no slide and no scale, so nothing overlaps or moves.
 */
const PAGE_FADE_MS = 260;
const PAGE_FOCUS: Keyframe[] = [
	{ opacity: 0, filter: 'blur(6px)' },
	{ opacity: 1, filter: 'blur(0px)' }
];
const PAGE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** What is the same on every page and stays still: the test banner, the disk banner, the balance strip. */
const STILL_PARTS = ".test-banner, .disk-banner, [role='status'][aria-label='Solde et budget']";

/**
 * History entry on screen, the scroll position each visited entry was left at and the view state of
 * its page (see pageSnapshot), kept for the tab (sessionStorage) so Back, Forward and a reload all
 * return to the page as it was left.
 */
const SCROLLS_KEY = 'budget:scroll-positions';
const SNAPSHOTS_KEY = 'budget:page-snapshots';
const ENTRIES_KEPT = 50;
let entryKey = '';
let scrolls = new Map<string, number>();
let snapshots = new Map<string, Record<string, unknown>>();
const capturers = new Map<string, () => unknown>();

function newEntryKey(): string {
	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function readEntries<T>(storageKey: string, valid: (value: unknown) => value is T): Map<string, T> {
	try {
		const saved: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? '[]');
		return new Map(Array.isArray(saved) ? saved.filter((e): e is [string, T] => Array.isArray(e) && typeof e[0] === 'string' && valid(e[1])) : []);
	} catch {
		return new Map();
	}
}

/** Saves the newest entries (storage full or disabled: they stay in memory). */
function writeEntries(storageKey: string, entries: Map<string, unknown>): void {
	try {
		sessionStorage.setItem(storageKey, JSON.stringify([...entries].slice(-ENTRIES_KEPT)));
	} catch {
		return;
	}
}

/** Entry on screen, read from the history once: the first page is created before initRouter runs. */
function ensureEntry(): void {
	if (entryKey) return;
	scrolls = readEntries(SCROLLS_KEY, (v): v is number => typeof v === 'number');
	snapshots = readEntries(SNAPSHOTS_KEY, (v): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v));
	entryKey = typeof history.state?.key === 'string' ? history.state.key : newEntryKey();
}

/** Notes how the entry on screen was left, scroll and page view state (moved last, so the oldest entries are dropped first). */
function leaveEntry(): void {
	scrolls.delete(entryKey);
	scrolls.set(entryKey, toCss(window.scrollY));
	writeEntries(SCROLLS_KEY, scrolls);
	const parts: Record<string, unknown> = {};
	for (const [id, capture] of capturers) {
		try {
			parts[id] = $state.snapshot(capture());
		} catch (e) {
			console.error(`pageSnapshot ${id}`, e);
		}
	}
	snapshots.delete(entryKey);
	if (Object.keys(parts).length > 0) snapshots.set(entryKey, parts);
	writeEntries(SNAPSHOTS_KEY, snapshots);
}

/**
 * Keeps part of a page's view state (filters, view, sort, open row…) with the history entry, like a
 * SvelteKit snapshot: `capture` runs when the entry is left (page change, reload), `restore` runs
 * during this call when the entry is revisited (Back, Forward, reload), so the page renders as it
 * was left from its first frame. A new visit (link, sidebar) starts fresh. `id` is unique in the app;
 * `capture` returns a plain JSON object (anything else is never handed back). Call during component
 * initialisation, after the states that `restore` sets.
 */
export function pageSnapshot<T extends object>(id: string, capture: () => T, restore: (saved: T) => void): void {
	ensureEntry();
	const parts = snapshots.get(entryKey);
	const part = parts?.[id];
	if (parts && typeof part === 'object' && part !== null && !Array.isArray(part)) {
		const saved = part as T;
		delete parts[id];
		restore(saved);
	}
	capturers.set(id, capture);
	onDestroy(() => {
		if (capturers.get(id) === capture) capturers.delete(id);
	});
}

/** Page left last and its history entry, for returnToPrevious (forgotten on reload). */
let previousPage: { path: RoutePath; key: string } | null = null;

function rememberPage(): void {
	previousPage = { path: route.path, key: entryKey };
}

function pushEntry(to: RoutePath): void {
	leaveEntry();
	entryKey = newEntryKey();
	history.pushState({ key: entryKey }, '', to);
}

let stopRestore: (() => void) | null = null;

/**
 * Scrolls to `cssY`, again each time the page grows (content that arrives late) until it gets there,
 * the user scrolls, types or clicks, or `ms` pass. Positions are kept in zoomed CSS pixels, so a zoom
 * changed meanwhile lands on the same content.
 */
function restoreScroll(cssY: number, ms: number): void {
	stopRestore?.();
	const y = Math.round(toScreen(cssY));
	window.scrollTo(0, y);
	if (Math.abs(window.scrollY - y) < 2) return;
	const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
	const stop = () => {
		ro.disconnect();
		window.clearTimeout(timer);
		for (const type of inputs) window.removeEventListener(type, stop, true);
		stopRestore = null;
	};
	const ro = new ResizeObserver(() => {
		window.scrollTo(0, y);
		if (Math.abs(window.scrollY - y) < 2) stop();
	});
	const timer = window.setTimeout(stop, ms);
	for (const type of inputs) window.addEventListener(type, stop, { capture: true, passive: true });
	ro.observe(document.body);
	stopRestore = stop;
}

/**
 * Shows another page: its code is loaded first (PRELOAD_WAIT_MS at most, so the change shows a full
 * page), then the page swaps at once and the new one comes into focus where it stands, on the live page (no
 * snapshot: under the app's CSS zoom a view-transition snapshot is a picture of the page, and two
 * pages cross-fading read as text growing or shrinking — #478). The new page opens at `scrollTop()`,
 * its entrances settled, so the fade is its only movement; none under reduced motion.
 */
function transition(to: RoutePath, update: () => void, scrollTop: () => number): void {
	const token = ++navToken;
	const run = async () => {
		if (token !== navToken) return;
		for (const a of pageFade) a.cancel();
		pageFade = [];
		beginPageChange();
		update();
		await tick();
		if (token !== navToken) return;
		restoreScroll(scrollTop(), 1500);
		const main = document.querySelector<HTMLElement>('.app-main');
		settleEntrances(main);
		if (!main || reducedMotion.current || typeof main.animate !== 'function') return;
		const parts = [...(main.firstElementChild?.children ?? [])].filter((el): el is HTMLElement => el instanceof HTMLElement && !el.matches(STILL_PARTS));
		pageFade = parts.map((el) => el.animate(PAGE_FOCUS, { duration: PAGE_FADE_MS, easing: PAGE_EASE }));
	};
	const ready = preload?.(to);
	if (!ready) return void run();
	const waited = new Promise((resolve) => window.setTimeout(resolve, PRELOAD_WAIT_MS));
	void Promise.race([ready.catch(() => undefined), waited]).then(() => run());
}

/**
 * SPA navigation: pushState + directional view transition when supported (graceful fallback); the
 * new page opens at the top. A click on the page on screen while Back/Forward still waits for its
 * page gives that page its own address back.
 */
export function navigate(to: RoutePath): void {
	if (to === route.path) {
		navToken++;
		if (normalizePath(location.pathname) !== to) pushEntry(to);
		return;
	}
	transition(
		to,
		() => {
			rememberPage();
			pushEntry(to);
			route.path = to;
		},
		() => 0
	);
}

/**
 * Reopens the page left last as it was left (scroll, filters), through a new history entry that
 * shares its key: called again, it returns to the page just left, so two pages can be alternated.
 */
export function returnToPrevious(allowed: (path: RoutePath) => boolean): void {
	const back = previousPage;
	if (!back || back.path === route.path || !allowed(back.path)) return;
	transition(
		back.path,
		() => {
			rememberPage();
			leaveEntry();
			entryKey = back.key;
			history.pushState({ key: back.key }, '', back.path);
			route.path = back.path;
		},
		() => scrolls.get(back.key) ?? 0
	);
}

/**
 * Installs the global listeners: popstate, interception of internal links (every internal
 * <a href="/..."> without a modifier goes through the router) and their preloading on hover or
 * focus. An unknown URL ('/foo') shows the Dashboard AND fixes the URL, otherwise clicking
 * 'Dashboard' never replaced it. Scroll positions and page snapshots are kept by the router (manual
 * restoration): Back, Forward and a reload return to each entry as it was left.
 */
export function initRouter(): () => void {
	history.scrollRestoration = 'manual';
	ensureEntry();
	if (route.path === '/' && !/^\/(index(\.html)?)?$/.test(location.pathname.replace(/\/+$/, '') || '/')) {
		history.replaceState({ key: entryKey }, '', '/');
	} else if (history.state?.key !== entryKey) {
		history.replaceState({ ...history.state, key: entryKey }, '');
	}
	const reloaded = scrolls.get(entryKey);
	if (reloaded) restoreScroll(reloaded, 5000);

	const onPopState = (e: PopStateEvent) => {
		const to = normalizePath(location.pathname);
		const key = typeof e.state?.key === 'string' ? e.state.key : newEntryKey();
		if (e.state?.key !== key) history.replaceState({ ...e.state, key }, '');
		const enter = () => {
			leaveEntry();
			entryKey = key;
		};
		const target = () => scrolls.get(key) ?? 0;
		if (to !== route.path) {
			transition(
				to,
				() => {
					rememberPage();
					enter();
					route.path = to;
				},
				target
			);
			return;
		}
		navToken++;
		const otherEntry = key !== entryKey;
		enter();
		if (otherEntry) route.visit++;
		void tick().then(() => restoreScroll(target(), 1500));
	};

	const onPageHide = () => leaveEntry();

	const onIntent = (e: Event) => {
		const anchor = (e.target as Element | null)?.closest?.('a[href]');
		if (anchor instanceof HTMLAnchorElement && anchor.origin === location.origin) void preload?.(normalizePath(anchor.pathname));
	};

	const onClick = (e: MouseEvent) => {
		if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
		const anchor = (e.target as Element | null)?.closest?.('a[href]');
		if (!(anchor instanceof HTMLAnchorElement)) return;
		if (anchor.target || anchor.hasAttribute('download')) return;
		const url = new URL(anchor.href);
		if (url.origin !== location.origin) return;
		e.preventDefault();
		navigate(normalizePath(url.pathname));
	};

	window.addEventListener('popstate', onPopState);
	window.addEventListener('pagehide', onPageHide);
	document.addEventListener('click', onClick);
	document.addEventListener('pointerover', onIntent, { passive: true });
	document.addEventListener('focusin', onIntent);
	return () => {
		stopRestore?.();
		window.removeEventListener('popstate', onPopState);
		window.removeEventListener('pagehide', onPageHide);
		document.removeEventListener('click', onClick);
		document.removeEventListener('pointerover', onIntent);
		document.removeEventListener('focusin', onIntent);
	};
}
