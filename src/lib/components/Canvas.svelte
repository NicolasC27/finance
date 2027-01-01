<script lang="ts">
	import { monthStep } from '$lib/monthKeys.svelte';
	import { toCss } from '$lib/zoom';
	import { untrack, type Component } from 'svelte';
	import { navigate, route, type RoutePath } from '$lib/router.svelte';
	import { uiState, togglePrivacy } from '$lib/ui.svelte';
	import { layoutState } from '$lib/layout.svelte';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { moduleOfRoute } from '$lib/modules';
	import { budgetState } from '$lib/budget.svelte';
	import { getDataMonths } from '$lib/islands.svelte';
	import { NAV_LINKS } from '$lib/sidebarNav';
	import { MINIMAP, MINIMAP_STRIP, MONTH_GAP, VIEW_KEY, ZOOM_MAX, ZOOM_MIN, centerOn, centreColumn, clampOffset, clampPan, enabledIslands, homeView, isDetailed, isRibbon, islandAt, islandGroups, islandOfRoute, layoutFor, minimap, minimapStrip, minimapStripRect, monthStrip, monthsBetween, offsetForMonth, pageIsland, pageView, parseView, planeWidth, returnView, serializeView, summaryBoost, timeBounds, viewFromMinimap, viewFromStrip, wheelFactor, worldBounds, wrapView, zoomAt, type Island, type IslandId, type IslandProps, type Point, type View } from '$lib/mapCanvas';
	import { shiftMonth, todayIso } from '$lib/rangeCalendar';
	import { formatMonth } from '$lib/format';
	import ModuleDisabled from './ModuleDisabled.svelte';
	import MonthIsland from './islands/MonthIsland.svelte';
	import BudgetIsland from './islands/BudgetIsland.svelte';
	import ScheduleIsland from './islands/ScheduleIsland.svelte';
	import TransactionsIsland from './islands/TransactionsIsland.svelte';
	import TriageIsland from './islands/TriageIsland.svelte';
	import AnalysisIsland from './islands/AnalysisIsland.svelte';
	import ReportIsland from './islands/ReportIsland.svelte';
	import SimulatorIsland from './islands/SimulatorIsland.svelte';
	import AiIsland from './islands/AiIsland.svelte';
	import WealthIsland from './islands/WealthIsland.svelte';
	import CryptoIsland from './islands/CryptoIsland.svelte';
	import CarIsland from './islands/CarIsland.svelte';
	import EnergyIsland from './islands/EnergyIsland.svelte';
	import HouseIsland from './islands/HouseIsland.svelte';
	import PortageIsland from './islands/PortageIsland.svelte';
	import TaxIsland from './islands/TaxIsland.svelte';
	import FlowsOverlay from './FlowsOverlay.svelte';
	import VersionLabel from './VersionLabel.svelte';
	import { flowsShown, toggleFlows } from '$lib/mapFlows.svelte';

	/**
	 * « Carte » (#230, #231): the app as one zoomable plane, one island per page. The plane moves
	 * with one transform, the dotted grid follows it. Wheel zooms around the cursor, dragging pans,
	 * two fingers pinch. Zooming into an island past PAGE_SCALE (or a double-click, or Enter) turns
	 * it into its page, shown in place with a thin bar; Escape, « ← Carte » or a pinch out brings the
	 * plane back where it was. A page opened by its address shows the same way, and comes back to
	 * the plane centred on its island. The view is kept per device in localStorage once the user
	 * has moved it; until then it is the default fit, which follows the window size.
	 *
	 * Time axis (#235): the plane is one strip of a band of months. The islands are drawn once, for
	 * the month under the centre of the screen; dragging past half a strip (or ← / →, or the time
	 * strip in the bar) slides to the neighbour month, whose ghost outlines show while the plane
	 * moves. Months ahead of the data show what is planned, marked « prévu ».
	 *
	 * Phone (#234): under RIBBON_BREAKPOINT the islands line up on one column as wide as the screen;
	 * pinching out shows them all in summary and a tap on one glides to it; the minimap is a strip
	 * down the right edge; the page chips and the tools wait in a « ⋯ » menu; a page zoomed into
	 * comes back to the ribbon with a swipe down from its bar or the tab bar's « Accueil ».
	 */

	let { pageOf }: { pageOf: (path: RoutePath) => Component | null } = $props();

	const COMPONENTS: Record<IslandId, Component<IslandProps>> = {
		month: MonthIsland,
		budget: BudgetIsland,
		schedule: ScheduleIsland,
		transactions: TransactionsIsland,
		triage: TriageIsland,
		analysis: AnalysisIsland,
		report: ReportIsland,
		simulator: SimulatorIsland,
		ai: AiIsland,
		wealth: WealthIsland,
		crypto: CryptoIsland,
		car: CarIsland,
		energy: EnergyIsland,
		house: HouseIsland,
		portage: PortageIsland,
		tax: TaxIsland
	};

	let viewport = $state({ w: 1440, h: 900 });
	let view = $state<View>({ x: 0, y: 0, scale: 1 });
	let dragging = $state(false);
	/** The view is the default fit (never touched, or « Recentrer »): it follows the window size and is not stored. */
	let autoFit = $state(true);
	let restored = false;
	let canvas = $state<HTMLDivElement | null>(null);
	/** Island shown as its page after a zoom (the address stays the plane's); null on the plane. */
	let zoomPage = $state<Island | null>(null);
	/** The plane as it was before the zoom into a page, to come back to. */
	let planeBefore: { view: View; autoFit: boolean } | null = null;
	/** The plane glides to PAGE_SCALE on a double-click before the page takes over. */
	let gliding = $state(false);
	/** Months slid from the base month along the time axis (negative = the past). */
	let offset = $state(0);
	/** A keyboard or strip slide is under way: the neighbour's ghost stays visible while the plane moves. */
	let sliding = $state(false);
	/** Month of a stored view, resolved against the band once the data months are known. */
	let pendingMonth: string | null = null;
	const todayKey = todayIso().slice(0, 7);

	const ribbon = $derived(isRibbon(viewport));
	const islands = $derived(layoutFor(viewport, enabledIslands(isRouteEnabled)));
	const bounds = $derived(worldBounds(islands));
	const groups = $derived(islandGroups(islands));
	const detailed = $derived(isDetailed(view.scale));
	const boost = $derived(summaryBoost(view.scale));
	const zoomPct = $derived(Math.round(view.scale * 100));
	const frame = $derived(ribbon ? { w: MINIMAP_STRIP.w, h: minimapStripRect(viewport).h } : { w: MINIMAP.w, h: MINIMAP.h });
	const mini = $derived(ribbon ? minimapStrip(view, viewport, frame, islands) : minimap(view, viewport, frame, islands));
	/** The « ⋯ » menu of the phone bar (pages, recentre, tools). */
	let menuOpen = $state(false);

	/** Page on screen: the address when it is not the plane's, else the island zoomed into. */
	const pagePath = $derived<RoutePath | null>(route.path !== '/' ? route.path : (zoomPage?.href ?? null));
	const pageTitle = $derived(pagePath ? (NAV_LINKS.find((l) => l.href === pagePath)?.label ?? (pagePath === '/historique' ? 'Historique des données' : 'Page')) : '');
	const Page = $derived(pagePath ? pageOf(pagePath) : null);

	const dataMonths = $derived(getDataMonths());
	/** Month of the base strip, as on the home page: the Budget page's choice, else the latest month of the data (today's without data). */
	const base = $derived((dataMonths.includes(budgetState.selectedMonth) ? budgetState.selectedMonth : dataMonths[dataMonths.length - 1]) || todayKey);
	const time = $derived(timeBounds(base, dataMonths[0] ?? base, todayKey));
	/** Month under the centre of the screen. */
	const month = $derived(shiftMonth(base, offset));
	/** Ahead of the data: the islands show the planned envelopes and the projected deadlines. */
	const projected = $derived(month > (dataMonths[dataMonths.length - 1] ?? base));
	const slide = $derived({ prev: offset > time.min, next: offset < time.max });
	const strip = $derived(monthStrip(base, offset, time));
	const stripWidth = $derived(planeWidth(bounds));
	const ghosts = $derived([-1, 1].filter((d) => (d < 0 ? slide.prev : slide.next)).map((delta) => ({ delta, label: formatMonth(shiftMonth(base, offset + delta)) })));

	/** The canvas element is the viewport (the whole window, minus the mobile tab bar); refit or re-clamp on every size change, refit when the layout switches between the plane and the ribbon. */
	function measure() {
		if (!canvas) return;
		const w = canvas.clientWidth;
		const h = canvas.clientHeight;
		if (w === viewport.w && h === viewport.h) return;
		const relaid = isRibbon({ w, h }) !== isRibbon(viewport);
		viewport = { w, h };
		if (relaid) autoFit = true;
		view = autoFit ? homeView(viewport, islands) : clampPan(view, viewport, bounds, slide);
	}

	/** Moves the view; past half a strip sideways the month changes; past PAGE_SCALE the island under the focus (cursor, pinch midpoint, else the centre) becomes its page. */
	function setView(next: View, focus?: Point) {
		if (ribbon && next.scale !== view.scale) next = centreColumn(next, viewport, islands);
		const wrapped = wrapView(clampPan(next, viewport, bounds, slide), viewport, offset, time, bounds);
		if (wrapped.offset !== offset) offset = wrapped.offset;
		const clamped = wrapped.view;
		const target = pageIsland(clamped, viewport, islands, focus);
		if (target) {
			enterPage(target);
			return;
		}
		view = clamped;
		autoFit = false;
	}

	/** A page opened from a slid month shows that month: it becomes the Budget page's choice (and the base strip) when the data has it. */
	function syncMonth() {
		if (offset === 0 || !dataMonths.includes(month)) return;
		budgetState.selectedMonth = month;
		offset = 0;
	}

	function enterPage(island: Island) {
		planeBefore = { view: { ...view }, autoFit };
		syncMonth();
		zoomPage = island;
	}

	function exitPage() {
		const island = zoomPage;
		const before = planeBefore;
		zoomPage = null;
		planeBefore = null;
		if (before?.autoFit) {
			recenter();
			return;
		}
		const back = returnView(island, viewport, before?.view ?? null);
		if (back) {
			view = clampPan(back, viewport, bounds);
			autoFit = false;
		}
	}

	/** « ← Carte »: the plane, where it was; a page opened by its address goes back through the router. */
	function leavePage() {
		if (zoomPage) exitPage();
		else navigate('/');
	}

	/** A chip while a page is shown: that island's page in place (the plane's address when the page came by its own). */
	function showPage(island: Island) {
		zoomPage = island;
		if (route.path !== '/') navigate('/');
	}

	/** « Recentrer », Home: the base month, every island in view. */
	function recenter() {
		offset = 0;
		view = homeView(viewport, islands);
		autoFit = true;
	}

	/** The plane glides to a view (a tap on an island of the ribbon's overview). */
	function glideTo(next: View) {
		gliding = true;
		view = clampPan(next, viewport, bounds, slide);
		autoFit = false;
		setTimeout(() => (gliding = false), 260);
	}

	/** ← / → or the time strip: the plane slides one strip over while the neighbour's ghost comes in; then that month's islands take its place, where the ghost was. */
	function slideMonth(delta: -1 | 1) {
		if (gliding || zoomPage) return;
		const target = clampOffset(offset + delta, time);
		if (target === offset) return;
		gliding = true;
		sliding = true;
		view = offsetForMonth(view, delta, bounds);
		autoFit = false;
		setTimeout(() => {
			gliding = false;
			sliding = false;
			offset = target;
			view = offsetForMonth(view, -delta, bounds);
		}, 260);
	}

	function zoomBy(factor: number) {
		setView(zoomAt(view, factor, viewport.w / 2, viewport.h / 2));
	}

	/** Wheel zooms around the cursor; a mostly sideways wheel (two fingers across a trackpad) pans along the time axis instead. */
	function onWheel(e: WheelEvent) {
		e.preventDefault();
		const unit = e.deltaMode === 1 ? 16 : 1;
		if (!e.ctrlKey && Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
			setView({ ...view, x: view.x - e.deltaX * unit, y: view.y - e.deltaY * unit });
			return;
		}
		setView(zoomAt(view, wheelFactor(e.deltaY * unit, e.ctrlKey), toCss(e.clientX), toCss(e.clientY)), { x: toCss(e.clientX), y: toCss(e.clientY) });
	}

	/** A pinch out (Ctrl + wheel) on a page zooms back out to the plane. */
	function onPageWheel(e: WheelEvent) {
		if (!e.ctrlKey || e.deltaY <= 0) return;
		e.preventDefault();
		leavePage();
	}

	/** Active pointers (one = pan, two = pinch) with their last screen position. */
	const pointers = new Map<number, { x: number; y: number }>();
	let moved = 0;

	function isControl(target: EventTarget | null): boolean {
		return target instanceof Element && !!target.closest('button, a, input, [data-no-pan]');
	}

	function onPointerDown(e: PointerEvent) {
		if (isControl(e.target) || (e.pointerType === 'mouse' && e.button !== 0)) return;
		pointers.set(e.pointerId, { x: toCss(e.clientX), y: toCss(e.clientY) });
		moved = 0;
	}

	/** The pointer is captured once a drag is under way, not on the press: a double-click must still reach its island. */
	function onPointerMove(e: PointerEvent) {
		const prev = pointers.get(e.pointerId);
		if (!prev) return;
		const cur = { x: toCss(e.clientX), y: toCss(e.clientY) };
		if (!dragging && Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y) + moved > 3) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		if (pointers.size === 2) {
			const [a, b] = [...pointers.entries()];
			const other = a![0] === e.pointerId ? b![1] : a![1];
			const before = Math.hypot(prev.x - other.x, prev.y - other.y);
			const after = Math.hypot(cur.x - other.x, cur.y - other.y);
			const mid = { x: (cur.x + other.x) / 2, y: (cur.y + other.y) / 2 };
			const zoomed = before > 0 ? zoomAt(view, after / before, mid.x, mid.y) : view;
			setView({ ...zoomed, x: zoomed.x + (cur.x - prev.x) / 2, y: zoomed.y + (cur.y - prev.y) / 2 }, mid);
		} else {
			setView({ ...view, x: view.x + cur.x - prev.x, y: view.y + cur.y - prev.y });
		}
		moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
		if (moved > 3) dragging = true;
		pointers.set(e.pointerId, cur);
	}

	/** On the ribbon's overview a tap (one finger, no drag) glides onto the island under it, at detail scale. */
	function onPointerUp(e: PointerEvent) {
		const tracked = pointers.delete(e.pointerId);
		if (pointers.size === 0) dragging = false;
		if (!tracked || !ribbon || detailed || gliding || moved > 3 || pointers.size > 0) return;
		const island = islandAt(view, islands, toCss(e.clientX), toCss(e.clientY));
		if (island) glideTo(centerOn(island, viewport, 1));
	}

	/** A swipe down from the page bar (phone) brings the ribbon back. */
	let barSwipe: { id: number; y: number } | null = null;

	function onBarDown(e: PointerEvent) {
		if (!ribbon || isControl(e.target)) return;
		barSwipe = { id: e.pointerId, y: e.clientY };
	}

	function onBarMove(e: PointerEvent) {
		if (!barSwipe || barSwipe.id !== e.pointerId || e.clientY - barSwipe.y < 56) return;
		barSwipe = null;
		leavePage();
	}

	function onBarUp() {
		barSwipe = null;
	}

	/** « Accueil » in the mobile tab bar while a page is zoomed into: the address is already the plane's, so the plane comes back here. */
	function onWindowClick(e: MouseEvent) {
		if (zoomPage && (e.target as Element | null)?.closest?.('.tabbar a[href="/"]')) exitPage();
	}

	function pickFromMenu(island: Island) {
		menuOpen = false;
		focusIsland(island);
	}

	/** Double-click or Enter: the plane glides onto the island, then the page takes over. */
	function open(island: Island) {
		if (gliding) return;
		planeBefore = { view: { ...view }, autoFit };
		syncMonth();
		gliding = true;
		view = clampPan(pageView(island, viewport), viewport, bounds);
		autoFit = false;
		setTimeout(() => {
			gliding = false;
			zoomPage = island;
		}, 240);
	}

	/** Entrée opens the island's page, unless a control inside it (a row, a knob) is what has the focus. */
	function onIslandKey(e: KeyboardEvent, island: Island) {
		if (e.key === 'Enter' && !isControl(e.target)) {
			e.preventDefault();
			open(island);
		}
	}

	function focusIsland(island: Island) {
		setView(centerOn(island, viewport, Math.max(view.scale, 1)));
	}

	function onMinimap(e: MouseEvent) {
		const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
		setView(ribbon ? viewFromStrip(view, viewport, frame, toCss(e.clientY - box.top), islands) : viewFromMinimap(view, viewport, frame, toCss(e.clientX - box.left), toCss(e.clientY - box.top), islands));
	}

	/** Escape on a zoomed page: back to the plane; on the plane ← / → slide a month and Home recenters — unless a dialog, a panel, a field or a full-screen block has the key. */
	function onKeydown(e: KeyboardEvent) {
		if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
		const step = monthStep(e);
		if (e.key !== 'Escape' && !step && e.key !== 'Home') return;
		if (uiState.paletteOpen || uiState.settingsOpen || uiState.changelogOpen || uiState.importPanelOpen || uiState.shortcutsOpen || uiState.krakenModalOpen || uiState.dialogDepth > 0) return;
		const target = e.target as HTMLElement | null;
		if (target?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('.block-fullscreen')) return;
		if (e.key === 'Escape') {
			if (zoomPage) exitPage();
			return;
		}
		if (zoomPage || route.path !== '/') return;
		e.preventDefault();
		if (e.key === 'Home') recenter();
		else if (step) slideMonth(step);
	}

	/** The plane element comes and goes with the pages: measure it whenever it is there, restore the stored view once. */
	$effect(() => {
		const el = canvas;
		if (!el) return;
		untrack(() => {
			viewport = { w: 0, h: 0 };
			measure();
			if (!restored) {
				const stored = parseView(localStorage.getItem(VIEW_KEY));
				if (stored && stored.ribbon === isRibbon(viewport)) {
					view = clampPan(stored, viewport, bounds);
					autoFit = false;
					pendingMonth = stored.month;
				}
				restored = true;
			}
		});
		const observer = new ResizeObserver(measure);
		observer.observe(el);
		return () => observer.disconnect();
	});

	/** The address changes: a page by its address replaces a zoomed one; back on the plane's address, the plane centres on the page's island. */
	let lastRoute = route.path;
	$effect(() => {
		const path = route.path;
		untrack(() => {
			if (path === lastRoute) return;
			const from = lastRoute;
			lastRoute = path;
			if (path !== '/') {
				zoomPage = null;
				planeBefore = null;
				return;
			}
			if (zoomPage) return;
			const island = islandOfRoute(from, islands);
			if (!island) return;
			view = clampPan(centerOn(island, viewport, 1), viewport, bounds);
			autoFit = false;
		});
	});

	/** The stored month, and a base month moving under the view, are resolved against the band. */
	$effect(() => {
		const b = base;
		const t = time;
		untrack(() => {
			if (pendingMonth && dataMonths.length > 0) {
				offset = clampOffset(monthsBetween(b, pendingMonth), t);
				pendingMonth = null;
				return;
			}
			if (offset !== clampOffset(offset, t)) offset = clampOffset(offset, t);
		});
	});

	$effect(() => {
		if (!restored || zoomPage || gliding) return;
		const raw = autoFit ? null : serializeView(view, month, ribbon);
		try {
			if (raw) localStorage.setItem(VIEW_KEY, raw);
			else localStorage.removeItem(VIEW_KEY);
		} catch {
		}
	});

	$effect(() => {
		const island = zoomPage;
		if (route.path === '/') document.title = island ? `Budget — ${NAV_LINKS.find((l) => l.href === island.href)?.label ?? island.title}` : 'Budget — Accueil';
	});

	const gridSize = $derived(Math.max(12, 28 * view.scale));
