<script lang="ts">
	import { otherDecisions } from '$lib/inbox.svelte';
	import { cssViewport, toCss } from '$lib/zoom';
	import { route } from '$lib/router.svelte';
	import { untrack } from 'svelte';
	import { reducedMotion } from '$lib/motion.svelte';
	import { uiState, toggleSidebar, togglePrivacy, showToast, sidebarWidth } from '$lib/ui.svelte';
	import { calc, openCalculator, toggleCalculator } from '$lib/calculator.svelte';
	import { autoBackupState } from '$lib/autoBackup.svelte';
	import { getNetWorth, getNetWorthSparkline } from '$lib/wealth.svelte';
	import Sparkline from './Sparkline.svelte';
	import AnimatedAmount from './AnimatedAmount.svelte';
	import { getSortQueue } from '$lib/sortQueue.svelte';
	import { attentionNoteOf, attentionToneOf } from '$lib/attention.svelte';
	import { getOverdraftDate } from '$lib/balanceForecast.svelte';
	import { getPendingAnomalies } from '$lib/anomaly.svelte';
	import type { AttentionKind } from '$lib/attention';
	import { getOverdue } from '$lib/schedule.svelte';
	import { VERSION, hasUnseen, isNewRoute } from '$lib/changelog.svelte';
	import VersionLabel from './VersionLabel.svelte';
	import { getTaxAlerts } from '$lib/portage.svelte';
	import { moduleOfRoute } from '$lib/modules';
	import { isModuleActive, isRouteEnabled } from '$lib/modules.svelte';
	import { NAV_LINKS, nextCardMode, shownCardMode, visibleGroups, type CardMode, type NavHref, type NavLink, type PinnedView } from '$lib/sidebarNav';
	import {
		getDueSoon,
		getEnvelopesLeft,
		getMonthSpent,
		getOverEnvelopes,
		getUnreadReport,
		getToday,
		getViewTotal,
		viewPeriodLabel,
		markReportSeen,
		moveView,
		renameView,
		restoreView,
		setCardMode,
		sidebarState,
		unpinView,
		viewTxFilter
	} from '$lib/sidebar.svelte';
	import { getCurrentMonth } from '$lib/envelopes.svelte';
	import { getCategory } from '$lib/categories';
	import { cleanLabel, formatDateShort, formatMonth, sensitiveEUR, sensitiveEURCompact } from '$lib/format';
	import { getSchedule } from '$lib/schedule.svelte';
	import { getTransactions } from '$lib/store.svelte';
	import { listLabel } from '$lib/merchantSearch';
	import { isPrivateTx, PRIVATE_LABEL } from '$lib/txPrivate.svelte';
	import { signedAmount } from '$lib/data';
	import { contextActions, hasActions, SEPARATOR } from '$lib/contextMenu.svelte';

	/**
	 * Sidebar layout: fixed 196 px on desktop (collapsible to 60 px, persisted): logo with the search
	 * and privacy icons, the links in three groups (Au quotidien, Comprendre, Ce que j'ai) with live
	 * badges, the views pinned from Transactions (« Mes vues », live totals), then a bottom card that
	 * switches between net worth, what is left of the envelopes and the month's spending, and the
	 * 'Réglages' gear. Collapsed (60 px, 72 with names), the groups become thin lines, each link a
	 * centred square pill (a short name under the icon when asked) and a badge a dot on the icon.
	 * Mobile < 1024 px: fixed bottom tab bar (4 icons + short labels) + 'Plus' in 5th position:
	 * secondary pages, Imports and Settings in a popover.
	 */

	/** 'Plus' popover of the mobile tab bar. */
	let plusMenuOpen = $state(false);

	/** Time of the last modules menu opened from the keyboard: the contextmenu event that follows is ignored. */
	let keyboardMenuAt = 0;
	/** Long press on « Plus » (mobile) in progress, and whether it already opened the modules menu. */
	let plusPressTimer: ReturnType<typeof setTimeout> | null = null;
	let plusPressOpened = false;

	let aside = $state<HTMLElement | null>(null);

	/** Right-click and Menu key on the desktop sidebar open the modules menu (listeners on the element itself). */
	$effect(() => {
		const el = aside;
		if (!el) return;
		el.addEventListener('contextmenu', onSidebarContextMenu);
		el.addEventListener('keydown', onSidebarMenuKey);
		return () => {
			el.removeEventListener('contextmenu', onSidebarContextMenu);
			el.removeEventListener('keydown', onSidebarMenuKey);
		};
	});

	/**
	 * Opens the modules menu at a point (its top-left corner, or its bottom-left one with `above`, for
	 * the buttons at the bottom of the screen); `target` is the module whose link was right-clicked.
	 */
	function openModulesMenu(x: number, y: number, above: boolean, target: ReturnType<typeof moduleOfRoute> = null) {
		plusMenuOpen = false;
		uiState.modulesMenu = { x, y, above, target };
	}

	/** Module of the sidebar link under an element (null outside a module link). */
	function moduleUnder(el: EventTarget | null) {
		const a = (el as Element | null)?.closest?.('a[href]');
		return a instanceof HTMLAnchorElement ? moduleOfRoute(new URL(a.href).pathname) : null;
	}

	/**
	 * Right-click anywhere on the sidebar: the modules menu at the pointer (Shift keeps the browser's
	 * own menu); a pinned view keeps its own menu (rename, move, unpin).
	 */
	function onSidebarContextMenu(e: MouseEvent) {
		if (hasActions(e.target)) return;
		if (e.shiftKey || Date.now() - keyboardMenuAt < 600) {
			if (!e.shiftKey) e.preventDefault();
			return;
		}
		e.preventDefault();
		openModulesMenu(e.clientX, e.clientY, false, moduleUnder(e.target));
	}

	/** Menu key or Shift+F10 on a sidebar link or button: the modules menu under it. */
	function onSidebarMenuKey(e: KeyboardEvent) {
		if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
		if (hasActions(e.target)) return;
		e.preventDefault();
		keyboardMenuAt = Date.now();
		const r = (e.target as Element).getBoundingClientRect();
		openModulesMenu(r.left + 12, r.bottom + 4, false, moduleUnder(e.target));
	}

	/** « + Modules »: the same menu, opened above the button. */
	function onModulesButton(e: MouseEvent) {
		const r = (e.currentTarget as Element).getBoundingClientRect();
		openModulesMenu(r.left, r.top - 6, true);
	}

	/** Long press on « Plus » (≈ 500 ms) opens the modules menu instead of the pages popover. */
	function startPlusPress(e: PointerEvent) {
		plusPressOpened = false;
		const r = (e.currentTarget as Element).getBoundingClientRect();
		plusPressTimer = setTimeout(() => {
			plusPressOpened = true;
			openModulesMenu(r.left, r.top - 8, true);
		}, 500);
	}

	function endPlusPress() {
		if (plusPressTimer) clearTimeout(plusPressTimer);
		plusPressTimer = null;
	}

	function openSettings() {
		plusMenuOpen = false;
		uiState.settingsOpen = true;
	}

	function openChangelog() {
		plusMenuOpen = false;
		uiState.changelogOpen = true;
	}

	function openImports() {
		plusMenuOpen = false;
		uiState.importPanelOpen = true;
	}

	// Popover closing: outside click + Escape (listeners only while open)
	$effect(() => {
		if (!plusMenuOpen) return;
		const onDocClick = (e: MouseEvent) => {
			if (!(e.target as HTMLElement | null)?.closest('[data-plus-menu]')) plusMenuOpen = false;
		};
		const onEsc = (e: KeyboardEvent) => {
			if (e.key === 'Escape') plusMenuOpen = false;
		};
		document.addEventListener('click', onDocClick);
		document.addEventListener('keydown', onEsc);
		return () => {
			document.removeEventListener('click', onDocClick);
			document.removeEventListener('keydown', onEsc);
		};
	});

	/** Mobile tab bar: 4 main pages + 'Plus' (8 entries overflowed onto 2 rows). */
	const MOBILE_PRIMARY: ReadonlySet<string> = new Set(['/', '/budget', '/transactions', '/trier']);

	/** Groups of the pages that can be shown: essential pages and active modules. */
	const groups = $derived(visibleGroups((href) => isRouteEnabled(href)));
	const visibleLinks = $derived(groups.flatMap((g) => g.links));

	const collapsed = $derived(uiState.sidebarCollapsed);
	/** Badge of the 'À trier' link: same queue as the page (sortQueue.svelte.ts). */
	const toSort = $derived(getSortQueue().length);
	/** Other decisions of « À traiter » (#313): Alma count, unusual amounts, pro purchases, quick entries absent from the statements. */
	const toDecide = $derived(otherDecisions());
	/** Withholding tax alert (Portage tab). */
	const portageAlert = $derived(getTaxAlerts().some((a) => a.niveau === 'alerte'));
	const sparkValues = $derived(getNetWorthSparkline());
	/** Auto-backup failing or paused: amber dot on the Settings gear. */
	const backupAlert = $derived(autoBackupState.enabled && (!!autoBackupState.error || autoBackupState.permission !== 'granted'));

	const dueSoon = $derived(getDueSoon());
	const overEnvelopes = $derived(getOverEnvelopes());
	const unreadReport = $derived(isModuleActive('rapport') ? getUnreadReport() : null);

	/** Opening the report of the last closed month clears its badge. */
	$effect(() => {
		if (route.path === '/rapport' && unreadReport) markReportSeen();
	});

	/**
	 * Badge of a link: a count (`text`) or a plain dot, what it means in words (tooltip, collapsed
	 * title) and its tone (amber = something to do, accent = something to read). Never an amount.
	 */
	interface Badge {
		text: string | null;
		title: string;
		tone: 'amber' | 'accent' | 'neutral';
	}

	const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

	/** Tone of a pending kind from the attention queue (amber = the one thing to do), with its note in the tooltip. */
	function queued(kind: AttentionKind, text: string | null, title: string): Badge | null {
		const tone = attentionToneOf(kind);
		if (!tone) return null;
		const note = attentionNoteOf(kind);
		return { text, title: note ? `${title}\n${note}` : title, tone };
	}

	function badgeOf(href: NavHref): Badge | null {
		switch (href) {
			case '/trier':
				return toSort + toDecide > 0 ? queued('sort', String(toSort + toDecide), [toSort ? `${plural(toSort, 'opération')} en « Autre »` : '', toDecide ? `${plural(toDecide, 'autre décision')}` : ''].filter(Boolean).join(' · ')) : null;
			case '/portage':
				return portageAlert ? queued('portage', '!', "Alerte sur ton prélèvement à la source : voir l'onglet Portage") : null;
			case '/echeancier': {
				const late = getOverdue().length;
				if (late > 0) return queued('overdue', String(late), `${plural(late, 'prélèvement')} attendu${late > 1 ? 's' : ''} et pas passé${late > 1 ? 's' : ''}`);
				const overdraft = getOverdraftDate();
				if (overdraft) return queued('forecast', '!', `Découvert prévu le ${formatDateShort(overdraft)} : solde prévu sous zéro`);
				const unusual = getPendingAnomalies().length;
				if (unusual > 0) return queued('anomaly', String(unusual), `${plural(unusual, 'prélèvement')} d'un montant inhabituel`);
				return dueSoon.length > 0 ? queued('dueSoon', String(dueSoon.length), `${plural(dueSoon.length, 'échéance')} d'ici 3 jours`) : null;
			}
			case '/budget':
				return overEnvelopes.length > 0
					? queued('envelopes', null, `Enveloppe${overEnvelopes.length > 1 ? 's' : ''} dépassée${overEnvelopes.length > 1 ? 's' : ''} : ${overEnvelopes.map((id) => getCategory(id).label).join(', ')}`)
					: null;
			case '/rapport':
				return unreadReport ? queued('report', null, `Rapport de ${formatMonth(unreadReport).toLowerCase()} prêt à lire`) : null;
			default:
				return null;
		}
	}

	// ---- Peek: what a page holds, on a resting hover ----

	type PeekHref = '/budget' | '/echeancier' | '/transactions' | '/trier' | '/rapport';
	const PEEKS: ReadonlySet<string> = new Set(['/budget', '/echeancier', '/transactions', '/trier', '/rapport']);
	let peek = $state<{ href: PeekHref; top: number } | null>(null);
	let peekTimer: ReturnType<typeof setTimeout> | undefined;

	/** A mouse resting on a link shows its peek (right away when another one is already open). */
	function peekStart(href: NavHref, e: PointerEvent) {
		if (e.pointerType !== 'mouse' || !PEEKS.has(href) || route.path === href) return;
		const el = e.currentTarget as HTMLElement;
		clearTimeout(peekTimer);
		peekTimer = setTimeout(() => {
			peek = { href: href as PeekHref, top: toCss(el.getBoundingClientRect().top) };
			hideTip();
		}, peek || tip ? 0 : 450);
	}

	function peekEnd() {
		clearTimeout(peekTimer);
		peekTimer = setTimeout(() => (peek = null), 90);
	}

	// ---- Tooltips: one themed bubble beside the sidebar, gliding from item to item ----

	interface TipContent {
		label: string;
		detail?: string | null;
		tone?: 'amber' | 'accent' | 'neutral';
		/** Shortcuts, each shown as a key cap (« G B », « Ctrl , »). */
		keys?: readonly string[];
	}
	let tip = $state.raw<{ content: () => TipContent | null; top: number } | null>(null);
	let tipTimer: ReturnType<typeof setTimeout> | undefined;

	function hideTip() {
		clearTimeout(tipTimer);
		tip = null;
	}

	/**
	 * Shows `content` beside the sidebar on a mouse hover or a keyboard focus: after a short rest the
	 * first time, at once while a tip or a peek is already open (the bubble glides to the new item).
	 * The detail is also exposed to screen readers as the element's description.
	 */
	function tooltip(node: HTMLElement, content: () => TipContent | null) {
		$effect(() => {
			const detail = content()?.detail;
			if (detail) node.setAttribute('aria-description', detail);
			else node.removeAttribute('aria-description');
		});
		const show = () => {
			if (!content()) return;
			clearTimeout(tipTimer);
			const place = () => {
				const r = node.getBoundingClientRect();
				tip = { content, top: toCss(r.top + r.height / 2) };
			};
			if (tip || peek) place();
			else tipTimer = setTimeout(place, 280);
		};
		const leave = () => {
			clearTimeout(tipTimer);
			tipTimer = setTimeout(() => (tip = null), 90);
		};
		const enter = (e: PointerEvent) => {
			if (e.pointerType === 'mouse') show();
		};
		const focus = () => {
			if (node.matches(':focus-visible')) show();
		};
		node.addEventListener('pointerenter', enter);
		node.addEventListener('pointerleave', leave);
		node.addEventListener('pointerdown', hideTip);
		node.addEventListener('focus', focus);
		node.addEventListener('blur', leave);
		return {
			destroy() {
				node.removeEventListener('pointerenter', enter);
				node.removeEventListener('pointerleave', leave);
				node.removeEventListener('pointerdown', hideTip);
				node.removeEventListener('focus', focus);
				node.removeEventListener('blur', leave);
				if (tip?.content === content) hideTip();
			}
		};
	}

	/** Tip of a sidebar link: on the rail (the label is hidden) or for a badge, never where a peek opens. */
	function linkTip(link: NavLink): TipContent | null {
		const badge = badgeOf(link.href);
		if ((PEEKS.has(link.href) && route.path !== link.href) || (!collapsed && !badge)) return null;
		return { label: link.label, detail: badge?.title, tone: badge?.tone, keys: collapsed ? [`G ${link.key}`] : undefined };
	}

	interface PeekLine {
		left: string;
		label: string;
		amount?: number;
	}

	/** Lines of a peek: next deadlines, latest operations, operations to sort. */
	const peekLines = $derived.by((): PeekLine[] => {
		switch (peek?.href) {
			case '/echeancier':
				return getSchedule(30)
					.slice(0, 4)
					.map((i) => ({ left: formatDateShort(i.date), label: i.label, amount: i.amount === undefined ? undefined : i.kind === 'income' ? i.amount : -i.amount }));
			case '/transactions':
				return [...getTransactions()]
					.filter((t) => t.booking_date)
					.sort((a, b) => b.booking_date.localeCompare(a.booking_date))
					.slice(0, 4)
					.map((t) => ({ left: formatDateShort(t.booking_date), label: isPrivateTx(t) ? PRIVATE_LABEL : listLabel(t), amount: signedAmount(t) }));
			case '/trier':
				return getSortQueue()
					.slice(0, 4)
					.map((t) => ({ left: formatDateShort(t.booking_date || t.value_date), label: cleanLabel(t.remittance_information), amount: signedAmount(t) }));
			default:
				return [];
		}
	});

	// ---- Pinned views ----

	/** View being renamed (inline field in place of its link). */
	let editingView = $state<string | null>(null);

	function openView(view: PinnedView) {
		uiState.txFilter = viewTxFilter(view);
	}

	function onUnpin(view: PinnedView) {
		const index = sidebarState.views.findIndex((v) => v.id === view.id);
		unpinView(view.id);
		showToast(`Vue « ${view.name} » retirée`, 'Annuler', () => restoreView(view, index));
	}

	function viewActions(view: PinnedView, index: number) {
		return () => [
			{ label: 'Ouvrir', onSelect: () => openView(view) },
			{ label: 'Renommer…', onSelect: () => (editingView = view.id) },
			SEPARATOR,
			{ label: 'Monter', disabled: index === 0, onSelect: () => moveView(view.id, -1) },
			{ label: 'Descendre', disabled: index === sidebarState.views.length - 1, onSelect: () => moveView(view.id, 1) },
			SEPARATOR,
			{ label: 'Retirer de la barre', danger: true, onSelect: () => onUnpin(view) }
		];
	}

	/** Focuses and selects the rename field as soon as it shows. */
	function selectOnMount(node: HTMLInputElement) {
		node.focus();
		node.select();
	}

	function onRenameKey(e: KeyboardEvent, view: PinnedView) {
		if (e.key === 'Enter') {
			renameView(view.id, (e.currentTarget as HTMLInputElement).value);
			editingView = null;
		} else if (e.key === 'Escape') {
			editingView = null;
		}
	}

	/** A pinned view's spending this far from its usual average is pointed out (amber above, quiet below). */
	const GAP = 0.2;

	function viewDetail(view: PinnedView): string {
		const t = getViewTotal(view.id);
		if (!t) return 'Clic droit : renommer, retirer';
		const what = t.kind === 'expense' ? 'dépensés' : t.kind === 'income' ? 'reçus' : '';
		const usual =
			t.gap !== null && t.average !== null
				? ` · ${t.gap >= 0 ? '+' : '−'}${Math.round(Math.abs(t.gap) * 100)} % vs ta moyenne des 6 mois précédents (${sensitiveEURCompact(t.average)}${view.period.kind === 'month' ? ' à la même date' : ''})`
				: '';
		return `${viewPeriodLabel(view)} · ${plural(t.count, 'opération')}${what ? ` · ${sensitiveEURCompact(t.amount)} ${what}` : ''}${usual} (clic droit : renommer, retirer)`;
	}

	// ---- Bottom card ----

	const envelopes = $derived(getEnvelopesLeft());
	/** Modes the data allows: net worth with its module, what is left with at least one envelope. */
	const cardModes = $derived(
		(['patrimoine', 'reste', 'depense'] as const).filter((m) => (m === 'patrimoine' ? isModuleActive('patrimoine') : m === 'reste' ? envelopes !== null : true))
	);
	const cardMode = $derived(shownCardMode(sidebarState.card, cardModes));
	const CARD_LABELS: Record<CardMode, string> = { patrimoine: 'Patrimoine net', reste: 'Reste du budget', depense: 'Dépensé ce mois' };

	/** Days left in the current month, today included. */
	function daysLeft(): number {
		const [y, m, d] = getToday().split('-').map(Number);
		return new Date(y!, m!, 0).getDate() - d! + 1;
	}

	function cycleCard() {
		if (cardMode) setCardMode(nextCardMode(cardMode, cardModes));
	}

	/** « Dépensé ce mois » opens Transactions on the current month. */
	function openMonthSpending() {
		const month = getCurrentMonth();
		const [y, m] = month.split('-').map(Number);
		const last = new Date(y!, m!, 0).getDate();
		uiState.txFilter = { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
	}

	const monthName = $derived(formatMonth(getCurrentMonth()));
	/** « 15 octobre »: the last day the month's spending counts. */
	const todayLabel = $derived(new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' }).format(new Date(`${getToday()}T12:00:00`)));

	/** The active link's highlight glides from the page left to the page opened (ms). */
	const GLIDE_MS = 320;
	const GLIDE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
	let nav = $state<HTMLElement | null>(null);
	let shownPath: string | null = null;
	let glide: Animation[] = [];

	$effect(() => {
		const path = route.path;
		const from = shownPath;
		shownPath = path;
		if (nav && from !== null && from !== path && !reducedMotion.current) untrack(() => glideHighlight(nav!, from, path));
	});

	/**
	 * Slides a copy of the highlight from the link of `from` to the link of `to` while both links keep
	 * a clear background; positions are layout offsets inside the navigation, so the app zoom and the
	 * navigation's scroll need no conversion. Nothing moves when either link is not in the sidebar.
	 */
	function glideHighlight(nav: HTMLElement, from: string, to: string): void {
		for (const a of glide) a.cancel();
		glide = [];
		nav.querySelector('.nav-glide')?.remove();
		const links = [...nav.querySelectorAll<HTMLAnchorElement>('a.side-link')];
		const start = links.find((l) => l.getAttribute('href') === from);
		const end = links.find((l) => l.getAttribute('href') === to);
		if (!start || !end || typeof end.animate !== 'function') return;
		const ghost = document.createElement('div');
		ghost.className = 'nav-glide';
		ghost.setAttribute('aria-hidden', 'true');
		Object.assign(ghost.style, {
			left: `${end.offsetLeft}px`,
			top: `${end.offsetTop}px`,
			width: `${end.offsetWidth}px`,
			height: `${end.offsetHeight}px`,
			borderRadius: getComputedStyle(end).borderRadius,
			background: end.style.backgroundColor || 'var(--accent-soft)'
		});
		nav.prepend(ghost);
		const clear = [{ backgroundColor: 'transparent' }, { backgroundColor: 'transparent' }];
		const move = ghost.animate(
			[{ transform: `translate(${start.offsetLeft - end.offsetLeft}px, ${start.offsetTop - end.offsetTop}px)`, height: `${start.offsetHeight}px` }, { transform: 'none', height: `${end.offsetHeight}px` }],
			{ duration: GLIDE_MS, easing: GLIDE_EASE }
		);
		glide = [move, end.animate(clear, { duration: GLIDE_MS }), start.animate(clear, { duration: GLIDE_MS })];
		const done = () => ghost.remove();
		move.finished.then(done, done);
	}
</script>

<!-- ============ Desktop: fixed left sidebar (≥1024px) ============ -->
<aside
	class="sidebar fixed inset-y-0 left-0 z-30 hidden flex-col border-r lg:flex"
	class:rail={collapsed}
	class:rail-named={collapsed && uiState.railLabels}
	style="width: {sidebarWidth()}px; --rail-w: {sidebarWidth()}px; border-color: var(--hairline); background-color: var(--bg);"
	bind:this={aside}
>
	<!-- Logo, then the search (command palette) and privacy icons -->
	<div class="flex shrink-0 items-center border-b {collapsed ? 'h-auto flex-col gap-1 px-0 py-3' : 'h-14 gap-1 px-3'}" style="border-color: var(--hairline);">
		<a href="/" class="flex min-w-0 items-center gap-2.5 {collapsed ? 'justify-center' : 'mr-auto pl-1'}" aria-label="Budget — accueil" use:tooltip={() => (collapsed ? { label: 'Accueil', keys: ['G D'] } : null)}>
			<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0">
				<path d="M3 17l5-6 4 4 6-8" />
				<path d="M15 7h6v6" />
			</svg>
			{#if !collapsed}<span class="serif truncate text-lg">Budget</span>{/if}
		</a>
		<button
			type="button"
			class="press flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
			onclick={() => (uiState.paletteOpen = true)}
			use:tooltip={() => ({ label: 'Rechercher', detail: 'Pages, opérations et commandes', keys: ['/', 'Ctrl K'] })}
			aria-label="Rechercher : ouvrir la palette de commandes"
		>
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
				<circle cx="11" cy="11" r="7" />
				<path d="m20 20-3.5-3.5" />
			</svg>
		</button>
		<button
			type="button"
			class="press flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
			class:calc-on={calc.open}
			onclick={toggleCalculator}
			aria-pressed={calc.open}
			use:tooltip={() => ({ label: 'Calculatrice', detail: 'Reste ouverte d’une page à l’autre ; Alt+clic sur un montant l’y envoie', keys: ['='] })}
			aria-label="Calculatrice"
			data-calculator-toggle
		>
			<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2.5" /><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" /></svg>
		</button>
		<!-- Privacy mode: every amount masked (H key) -->
		<button
			type="button"
			class="privacy-toggle press flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
			class:privacy-on={uiState.privacy}
			onclick={togglePrivacy}
			aria-pressed={uiState.privacy}
			use:tooltip={() => ({ label: uiState.privacy ? 'Afficher les montants' : 'Masquer les montants', keys: ['H'] })}
			aria-label={uiState.privacy ? 'Afficher les montants' : 'Masquer les montants'}
		>
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{#if uiState.privacy}<path d="M3 3l18 18M10.6 10.6a2 2 0 0 0 2.8 2.8M9.9 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7a13 13 0 0 1-3.1 4.2M6.3 6.3C4.1 7.7 2.6 9.8 2 12c1 2.5 5 7 10 7a9.6 9.6 0 0 0 4.2-1" />{:else}<path d="M2 12c1-2.5 5-7 10-7s9 4.5 10 7c-1 2.5-5 7-10 7S3 14.5 2 12z" /><circle cx="12" cy="12" r="3" />{/if}</svg>
		</button>
	</div>

	<!-- Navigation: three groups, then the pinned views -->
	<nav bind:this={nav} class="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pt-2 pb-2" aria-label="Navigation principale" onscroll={hideTip}>
		{#each groups as group, gi (group.id)}
			{#if collapsed}
				{#if gi > 0}<div class="mx-3 my-1.5 border-t" style="border-color: var(--hairline);" aria-hidden="true"></div>{/if}
			{:else}
				<p class="nav-group label-plain px-2 {gi > 0 ? 'mt-3' : 'mt-0.5'} mb-0.5">{group.label}</p>
			{/if}
			{#each group.links as link (link.href)}
				{@render navLink(link)}
			{/each}
		{/each}

		{#if sidebarState.views.length > 0}
			{#if collapsed}
				<div class="mx-3 my-1.5 border-t" style="border-color: var(--hairline);" aria-hidden="true"></div>
			{:else}
				<p class="nav-group label-plain mt-3 mb-0.5 px-2" use:tooltip={() => ({ label: 'Vues épinglées', detail: 'Depuis Transactions : bouton « Épingler » quand un filtre est actif' })}>Mes vues</p>
			{/if}
			{#each sidebarState.views as view, vi (view.id)}
				{@const total = getViewTotal(view.id)}
				{#if editingView === view.id && !collapsed}
					<input
						class="input-surface mx-0.5 h-7 rounded-md px-2 text-[13px]"
						value={view.name}
						maxlength="60"
						aria-label="Nom de la vue"
						use:selectOnMount
						onkeydown={(e) => onRenameKey(e, view)}
						onblur={(e) => {
							if (editingView === view.id) renameView(view.id, e.currentTarget.value);
							editingView = null;
						}}
					/>
				{:else}
					<a
						href="/transactions"
						class="side-link press group relative flex items-center text-[13px] text-secondary transition-colors duration-200 hover:bg-[var(--surface-hover)] hover:text-[var(--text)] {collapsed ? 'rail-link' : 'gap-2.5 rounded-md px-2 py-1'}"
						aria-label={collapsed ? view.name : undefined}
						use:tooltip={() => ({ label: view.name, detail: viewDetail(view) })}
						onclick={() => openView(view)}
						use:contextActions={viewActions(view, vi)}
					>
						{#if !collapsed}<span class="h-1.5 w-1.5 shrink-0" aria-hidden="true"></span>{/if}
						<span class="flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
							<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 6 3 3v2H7v-2l3-3zM12 15v5" /></svg>
						</span>
						{#if !collapsed}
							{@const period = viewPeriodLabel(view).toLowerCase() === view.name.toLowerCase() ? '' : viewPeriodLabel(view)}
							{@const amount = total && total.kind !== 'none' ? total : null}
							<span class="min-w-0 flex-1 leading-tight">
								<span class="flex items-baseline gap-1.5">
									<span class="min-w-0 flex-1 truncate">{view.name}</span>
									{#if amount && amount.gap !== null && Math.abs(amount.gap) > GAP}
										<span class="tabular shrink-0 text-[10px]" style={amount.gap > 0 ? 'color: var(--amber);' : 'color: var(--text-3);'}>{amount.gap > 0 ? '+' : '−'}{Math.round(Math.abs(amount.gap) * 100)} %</span>
									{/if}
								</span>
								{#if period || amount}
									<span class="view-sub block truncate">
										{period}{period && amount ? ' · ' : ''}{#if amount}<span class="tabular" style={amount.kind === 'income' ? 'color: var(--accent);' : amount.gap !== null && amount.gap > GAP ? 'color: var(--amber);' : ''}>{sensitiveEURCompact(amount.amount)}</span>{/if}
									</span>
								{/if}
							</span>
						{/if}
					</a>
				{/if}
			{/each}
		{/if}
	</nav>

	<!-- Bottom: switchable card (net worth, envelopes left, month spending) + actions -->
	<div class="flex shrink-0 flex-col gap-2 border-t p-4" style="border-color: var(--hairline);">
		{#if !collapsed && cardMode}
			<div class="side-card">
				<div class="flex items-center justify-between gap-2">
					<p class="label-xs">{CARD_LABELS[cardMode]}</p>
					{#if cardModes.length > 1}
						<button
							type="button"
							class="card-switch press flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-secondary transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
							use:tooltip={() => (cardMode ? { label: `Afficher : ${CARD_LABELS[nextCardMode(cardMode, cardModes)].toLowerCase()}` } : null)}
							aria-label="Changer le chiffre de la carte"
							onclick={cycleCard}
						>
							<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h13l-3-3M20 16H7l3 3" /></svg>
						</button>
					{/if}
				</div>
				{#key cardMode}
					{#if cardMode === 'patrimoine'}
						<a href="/patrimoine" class="press card-body block" use:tooltip={() => ({ label: 'Voir le patrimoine', keys: ['G P'] })}>
							<div class="mt-2 flex items-end justify-between gap-2">
								<p class="serif text-xl leading-none"><AnimatedAmount value={getNetWorth()} narrow sensitive /></p>
								{#if sparkValues.length > 1}<Sparkline values={sparkValues} width={72} height={24} />{/if}
							</div>
							<p class="meta-xs mt-1.5">30 derniers jours</p>
						</a>
					{:else if cardMode === 'reste' && envelopes}
						{@const used = envelopes.total > 0 ? 1 - envelopes.left / envelopes.total : 0}
						<a href="/budget" class="press card-body block" use:tooltip={() => ({ label: `Reste des enveloppes de ${monthName.toLowerCase()}`, detail: 'Une enveloppe dépassée compte pour 0' })}>
							<p class="serif mt-2 text-xl leading-none"><AnimatedAmount value={envelopes.left} narrow sensitive /></p>
							<div class="card-gauge mt-2" aria-hidden="true"><span style="width: {Math.round(Math.min(1, Math.max(0, used)) * 100)}%;"></span></div>
							<p class="meta-xs mt-1.5">sur {sensitiveEURCompact(envelopes.total)} · {plural(daysLeft(), 'jour')} restant{daysLeft() > 1 ? 's' : ''}</p>
						</a>
					{:else if cardMode === 'depense'}
						<a href="/transactions" class="press card-body block" use:tooltip={() => ({ label: `Voir les opérations de ${monthName.toLowerCase()}` })} onclick={openMonthSpending}>
							<p class="serif mt-2 text-xl leading-none"><AnimatedAmount value={getMonthSpent()} narrow sensitive /></p>
							<p class="meta-xs mt-1.5">du 1er au {todayLabel}</p>
						</a>
					{/if}
				{/key}
			</div>
		{/if}
		{#if !collapsed}
			<!-- Small links: data history and the modules menu -->
			<div class="-mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
				<a
					href="/historique"
					class="press whitespace-nowrap text-secondary transition-colors hover:text-[var(--accent)] hover:underline"
					class:!text-[var(--accent)]={route.path === '/historique'}
					aria-current={route.path === '/historique' ? 'page' : undefined}
					use:tooltip={() => ({ label: 'Historique des données', detail: 'Points de restauration', keys: ['G Y'] })}
				>
					Historique
				</a>
				<button
					type="button"
					class="press cursor-pointer whitespace-nowrap text-secondary transition-colors hover:text-[var(--accent)] hover:underline"
					use:tooltip={() => ({ label: 'Activer ou retirer des modules', detail: 'Aussi au clic droit sur la barre latérale' })}
					aria-haspopup="menu"
					onclick={onModulesButton}
				>
					+ Modules
				</button>
				<VersionLabel class="press ml-auto whitespace-nowrap text-secondary transition-colors hover:text-[var(--accent)] hover:underline" />
			</div>
		{/if}

		<div class="flex items-center {collapsed ? 'flex-col' : ''} gap-1.5">
			<!-- Settings: theme, density, backups, Kraken, shortcuts (amber dot = auto-backup to resume) -->
			<button
				type="button"
				class="press relative flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border text-[13px] text-secondary transition-colors duration-200 hover:bg-[var(--surface-hover)] hover:text-[var(--text)] {collapsed ? 'w-9 justify-center' : 'px-3'}"
				style="border-color: var(--hairline);"
				aria-label={backupAlert ? 'Réglages (sauvegarde automatique à reprendre)' : 'Réglages'}
				use:tooltip={() => ({ label: 'Réglages', detail: backupAlert ? 'Sauvegarde automatique en pause ou en erreur' : null, tone: 'amber', keys: ['S', 'Ctrl ,'] })}
				onclick={openSettings}
			>
				{@render gearIcon(15)}
				{#if !collapsed}<span>Réglages</span>{/if}
				{#if backupAlert}
					<span class="absolute top-1 right-1 h-1.5 w-1.5 rounded-full" style="background-color: var(--amber);" aria-hidden="true"></span>
				{/if}
			</button>
			<button
				type="button"
				onclick={toggleSidebar}
				class="press flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full border transition-colors duration-200 hover:bg-[var(--surface-hover)] {!collapsed
					? 'ml-auto'
					: ''}"
				style="border-color: var(--hairline);"
				aria-label={collapsed ? 'Déplier la sidebar' : 'Replier la sidebar'}
				use:tooltip={() => ({ label: collapsed ? 'Déplier la barre' : 'Replier la barre' })}
			>
				<svg
					width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"
					style="transform: rotate({collapsed ? 0 : 180}deg); transition: transform 250ms ease;"
				>
					<path d="m9 6 6 6-6 6" />
				</svg>
			</button>
		</div>
	</div>
</aside>

{#if tip}
	{@const c = tip.content()}
	{#if c}
		<div class="side-tip" style="left: {sidebarWidth() + 8}px; top: {tip.top}px;" role="tooltip">
			<div class="flex items-center gap-3">
				<span class="side-tip-label">{c.label}</span>
				{#if c.keys?.length}
					<span class="ml-auto flex shrink-0 items-center gap-1">
						{#each c.keys as key, i (key)}
							{#if i > 0}<span class="side-tip-or">ou</span>{/if}
							<kbd class="kbd">{key}</kbd>
						{/each}
					</span>
				{/if}
			</div>
			{#if c.detail}
				<p class="side-tip-detail">
					{#if c.tone}<span class="side-tip-dot" style="background-color: var(--{c.tone === 'neutral' ? 'text-3' : c.tone});" aria-hidden="true"></span>{/if}
					<span>{c.detail}</span>
				</p>
			{/if}
		</div>
	{/if}
{/if}

<!-- A sidebar link: accent indicator, icon, label, badge (a dot on the icon when collapsed), shortcut on hover -->
{#if peek}
	{@const link = NAV_LINKS.find((l) => l.href === peek?.href)}
	{@const badge = badgeOf(peek.href)}
	<div class="side-peek card fixed z-40 w-64 p-3 text-[12px]" style="left: {sidebarWidth() + 8}px; top: {Math.min(peek.top - 8, (typeof window === 'undefined' ? 800 : cssViewport().height) - 190)}px;" role="tooltip">
		<div class="flex items-center justify-between gap-2">
			<p class="font-medium" style="color: var(--text);">{link?.label}</p>
			{#if link}<kbd class="kbd">G {link.key}</kbd>{/if}
		</div>
		{#if peek.href === '/budget'}
			{@const env = getEnvelopesLeft()}
			{#if env}
				<p class="mt-1.5"><span class="tabular font-medium" style="color: var(--text);">{sensitiveEUR(env.left)}</span> <span class="text-secondary">restent sur {sensitiveEURCompact(env.total)}</span></p>
				<div class="card-gauge mt-1.5" aria-hidden="true"><span style="width: {env.total > 0 ? Math.min(100, Math.round((1 - env.left / env.total) * 100)) : 0}%;"></span></div>
			{:else}
				<p class="meta-xs mt-1.5">Aucune enveloppe ce mois.</p>
			{/if}
			{#if overEnvelopes.length}
				<p class="mt-1.5" style="color: var(--{attentionToneOf('envelopes') === 'amber' ? 'amber' : 'text'});">Dépassé : {overEnvelopes.map((id) => getCategory(id).label).join(', ')}</p>
			{/if}
		{:else if peek.href === '/rapport'}
			<p class="mt-1.5 text-secondary">{unreadReport ? `Rapport de ${formatMonth(unreadReport).toLowerCase()} prêt à lire.` : 'Rapport du mois dernier déjà lu.'}</p>
		{:else}
			{#if peek.href === '/trier' && badge}<p class="meta-xs mt-1">{badge.title}</p>{/if}
			{#if peek.href === '/echeancier'}<p class="meta-xs mt-1">Prochaines échéances</p>{/if}
			{#if peek.href === '/transactions'}<p class="meta-xs mt-1">Dernières opérations</p>{/if}
			{#if peekLines.length}
				<ul class="mt-1 space-y-0.5">
					{#each peekLines as line, i (i)}
						<li class="flex items-center gap-2">
							<span class="tabular min-w-12 shrink-0 whitespace-nowrap text-secondary">{line.left}</span>
							<span class="min-w-0 flex-1 truncate">{line.label}</span>
							{#if line.amount !== undefined}<span class="tabular shrink-0" style={line.amount > 0 ? 'color: var(--accent);' : ''}>{sensitiveEURCompact(line.amount)}</span>{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="meta-xs mt-1.5">Rien pour l'instant.</p>
			{/if}
		{/if}
	</div>
{/if}

{#snippet navLink(link: NavLink)}
	{@const active = route.path === link.href}
	{@const badge = badgeOf(link.href)}
	{@const fresh = !active && isNewRoute(link.href)}
	<a
		href={link.href}
		class="side-link press group relative flex items-center text-[13px] transition-colors duration-200 {collapsed
			? 'rail-link'
			: 'gap-2.5 rounded-md px-2 py-1'} {active ? 'font-medium' : 'text-secondary hover:bg-[var(--surface-hover)] hover:text-[var(--text)]'}"
		style={active ? 'color: var(--text); background-color: var(--accent-soft);' : ''}
		aria-label={collapsed ? link.label : undefined}
		use:tooltip={() => linkTip(link)}
		aria-current={active ? 'page' : undefined}
		onpointerenter={(e) => peekStart(link.href, e)}
		onpointerleave={peekEnd}
		onpointerdown={() => {
			clearTimeout(peekTimer);
			peek = null;
		}}
	>
		<!-- Active indicator: accent ● dot (expanded) or vertical bar on the sidebar's left edge (collapsed, the icon stays centred) -->
		{#if collapsed}
			<span class="side-indicator rail-bar" style="transform: translateY(-50%) scaleY({active ? 1 : 0});" aria-hidden="true"></span>
		{:else}
			<span
				class="side-indicator h-1.5 w-1.5 shrink-0 rounded-full"
				style="background-color: var(--accent); transform: scale({active ? 1 : 0});"
				aria-hidden="true"
			></span>
		{/if}
		<span class="relative flex h-5 w-5 shrink-0 items-center justify-center" aria-hidden="true">
			{@render navIcon(link.href, collapsed ? 18 : 17)}
			{#if collapsed && badge}
				<span class="badge-dot absolute -top-0.5 -right-1 h-2 w-2 rounded-full" style="background-color: var(--{badge.tone === 'amber' ? 'amber' : badge.tone === 'neutral' ? 'text-3' : 'accent'});"></span>
			{:else if collapsed && fresh}
				<span class="badge-dot fresh-dot absolute -top-0.5 -right-1 h-2 w-2 rounded-full"></span>
			{/if}
		</span>
		{#if collapsed && uiState.railLabels}<span class="rail-name" aria-hidden="true">{link.short}</span>{/if}
		{#if !collapsed}
			<span class="min-w-0 flex-1 truncate">{link.label}</span>
			{#if badge}
				{#if badge.text}
					<span class="chip {badge.tone === 'amber' ? 'chip-amber' : badge.tone === 'neutral' ? 'chip-muted' : 'chip-accent'} tabular px-1.5 py-0 text-[10px] group-hover:hidden">{badge.text}</span>
				{:else}
					<span class="h-1.5 w-1.5 shrink-0 rounded-full group-hover:hidden" style="background-color: var(--{badge.tone === 'amber' ? 'amber' : badge.tone === 'neutral' ? 'text-3' : 'accent'});"></span>
				{/if}
				<span class="sr-only">({badge.title})</span>
			{:else if fresh}
				<span class="fresh-dot h-1.5 w-1.5 shrink-0 rounded-full group-hover:hidden" title="Nouveau depuis ta dernière visite"></span>
				<span class="sr-only">(nouveau)</span>
			{/if}
			<kbd class="kbd hidden group-hover:inline-block">G {link.key}</kbd>
		{/if}
	</a>
{/snippet}

<!-- ============ Mobile: fixed bottom tab bar (<1024px) ============ -->
<nav
	class="tabbar fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 border-t lg:hidden"
	style="border-color: var(--hairline); background-color: color-mix(in srgb, var(--bg) 92%, transparent); backdrop-filter: blur(10px);"
	aria-label="Navigation principale"
>
	{#each NAV_LINKS.filter((l) => MOBILE_PRIMARY.has(l.href)) as link (link.href)}
		{@const active = route.path === link.href}
		<a
			href={link.href}
			class="press relative flex min-w-0 flex-col items-center gap-1 py-2.5 text-[11px] transition-colors duration-200 {active
				? 'font-medium'
				: 'text-secondary'}"
			style={active ? 'color: var(--accent);' : ''}
			aria-current={active ? 'page' : undefined}
		>
			<span
				class="tab-indicator absolute top-0 h-0.5 w-8 rounded-full"
				style="background-color: var(--accent); transform: scaleX({active ? 1 : 0});"
				aria-hidden="true"
			></span>
			{@render navIcon(link.href, 19)}
			<span class="max-w-full truncate">{link.short}{#if link.href === '/trier' && toSort > 0}&nbsp;<span class="tabular" style="color: var(--{attentionToneOf('sort') === 'amber' ? 'amber' : 'text-3'});">{toSort}</span>{/if}</span>
		</a>
	{/each}
	<!-- 'Plus': secondary pages, Rapport and Settings (5 entries max so the bar fits on one row) -->
	<button
		type="button"
		onclick={() => {
			if (plusPressOpened) plusPressOpened = false;
			else plusMenuOpen = !plusMenuOpen;
		}}
		onpointerdown={startPlusPress}
		onpointerup={endPlusPress}
		onpointerleave={endPlusPress}
		onpointercancel={endPlusPress}
		oncontextmenu={(e) => e.preventDefault()}
		class="press relative flex min-w-0 flex-col items-center gap-1 py-2.5 text-[11px] transition-colors duration-200 {MOBILE_PRIMARY.has(route.path) ? 'text-secondary' : 'font-medium'}"
		style={MOBILE_PRIMARY.has(route.path) ? '' : 'color: var(--accent);'}
		aria-label="Plus de pages et réglages"
		aria-expanded={plusMenuOpen}
		data-plus-menu
	>
		<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
			<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3" />
		</svg>
		<span class="max-w-full truncate">Plus</span>
		{#if backupAlert}
			<span class="absolute top-2 right-[calc(50%-14px)] h-1.5 w-1.5 rounded-full" style="background-color: var(--amber);" aria-hidden="true"></span>
		{/if}
	</button>
</nav>

<!-- 'Plus' popover (mobile, above the tab bar): secondary pages + Settings -->
{#if plusMenuOpen}
	<div class="plus-popover fixed right-3 bottom-16 z-40 lg:hidden" role="menu" aria-label="Plus de pages et réglages" data-plus-menu>
		<div
			class="flex flex-col gap-0.5 rounded-lg border p-1.5"
			style="border-color: var(--hairline); background-color: var(--surface); box-shadow: var(--shadow-soft);"
		>
			{#each visibleLinks.filter((l) => !MOBILE_PRIMARY.has(l.href)) as link (link.href)}
				<a
					href={link.href}
					role="menuitem"
					class="press flex items-center gap-2.5 rounded-md px-2 py-2 text-[13px] {route.path === link.href ? 'font-medium' : 'text-secondary'}"
					style={route.path === link.href ? 'color: var(--accent);' : ''}
					onclick={() => (plusMenuOpen = false)}
				>
					{@render navIcon(link.href, 16)}
					{link.label}
				</a>
			{/each}
			<div class="my-1 border-t" style="border-color: var(--border-subtle);" aria-hidden="true"></div>
			<button
				type="button"
				role="menuitem"
				class="press flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-secondary"
				onclick={(e) => {
					const r = (e.currentTarget as Element).getBoundingClientRect();
					openModulesMenu(r.left, r.top - 8, true);
				}}
			>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
				Modules…
			</button>
			<button type="button" role="menuitem" class="press flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-secondary" onclick={() => { plusMenuOpen = false; uiState.quickEntryOpen = true; }}>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
				Saisir une dépense
			</button>
			<button type="button" role="menuitem" class="press flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-secondary" onclick={() => { plusMenuOpen = false; openCalculator(); }}>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2.5" /><path d="M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" /></svg>
				Calculatrice
			</button>
			<button type="button" role="menuitem" class="press flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-secondary" onclick={openImports}>
				{@render importIcon(16)}
				Importer des fichiers
			</button>
			<button type="button" role="menuitem" class="press flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-secondary" onclick={openSettings}>
				{@render gearIcon(16)}
				Réglages
				{#if backupAlert}<span class="h-1.5 w-1.5 rounded-full" style="background-color: var(--amber);" title="Sauvegarde automatique à reprendre"></span>{/if}
			</button>
			<button type="button" role="menuitem" class="press flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-2 text-left text-[13px] text-secondary" onclick={openChangelog}>
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.2 5.4L20 9l-4.4 3.8L17 18.5 12 15.6 7 18.5l1.4-5.7L4 9l5.8-.6z" /></svg>
				Nouveautés <span class="meta-xs tabular">{VERSION}</span>
				{#if hasUnseen()}<span class="h-1.5 w-1.5 rounded-full" style="background-color: var(--accent);" title="Pas encore lues"></span>{/if}
			</button>
		</div>
	</div>
{/if}

<!-- Page icon (tab bar and 'Plus' menu): a distinct icon per page -->
{#snippet navIcon(href: string, size: number)}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
		{#if href === '/'}
			<rect x="3" y="3" width="8" height="8" rx="1.5" />
			<rect x="13" y="3" width="8" height="5" rx="1.5" />
			<rect x="13" y="10" width="8" height="11" rx="1.5" />
			<rect x="3" y="13" width="8" height="8" rx="1.5" />
		{:else if href === '/budget'}
			<path d="M3.5 17.5a8.5 8.5 0 1 1 17 0" />
			<path d="M12 17.5 16 12" />
			<path d="M6.5 13.5h.01M8.5 9.8h.01M12 8.5h.01" stroke-width="2.6" />
		{:else if href === '/transactions'}
			<path d="M8 6h13M8 12h13M8 18h13" />
			<path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" stroke-width="3" />
		{:else if href === '/echeancier'}
			<rect x="3.5" y="5" width="17" height="15" rx="2" />
			<path d="M3.5 10h17M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2" />
		{:else if href === '/trier'}
			<path d="M4 7h16M4 12h10M4 17h6" />
			<path d="m15 16 2 2 4-4" />
		{:else if href === '/analyse'}
			<path d="M3 20h18" />
			<path d="M4 16l5-6 4 3 7-8" />
		{:else if href === '/crypto'}
			<circle cx="12" cy="12" r="9" />
			<path d="M9.5 8h4a2 2 0 0 1 0 4h-4m0 0h4.5a2 2 0 0 1 0 4h-4.5M9.5 8v8M11 6.5V8m0 8v1.5M13.5 6.5V8m0 8v1.5" />
		{:else if href === '/voiture'}
			<path d="M5 16.5V12l1.8-4.6A2 2 0 0 1 8.7 6h6.6a2 2 0 0 1 1.9 1.4L19 12v4.5" />
			<path d="M3.5 12h17v4.5h-17zM7 16.5V19M17 16.5V19" />
		{:else if href === '/energie'}
			<path d="M13 3 5 13.5h6L10 21l8-10.5h-6z" />
		{:else if href === '/maison'}
			<path d="M3 11 12 4l9 7" />
			<path d="M5.5 9.2V20h13V9.2" />
			<path d="M10 20v-5.5h4V20" />
		{:else if href === '/portage'}
			<path d="M4 8h16v11H4z" />
			<path d="M9 8V5h6v3M4 13h16" />
		{:else if href === '/avantages'}
			<path d="M4 9h16v4H4zM5 13v7h14v-7M12 9v11" />
			<path d="M12 9c-1.5-3-5-3.5-5-1.2C7 9 9 9 12 9zM12 9c1.5-3 5-3.5 5-1.2C17 9 15 9 12 9z" />
		{:else if href === '/envies'}
			<path d="M12 20s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.5C19 15.6 12 20 12 20z" />
			<path d="M12 11v5M9.8 12.3l4.4 2.4M14.2 12.3l-4.4 2.4" />
		{:else if href === '/cra'}
			<path d="M5 6h14v14H5zM5 10h14M9 4v4M15 4v4" />
			<path d="m9 15 2 2 4-4" />
		{:else if href === '/sante'}
			<path d="M12 20s-7-4.4-7-9.5A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.5C19 15.6 12 20 12 20z" />
			<path d="M12 11v5M9.5 13.5h5" />
		{:else if href === '/ia'}
			<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z" />
			<path d="M19 15l.8 2.2 2.2.8-2.2.8L19 21l-.8-2.2-2.2-.8 2.2-.8z" />
		{:else if href === '/simulateur'}
			<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
			<circle cx="16" cy="6" r="2" />
			<circle cx="10" cy="12" r="2" />
			<circle cx="18" cy="18" r="2" />
		{:else if href === '/bilan'}
			<circle cx="12" cy="12" r="9" />
			<path d="m15.5 8.5-2 5-5 2 2-5z" />
		{:else if href === '/impot'}
			<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
			<path d="m9 14 6-6M9.5 8.5h.01M14.5 13.5h.01" stroke-width="2.6" />
		{:else if href === '/rapport'}
			<path d="M7 3h7l5 5v13H7z" />
			<path d="M14 3v5h5M10 13h6M10 17h6" />
		{:else}
			<path d="M12 3 3 8l9 5 9-5-9-5z" />
			<path d="m3 13 9 5 9-5" />
		{/if}
	</svg>
{/snippet}

<!-- Import: upward arrow in a tray -->
{#snippet importIcon(size: number)}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0">
		<path d="M12 15V4m0 0 4 4m-4-4-4 4" />
		<path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" />
	</svg>
{/snippet}

<!-- Gear (Settings) -->
{#snippet gearIcon(size: number)}
	<svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="shrink-0">
		<circle cx="12" cy="12" r="3" />
		<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
	</svg>
{/snippet}

<style>
	/* Width animated when collapsing (196 ↔ 60 or 72 px) */
	.calc-on {
		color: var(--accent);
	}
	.privacy-on {
		color: var(--accent);
		background-color: var(--accent-soft);
	}
	.sidebar {
		transition: width 250ms ease;
	}

	/* Collapsed rail: square pills centred in the column, bigger in the comfortable density; with
	   names, full-width pills with the short name under the icon */
	.sidebar.rail {
		--rail-pill: 34px;
		--rail-gap: 2px;
	}
	:global(html[data-density='compact']) .sidebar.rail {
		--rail-pill: 30px;
		--rail-gap: 1px;
	}
	:global(html[data-density='confort']) .sidebar.rail {
		--rail-pill: 36px;
		--rail-gap: 4px;
	}
	.sidebar.rail nav {
		gap: var(--rail-gap);
		scrollbar-width: none;
	}
	.rail-link {
		flex-shrink: 0;
		justify-content: center;
		width: var(--rail-pill);
		height: var(--rail-pill);
		margin-inline: auto;
		border-radius: 10px;
	}
	.rail-named .rail-link {
		flex-direction: column;
		gap: 2px;
		width: 100%;
		height: auto;
		padding: 4px 2px 3px;
	}
	.rail-name {
		max-width: 100%;
		overflow: hidden;
		font-size: 9.5px;
		line-height: 1.1;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.rail-bar {
		position: absolute;
		top: 50%;
		left: calc((100% - var(--rail-w) + 1px) / 2);
		width: 3px;
		height: 18px;
		border-radius: 0 3px 3px 0;
		background-color: var(--accent);
	}

	/* Highlight gliding between links on a page change, under the links' text */
	:global(.nav-glide) {
		position: absolute;
		pointer-events: none;
	}

	/* Active indicators: signature editorial easing */
	.side-indicator {
		transition: transform 300ms var(--ease-signature, cubic-bezier(1, 0, 0.3, 0.93));
	}

	.tab-indicator {
		transition: transform 300ms var(--ease-signature, cubic-bezier(1, 0, 0.3, 0.93));
		transform-origin: center;
	}

	/* iOS safe area under the tab bar */
	.tabbar {
		padding-bottom: env(safe-area-inset-bottom, 0px);
	}

	/* Group headings: quiet, they only order the list */
	.nav-group {
		opacity: 0.75;
	}

	/* Envelopes card: spent share of the month's envelopes */
	.card-gauge {
		height: 3px;
		border-radius: 9999px;
		background-color: var(--hairline);
		overflow: hidden;
	}
	.card-gauge span {
		display: block;
		height: 100%;
		border-radius: inherit;
		background-color: var(--accent);
		transition: width 400ms ease;
	}

	/* Card switch: the new figure fades in */
	.card-body {
		animation: card-in 180ms ease backwards;
	}
	@keyframes card-in {
		from {
			opacity: 0;
		}
	}

	/* Second line of a pinned view: its period and live total */
	.view-sub {
		font-size: 11px;
		color: var(--text-3);
	}

	/* Peek of a link, beside the sidebar: appears on a resting hover */
	.side-peek {
		pointer-events: none;
		box-shadow: 0 8px 24px color-mix(in srgb, var(--text) 12%, transparent);
		animation: peek-in 120ms ease-out backwards;
	}
	@keyframes peek-in {
		from {
			opacity: 0;
			transform: translateX(-4px);
		}
	}

	/* Tooltip beside the sidebar: one bubble that glides from item to item */
	.side-tip {
		position: fixed;
		z-index: 45;
		max-width: 260px;
		padding: 6px 9px;
		border: 1px solid var(--hairline);
		border-radius: 9px;
		background-color: var(--surface);
		box-shadow: 0 6px 18px color-mix(in srgb, var(--text) 13%, transparent);
		font-size: 12px;
		line-height: 1.35;
		pointer-events: none;
		transform: translateY(-50%);
		transition: top 160ms cubic-bezier(0.2, 0.8, 0.2, 1);
		animation: tip-in 120ms ease-out backwards;
	}
	.side-tip::before {
		content: '';
		position: absolute;
		top: 50%;
		left: -5px;
		width: 8px;
		height: 8px;
		border-bottom: 1px solid var(--hairline);
		border-left: 1px solid var(--hairline);
		background-color: var(--surface);
		transform: translateY(-50%) rotate(45deg);
	}
	.side-tip-label {
		font-weight: 500;
		color: var(--text);
		white-space: nowrap;
	}
	.side-tip-or {
		font-size: 10px;
		color: var(--text-3);
	}
	.side-tip-detail {
		display: flex;
		align-items: baseline;
		gap: 6px;
		margin-top: 2px;
		font-size: 11px;
		color: var(--text-secondary);
	}
	.side-tip-dot {
		flex-shrink: 0;
		width: 6px;
		height: 6px;
		border-radius: 999px;
		transform: translateY(-1px);
	}
	@keyframes tip-in {
		from {
			opacity: 0;
			translate: -4px 0;
		}
	}

	/* « Nouveau » dot (#242): a hollow accent ring, quieter than an attention badge */
	.fresh-dot {
		box-shadow: inset 0 0 0 1.5px var(--accent);
	}
	/* Collapsed badge dot: ringed with the sidebar background so it reads on the icon */
	.badge-dot {
		box-shadow: 0 0 0 2px var(--bg);
	}
	.badge-dot.fresh-dot {
		background-color: var(--bg);
		box-shadow: inset 0 0 0 1.5px var(--accent), 0 0 0 2px var(--bg);
	}

	@media (prefers-reduced-motion: reduce) {
		.card-body,
		.side-tip {
			animation: none;
			transition: none;
		}
	}

	/* Discreet kbd (shortcuts) */

	/* 'Plus' popover: 150 ms entrance (fade + slight rise) */
	.plus-popover {
		animation: plus-pop-in 150ms cubic-bezier(0.2, 0.6, 0.2, 1) backwards;
	}

	@keyframes plus-pop-in {
		from {
			opacity: 0;
			transform: translateY(4px);
		}
		to {
			opacity: 1;
			transform: translateY(0);
		}
	}
</style>
