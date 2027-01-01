<script lang="ts">
	import { applyAccent } from '$lib/accent.svelte';
	import BalanceStrip from '$lib/components/BalanceStrip.svelte';
	import { syncRefundCategories } from '$lib/refunds.svelte';
	import QuickEntryDialog from '$lib/components/QuickEntryDialog.svelte';
	import Calculator from '$lib/components/Calculator.svelte';
	import { amountFieldOf, openCalculator, toggleCalculator } from '$lib/calculator.svelte';
	import { loadInterepargne } from '$lib/interepargne.svelte';
	import { onMount, untrack } from 'svelte';
	import { watchMiele } from '$lib/miele.svelte';
	import { watchMaison } from '$lib/maison.svelte';
	import { installUndo, redo, undo } from '$lib/undo.svelte';
	import { installGlobalTip } from '$lib/globalTip';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import TopBar from '$lib/components/TopBar.svelte';
	import Contents from '$lib/components/Contents.svelte';
	import CommandPalette from '$lib/components/CommandPalette.svelte';
	import ShortcutsDialog from '$lib/components/ShortcutsDialog.svelte';
	import AutoBackupDialog from '$lib/components/AutoBackupDialog.svelte';
	import SettingsPanel from '$lib/components/SettingsPanel.svelte';
	import ChangelogPanel from '$lib/components/ChangelogPanel.svelte';
	import TestBanner from '$lib/components/TestBanner.svelte';
	import DiskBanner from '$lib/components/DiskBanner.svelte';
	import AiOrganizeDialog from '$lib/components/AiOrganizeDialog.svelte';
	import { wireAiOrganize } from '$lib/aiOrganize.svelte';
	import ImportPanel from '$lib/components/ImportPanel.svelte';
	import ModuleOptionsPanel from '$lib/components/ModuleOptionsPanel.svelte';
	import ModulesMenu from '$lib/components/ModulesMenu.svelte';
	import ModuleDisabled from '$lib/components/ModuleDisabled.svelte';
	import { moduleOfRoute } from '$lib/modules';
	import { isRouteEnabled } from '$lib/modules.svelte';
	import { initAutoBackup, autoBackupState } from '$lib/autoBackup.svelte';
	import { startAutoRefresh } from '$lib/autoRefresh.svelte';
	import KrakenConfig from '$lib/components/KrakenConfig.svelte';
	import Dashboard from './pages/Dashboard.svelte';
	import Budget from './pages/Budget.svelte';
	import Transactions from './pages/Transactions.svelte';
	import { layoutState, applyDensity } from '$lib/layout.svelte';
	applyDensity();
	import RulePrompt from '$lib/components/RulePrompt.svelte';
	import TransferReviewDialog from '$lib/components/TransferReviewDialog.svelte';
	import ImportReviewDialog from '$lib/components/ImportReviewDialog.svelte';
	import LuccaDraftDialog from '$lib/components/LuccaDraftDialog.svelte';
	import BankDialog from '$lib/components/BankDialog.svelte';
	import ConnectorDialog from '$lib/components/ConnectorDialog.svelte';
	import SplitDialog from '$lib/components/SplitDialog.svelte';
	import { splitState } from '$lib/splits.svelte';
	import { connectorUi } from '$lib/connectors.svelte';
	import { bankUi } from '$lib/bank.svelte';
	import { refreshAlmaPlanned } from '$lib/alma.svelte';
	import DocViewer from '$lib/components/DocViewer.svelte';
	import { luccaDraftUi } from '$lib/lucca.svelte';
	import { docView } from '$lib/docViewer.svelte';
	import RulesPanel from '$lib/components/RulesPanel.svelte';
	import { currentImport, waitingImports } from '$lib/importReview.svelte';
	import { transferState, reviewTransfers } from '$lib/transfers.svelte';
	import { syncLoans } from '$lib/loans.svelte';
	import { startInfoPortageSync } from '$lib/infoportage.svelte';
	import type { Component } from 'svelte';
	import { recordVisit } from '$lib/navUsage';
	import { route, navigate, returnToPrevious, initRouter, setRoutePreloader, type RoutePath } from '$lib/router.svelte';
	import { initTheme, applyTheme, themeMeta, type Theme } from '$lib/theme';
	import { applyCategoryPalette } from '$lib/categories.svelte';
	import { initDesign, applyDesign, isInstrument, isMagazine, isMap, type Design } from '$lib/design';
	import Canvas from '$lib/components/Canvas.svelte';
	import { initTransactions, settleDueInstalments, txState } from '$lib/store.svelte';
	import { todayIso } from '$lib/forecast';
	import '$lib/vacations.svelte'; // hooks the 'Vacances' reclassification into categorize()
	import '$lib/amazon.svelte'; // hooks the subcategory derived from Amazon orders
	import '$lib/linky.svelte'; // hooks the gas contract of an invoiced energy supplier
	import '$lib/incomeTax.svelte'; // hooks the year's tax estimate into the portage alert and provision
	import { initKraken } from '$lib/wealth.svelte';
	import { uiState, showToast, togglePrivacy, sidebarWidth } from '$lib/ui.svelte';
	import { PREF_KEYS } from '$lib/prefs';
	import { initWeather } from '$lib/weather.svelte';
	import Toast from '$lib/components/Toast.svelte';
	import ContextMenu from '$lib/components/ContextMenu.svelte';

	/** Root: sidebar layout + custom router outlet, Cmd+K palette, Kraken modal. */

	let theme = $state<Theme>(initTheme());
	/** The category colours follow the theme (categories.svelte.ts), with no remount. */
	$effect.pre(() => applyCategoryPalette(themeMeta(theme).mode));
	/** Editorial look or an alternative design (Réglages › Apparence › Design); applied after the theme, which it overrides. */
	let design = $state<Design>('editorial');
	/** Carte: the canvas is the whole shell (plane and pages), without the desktop sidebar. */
	const canvasActive = $derived(isMap(design));

	/**
	 * Secondary pages in separate chunks (main bundle: home, budget, transactions): imported when a
	 * link to them is hovered or focused, or at the latest when they are opened (the router waits a
	 * moment for them), then kept in memory.
	 */
	const lazyPages: Partial<Record<RoutePath, () => Promise<{ default: Component }>>> = {
		'/rapport': () => import('./pages/Report.svelte'),
		'/ia': () => import('./pages/AiAnalysis.svelte'),
		'/portage': () => import('./pages/Portage.svelte'),
		'/avantages': () => import('./pages/Benefits.svelte'),
		'/cra': () => import('./pages/Cra.svelte'),
		'/envies': () => import('./pages/Wishes.svelte'),
		'/sante': () => import('./pages/Health.svelte'),
		'/voiture': () => import('./pages/Car.svelte'),
		'/energie': () => import('./pages/Energy.svelte'),
		'/maison': () => import('./pages/House.svelte'),
		'/historique': () => import('./pages/History.svelte'),
		'/simulateur': () => import('./pages/Simulator.svelte'),
		'/echeancier': () => import('./pages/Schedule.svelte'),
		'/impot': () => import('./pages/IncomeTax.svelte'),
		'/bilan': () => import('./pages/Review.svelte'),
		'/patrimoine': () => import('./pages/Wealth.svelte'),
		'/crypto': () => import('./pages/Crypto.svelte'),
		'/analyse': () => import('./pages/Analysis.svelte'),
		'/trier': () => import('./pages/Triage.svelte')
	};
	let loadedPages = $state<Partial<Record<RoutePath, Component>>>({});
	const loadingPages = new Map<RoutePath, Promise<void>>();

	/** Code of a lazy page of an active module, imported once; undefined when there is nothing to wait for. */
	function loadPage(path: RoutePath): Promise<void> | undefined {
		const loader = lazyPages[path];
		if (!loader || !isRouteEnabled(path) || untrack(() => loadedPages[path])) return undefined;
		let pending = loadingPages.get(path);
		if (!pending) {
			pending = loader().then((m) => {
				loadedPages = { ...loadedPages, [path]: m.default };
			});
			pending.catch(() => loadingPages.delete(path));
			loadingPages.set(path, pending);
		}
		return pending;
	}
	setRoutePreloader(loadPage);
	$effect(() => {
		void loadPage(route.path);
	});
	const LazyPage = $derived(loadedPages[route.path] ?? null);

	/** Page component of a route for the Carte canvas: the main-bundle pages at once, a lazy page once its code is in (loaded on demand). */
	function pageOf(path: RoutePath): Component | null {
		if (path === '/') return Dashboard;
		if (path === '/budget') return Budget;
		if (path === '/transactions') return Transactions;
		void loadPage(path);
		return loadedPages[path] ?? null;
	}

	/** 'G' then D/B/T/P sequence (go to…), ignored in editable fields and for switched-off modules. */
	let pendingG = 0;

	/**
	 * Global shortcuts: Cmd/Ctrl+K toggles the palette (even inside an input); Cmd/Ctrl+, toggles
	 * Settings but never on top of another dialog (only the palette gives way); '?' toggles the
	 * shortcuts cheat sheet and Escape closes it; '+' opens the quick expense entry; '=' toggles the
	 * calculator, over a dialog too, and from an amount field opens it tied to that field (Alt+= opens
	 * it from any other field).
	 */
	function onGlobalKeydown(e: KeyboardEvent) {
		if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
			e.preventDefault();
			uiState.paletteOpen = !uiState.paletteOpen;
			return;
		}
		if ((e.metaKey || e.ctrlKey) && e.key === ',') {
			e.preventDefault();
			if (uiState.settingsOpen) uiState.settingsOpen = false;
			else if (uiState.paletteOpen) {
				uiState.paletteOpen = false;
				uiState.settingsOpen = true;
			} else if (!uiState.krakenModalOpen && uiState.dialogDepth === 0) uiState.settingsOpen = true;
			return;
		}
		const target = e.target as HTMLElement | null;
		const editable = target?.closest('input, textarea, select, [contenteditable="true"]');
		if (e.key === '=' && !e.ctrlKey && !e.metaKey && !uiState.paletteOpen) {
			const field = amountFieldOf(target);
			if (field || !editable || e.altKey) {
				e.preventDefault();
				if (field) openCalculator(field);
				else toggleCalculator();
				return;
			}
		}
		if (uiState.paletteOpen || uiState.krakenModalOpen || uiState.dialogDepth > 0) return;
		if (editable) return;

		if ((e.metaKey || e.ctrlKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
			e.preventDefault();
			const redoing = e.key.toLowerCase() === 'y' || e.shiftKey;
			const result = redoing ? redo() : undo();
			if (!result) showToast(redoing ? 'Rien à refaire' : 'Rien à annuler');
			else if ('refused' in result) showToast(`Cette action ne s’annule pas avec Ctrl+Z (elle a aussi changé : ${result.refused})`);
			else if (redoing) showToast(`Refait : ${result.done}`, 'Annuler', () => undo());
			else showToast(`Annulé : ${result.done}`, 'Refaire', () => redo());
			return;
		}

		const fullscreenBlock = document.querySelector('.block-fullscreen') !== null;
		if (e.key === '+' && !fullscreenBlock) {
			e.preventDefault();
			uiState.quickEntryOpen = true;
			return;
		}
		if (/^[0-9]$/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey && route.path !== '/trier' && !fullscreenBlock) {
			e.preventDefault();
			uiState.quickEntryText = e.key;
			uiState.quickEntryOpen = true;
			return;
		}
		if (e.key === 'h' || e.key === 'H') {
			e.preventDefault();
			togglePrivacy();
			return;
		}
		if (e.key === '?') {
			e.preventDefault();
			uiState.shortcutsOpen = !uiState.shortcutsOpen;
			return;
		}
		if (uiState.shortcutsOpen) {
			if (e.key === 'Escape') uiState.shortcutsOpen = false;
			return;
		}
		if (e.key === 'Escape' && isMap(design) && route.path !== '/' && !uiState.settingsOpen && !uiState.changelogOpen && !uiState.importPanelOpen && !fullscreenBlock) {
			navigate('/');
			return;
		}

		const now = Date.now();
		if (e.key === 'g' && route.path !== '/trier') {
			if (e.repeat) return;
			const second = now - pendingG <= 900;
			pendingG = second ? 0 : now;
			if (second) returnToPrevious(isRouteEnabled);
			return;
		}
		if (now - pendingG > 900) {
			if (e.metaKey || e.ctrlKey || e.altKey) return;
			if (e.key === '/') {
				e.preventDefault();
				uiState.paletteOpen = true;
			} else if (e.key === 'i' || e.key === 'I') {
				e.preventDefault();
				uiState.importPanelOpen = true;
			} else if ((e.key === 's' || e.key === 'S') && route.path !== '/trier') {
				e.preventDefault();
				uiState.settingsOpen = !uiState.settingsOpen;
			}
			return;
		}
		const goTo: Record<string, RoutePath> = { d: '/', b: '/budget', a: '/analyse', i: '/trier', t: '/transactions', p: '/patrimoine', c: '/crypto', r: '/rapport', j: '/ia', o: '/portage', k: '/avantages', u: '/cra', l: '/envies', s: '/sante', v: '/voiture', n: '/energie', m: '/maison', y: '/historique', w: '/simulateur', e: '/echeancier', f: '/impot', q: '/bilan' };
		const to = goTo[e.key];
		if (to && isRouteEnabled(to)) {
			pendingG = 0;
			navigate(to);
		}
	}

	/** Refund credits are moved into their expense's category once they are matched (net expense in the budget). */
	$effect(() => {
		if (txState.loaded) syncRefundCategories();
	});

	/** Instalments of a payment in several times whose date is reached: paired with the bank debit, or counted. */
	$effect(() => {
		if (txState.loaded) settleDueInstalments(todayIso());
	});

	/** Alma purchases found in the statements (#308): their instalments left, planned. */
	$effect(() => {
		if (txState.loaded) refreshAlmaPlanned();
	});

	/** Display preferences: a change in another tab never threatens data. */

	/**
	 * Another tab open on the app: each tab rewrites its full in-memory copy and the last writer wins,
	 * so warn as soon as another tab changes the data, with a one-click reload.
	 */
	function onStorage(e: StorageEvent) {
		if (e.storageArea !== localStorage) return;
		if (e.key !== null && (!e.key.startsWith('budget:') || PREF_KEYS.has(e.key))) return;
		showToast('Vos données ont été modifiées dans un autre onglet : rechargez avant de continuer ici.', 'Recharger', () => location.reload());
	}

	// Auto-backup failure: toast (once per distinct error), on top of the amber dot
	let lastBackupError = '';
	$effect(() => {
		const err = autoBackupState.error;
		if (!err || err === lastBackupError || !autoBackupState.enabled) return;
		lastBackupError = err;
		showToast(`Sauvegarde automatique en échec : ${err}`, 'Voir', () => (uiState.backupDialogOpen = true));
	});

	/**
	 * On mount: apply the stored theme without persisting it (no preference = Porcelaine); load
	 * transactions, then sync tracked loans, review internal transfers (dialog once per detection
	 * batch) and refresh vehicle valuations older than 30 days in the background (IA relay); resume
	 * the encrypted auto-backup when configured.
	 */
	$effect(() => recordVisit(route.path, todayIso().slice(0, 7)));
	onMount(() => watchMiele());
	onMount(() => watchMaison(() => isRouteEnabled('/maison')));
	onMount(installGlobalTip);
	onMount(() => (isRouteEnabled('/portage') ? startInfoPortageSync() : undefined));
	onMount(startAutoRefresh);

	onMount(() => {
		installUndo();
		applyTheme(theme, false);
		applyAccent();
		design = initDesign();
		applyDesign(design, false);
		void initTransactions().then(() => {
			syncLoans();
			reviewTransfers();
		});
		initKraken();
		void loadInterepargne();
		initWeather();
		wireAiOrganize();
		void initAutoBackup();
		window.addEventListener('keydown', onGlobalKeydown);
		window.addEventListener('storage', onStorage);
		const cleanupRouter = initRouter();
		return () => {
			window.removeEventListener('keydown', onGlobalKeydown);
			window.removeEventListener('storage', onStorage);
			cleanupRouter();
		};
	});

	function selectTheme(t: Theme) {
		theme = t;
		applyTheme(t);
		applyAccent();
		applyDesign(design, false);
	}

	function selectDesign(d: Design) {
		design = d;
		applyTheme(theme, false);
		applyAccent();
		applyDesign(d);
	}

	const titles: Record<string, string> = {
		'/': 'Budget — Accueil',
		'/budget': 'Budget — Suivi par catégorie',
		'/analyse': 'Budget — Analyse',
		'/trier': 'Budget — À traiter',
		'/transactions': 'Budget — Transactions',
		'/patrimoine': 'Budget — Patrimoine',
		'/crypto': 'Budget — Crypto',
		'/rapport': 'Budget — Rapport mensuel',
		'/ia': 'Budget — Analyse IA',
		'/portage': 'Budget — Portage',
		'/avantages': 'Budget — Avantages',
		'/cra': 'Budget — CRA',
		'/envies': 'Budget — Envies',
		'/sante': 'Budget — Santé',
		'/voiture': 'Budget — Voiture',
		'/energie': 'Budget — Énergie',
		'/maison': 'Budget — Maison',
		'/historique': 'Budget — Historique des données',
		'/simulateur': 'Budget — Simulateur',
		'/echeancier': 'Budget — Échéancier',
		'/impot': 'Budget — Impôt sur le revenu',
		'/bilan': 'Budget — Bilan'
	};

	// Tab title synced with the route
	$effect(() => {
		document.title = titles[route.path] ?? titles['/']!;
	});