</script>

<svelte:window onkeydown={onKeydown} onclick={onWindowClick} />

{#snippet navChips(current: RoutePath | null, onPick: (island: Island) => void)}
	<nav class="islands-nav" aria-label="Pages de la carte">
		{#each groups as group, gi (group.id)}
			{#if gi > 0}<span class="isl-sep" aria-hidden="true"></span>{/if}
			{#each group.islands as island (island.id)}
				<button type="button" class="isl-chip" class:active={island.href === current} onclick={() => onPick(island)} title="{island.title} · {group.label}">{island.short}</button>
			{/each}
		{/each}
	</nav>
{/snippet}

{#snippet tools()}
	<button type="button" class="btn btn-secondary btn-sm" onclick={togglePrivacy} aria-pressed={uiState.privacy} title="Masquer les montants (H)">{uiState.privacy ? 'Montants' : 'Masquer'}</button>
	<button type="button" class="btn btn-secondary btn-sm" onclick={() => (uiState.settingsOpen = !uiState.settingsOpen)} aria-expanded={uiState.settingsOpen} data-panel-toggle>Réglages</button>
	<VersionLabel class="btn btn-secondary btn-sm" />
{/snippet}

{#if pagePath}
	<div class="map-page" onwheel={onPageWheel}>
		<div class="map-page-bar" role="toolbar" aria-label="Page ouverte depuis la carte : glisser vers le bas pour revenir" tabindex="-1" data-no-pan onpointerdown={onBarDown} onpointermove={onBarMove} onpointerup={onBarUp} onpointercancel={onBarUp}>
			<button type="button" class="btn btn-secondary btn-sm" onclick={leavePage} title="Retour à la carte (Échap, ou pincer pour dézoomer)">← Carte</button>
			<span class="map-page-title">{pageTitle}</span>
			{@render navChips(pagePath, showPage)}
			<div class="map-tools">{@render tools()}</div>
		</div>
		<main class="app-main min-w-0 pb-24 lg:pb-0">
			<div class={layoutState.wide ? 'px-3 py-3 sm:px-4 lg:px-5 lg:py-4' : 'mx-auto max-w-[1280px] px-4 py-4 sm:px-6 lg:px-14 lg:py-7 xl:px-20'}>
				<svelte:boundary onerror={(e) => console.error(e)}>
					{#key route.visit}
						{#if !isRouteEnabled(pagePath)}
							<ModuleDisabled module={moduleOfRoute(pagePath)!} />
						{:else if Page}
							<Page />
						{/if}
					{/key}
					{#snippet failed(error, reset)}
						<div class="card p-4 text-sm" role="alert">
							<p class="font-medium" style="color: var(--amber);">Cette page n’a pas pu s’afficher.</p>
							<p class="meta-xs mt-1">{error instanceof Error ? error.message : String(error)}</p>
							<button type="button" class="btn btn-secondary btn-sm mt-3" onclick={reset}>Réessayer</button>
						</div>
					{/snippet}
				</svelte:boundary>
			</div>
		</main>
	</div>
{:else}
	<div
		class="map-canvas"
		bind:this={canvas}
		class:dragging
		style="--grid: {gridSize}px; --gx: {view.x}px; --gy: {view.y}px;"
		onwheel={onWheel}
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		role="application"
		aria-label="Carte du budget : molette pour zoomer, glisser pour déplacer, zoomer sur un bloc ou double-cliquer pour ouvrir sa page"
	>
		<div class="map-plane" class:gliding class:sliding class:ribbon style="--boost: {boost}; transform: translate({view.x}px, {view.y}px) scale({view.scale});">
			{#each ghosts as ghost (ghost.delta)}
				<div class="ghost-strip" style="transform: translateX({ghost.delta * stripWidth}px);" aria-hidden="true">
					<p class="ghost-month" style="left: {ghost.delta > 0 ? bounds.minX - MONTH_GAP / 2 : bounds.maxX + MONTH_GAP / 2}px; top: {(bounds.minY + bounds.maxY) / 2}px;">{ghost.label}</p>
					{#each islands as island (island.id)}
						<div class="ghost-island" style="left: {island.x}px; top: {island.y}px; width: {island.w}px; height: {island.h}px;"><span class="label-xs">{island.title}</span></div>
					{/each}
				</div>
			{/each}
			{#if flowsShown()}<FlowsOverlay {month} {islands} scale={view.scale} />{/if}
			{#each islands as island (island.id)}
				{@const Body = COMPONENTS[island.id]}
				<div
					class="island"
					class:summary={!detailed}
					style="left: {island.x}px; top: {island.y}px; width: {island.w}px; height: {island.h}px;"
					role="button"
					tabindex="0"
					aria-label="{island.title} — Entrée ou double-clic pour ouvrir"
					ondblclick={(e) => !isControl(e.target) && open(island)}
					onkeydown={(e) => onIslandKey(e, island)}
				>
					<header class="island-head">
						<h2 class="label-xs">{island.title}</h2>
						<button type="button" class="island-open" onclick={() => open(island)} title="Ouvrir la page">Ouvrir ↗</button>
					</header>
					<div class="island-body">
						<Body {month} {detailed} {projected} />
					</div>
				</div>
			{/each}
		</div>

		<div class="map-bar" data-no-pan>
			<a href="/" class="brand" onclick={(e) => { e.preventDefault(); recenter(); }}>Budget <span class="meta-xs">· Carte</span></a>
			<div class="month-strip" role="group" aria-label="Mois affiché : ← et → pour glisser d’un mois, Début pour revenir">
				<button type="button" class="strip-arrow" onclick={() => slideMonth(-1)} disabled={!slide.prev} aria-label="Mois précédent (←)">←</button>
				{#if strip.prev}<button type="button" class="strip-side" onclick={() => slideMonth(-1)}>{strip.prev}</button><span aria-hidden="true">·</span>{/if}
				<span class="strip-current" aria-current="date">{strip.current}{#if projected}<span class="chip chip-muted">prévu</span>{/if}</span>
				{#if strip.next}<span aria-hidden="true">·</span><button type="button" class="strip-side" onclick={() => slideMonth(1)}>{strip.next}</button>{/if}
				<button type="button" class="strip-arrow" onclick={() => slideMonth(1)} disabled={!slide.next} aria-label="Mois suivant (→)">→</button>
			</div>
			{@render navChips(null, focusIsland)}
			<div class="map-tools">
				<button type="button" class="isl-chip" class:active={flowsShown()} aria-pressed={flowsShown()} onclick={toggleFlows} title="Flux du mois sur la carte — revenus vers le mois, puis vers les enveloppes, l’épargne et les échéances">Flux</button>
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => zoomBy(1 / 1.25)} aria-label="Zoom arrière" disabled={view.scale <= ZOOM_MIN}>−</button>
				<span class="tabular zoom-pct" aria-live="polite">{zoomPct} %</span>
				<button type="button" class="btn btn-secondary btn-sm" onclick={() => zoomBy(1.25)} aria-label="Zoom avant" disabled={view.scale >= ZOOM_MAX}>+</button>
				<button type="button" class="btn btn-secondary btn-sm" onclick={recenter} title="Mois de départ, toute la carte (Début)">Recentrer</button>
				{@render tools()}
				<button type="button" class="btn btn-secondary btn-sm map-more" onclick={() => (menuOpen = !menuOpen)} aria-expanded={menuOpen} aria-label="Pages et outils">⋯</button>
			</div>
		</div>

		{#if menuOpen}
			<div class="map-menu" data-no-pan>
				{@render navChips(null, pickFromMenu)}
				<div class="map-menu-tools">
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => { menuOpen = false; recenter(); }}>Recentrer</button>
					{@render tools()}
				</div>
			</div>
		{/if}

		<button type="button" class="minimap" class:strip={ribbon} style="width: {frame.w}px; height: {frame.h}px;" aria-label="Vue d’ensemble de la carte : cliquer pour s’y déplacer" onclick={onMinimap} data-no-pan>
			<svg width={frame.w} height={frame.h} viewBox="0 0 {frame.w} {frame.h}" aria-hidden="true">
				<rect x="0" y="0" width={frame.w} height={frame.h} class="mini-bg" />
				{#each mini.islands as r (r.id)}
					<rect x={r.x} y={r.y} width={r.w} height={r.h} class="mini-island" />
				{/each}
				<rect x={mini.viewport.x} y={mini.viewport.y} width={mini.viewport.w} height={mini.viewport.h} class="mini-view" />
			</svg>
		</button>
	</div>
{/if}