</script>

<div class="min-h-screen" class:map-shell={canvasActive} style="--sidebar-w: {sidebarWidth()}px;">
	<Sidebar />
	{#if isInstrument(design)}<TopBar />{:else if isMagazine(design)}<Contents />{/if}
	{#if canvasActive}
		<Canvas {pageOf} />
	{:else}
	<!-- Content area: offset by the sidebar on desktop, bottom padding for the mobile tab bar -->
	<main class="app-main min-w-0 pb-24 lg:pb-0">
		<div class={layoutState.wide ? 'px-3 py-3 sm:px-4 lg:px-5 lg:py-4' : 'mx-auto max-w-[1280px] px-4 py-4 sm:px-6 lg:px-14 lg:py-7 xl:px-20'}>
			<TestBanner />
			<DiskBanner />
			{#if !isInstrument(design)}<BalanceStrip />{/if}
			<!-- A render error (unexpected data) no longer takes the whole app down: message + retry -->
			<svelte:boundary onerror={(e) => console.error(e)}>
			{#key route.visit}
			{#if !isRouteEnabled(route.path)}
				<ModuleDisabled module={moduleOfRoute(route.path)!} />
			{:else if route.path === '/budget'}
				<Budget />
			{:else if route.path === '/transactions'}
				<Transactions />
			{:else if lazyPages[route.path]}
				{#if LazyPage}
					<LazyPage />
				{/if}
			{:else}
				<Dashboard />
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
	{/if}
	<CommandPalette onSelectTheme={selectTheme} />
	<ShortcutsDialog />
	<QuickEntryDialog />
	<Calculator />
	<AutoBackupDialog />
	<SettingsPanel {theme} onSelectTheme={selectTheme} {design} onSelectDesign={selectDesign} />
	<ChangelogPanel />
	<AiOrganizeDialog />
	<ImportPanel />
	<RulesPanel />
	<ModuleOptionsPanel />
	<ModulesMenu />
	<KrakenConfig />
	<RulePrompt />
	{#if currentImport()}
		{@const pending = currentImport()!}
		{#key pending.id}
			<ImportReviewDialog {pending} waiting={waitingImports()} />
		{/key}
	{:else if transferState.reviewOpen}
		<TransferReviewDialog />
	{/if}
	{#if luccaDraftUi.open}<LuccaDraftDialog />{/if}
	{#if bankUi.open}<BankDialog />{/if}
	{#if connectorUi.open}<ConnectorDialog />{/if}
	{#if splitState.editing}<SplitDialog tx={splitState.editing} />{/if}
	{#if docView.open}<DocViewer />{/if}
	<ContextMenu />
	<Toast />
	<!-- Global grain texture (SVG feTurbulence, non-interactive) -->
	<div class="grain" aria-hidden="true"></div>
</div>
