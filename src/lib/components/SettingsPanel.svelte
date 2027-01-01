<script lang="ts">
	import { ACCENTS, accentState, setAccent } from '$lib/accent.svelte';
	import AccountCards from './AccountCards.svelte';
	import AutoRefreshSettings from './AutoRefreshSettings.svelte';
	import { bankState, openBankDialog, sessionValid } from '$lib/bank.svelte';
	import { CONNECTORS, connectorUi, isConnected, openConnector } from '$lib/connectors.svelte';
	import { DEFAULT_ZOOM, ZOOMS, setZoom, stepZoom, zoomState } from '$lib/zoom.svelte';
	import { uiState, showToast, showSuccess, toggleAccountBadges, toggleBalanceStrip, toggleBrandLogos, toggleCompactRows, setSidebarMode, sidebarMode, OWN_SETTINGS_PAGES, SIDEBAR_MODE_LABELS, type SidebarMode } from '$lib/ui.svelte';
	import { navigate, route, type RoutePath } from '$lib/router.svelte';
	import { THEMES, type Theme } from '$lib/theme';
	import { DESIGNS, hasOwnPalette, type Design } from '$lib/design';
	import { layoutState, toggleWide, resetLayout, resetPage, setDensity, DENSITY_LABELS, type Density } from '$lib/layout.svelte';
	import { downloadBackup, pickAndRestore } from '$lib/backup';
	import { autoBackupState, pickAndRestoreEncrypted } from '$lib/autoBackup.svelte';
	import { diskState } from '$lib/diskStorage';
	import { hasGrdfCredentials, hasLinkyToken, linkyState } from '$lib/linky.svelte';
	import { mieleState } from '$lib/miele.svelte';
	import { maisonState } from '$lib/maison.svelte';
	import { NAV_LINKS } from '$lib/sidebarNav';
	import { tick, untrack } from 'svelte';
	import { placeLabel } from '$lib/weather';
	import { weatherState } from '$lib/weather.svelte';
	import SidePanel from './SidePanel.svelte';
	import { monthKeysState, setMonthKeys } from '$lib/monthKeys.svelte';
	import { DEFAULT_MONTH_KEYS, isDefaultMonthKeys, keyLabel, rebind, type MonthKeys } from '$lib/monthKeys';
	import Switch from './Switch.svelte';
	import WeatherSettings from './WeatherSettings.svelte';
	import { ESSENTIAL_PAGES, MODULES, moduleOfRoute, type ModuleId } from '$lib/modules';
	import { modulesState, setModuleActive } from '$lib/modules.svelte';
	import { detectedPay, periodPrefs, setPayDay, setPeriodMode } from '$lib/period.svelte';

	/**
	 * Settings panel (« Réglages »), opened from the sidebar gear, the mobile 'Plus' menu, Ctrl+, or the
	 * palette, in the right-hand panel like a module's « ⚙ »: the page stays visible, so every choice
	 * shows at once, with no 'Validate' button. A search field filters every row as you type; « Cette
	 * page » comes first (the page's own ⚙ and its layout reset), then appearance, the connections board
	 * (each service's state and the place where it is set, then the automatic updates), modules, data and help. Details live in
	 * tooltips so the panel reads at a glance.
	 */
	let { theme, onSelectTheme, design, onSelectDesign }: { theme: Theme; onSelectTheme: (t: Theme) => void; design: Design; onSelectDesign: (d: Design) => void } = $props();

	const DENSITIES: Density[] = ['compact', 'normal', 'confort'];
	const SIDEBAR_MODES: SidebarMode[] = ['full', 'icons', 'labels'];

	const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
	const mod = isMac ? '⌘' : 'Ctrl';

	let query = $state('');
	let search = $state<HTMLInputElement | null>(null);

	/** Case and accents ignored: « energie » finds « Énergie ». */
	const fold = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	const words = $derived(fold(query).split(/\s+/).filter(Boolean));
	/** Does a row whose words are `keys` match the search? Every typed word must appear. */
	const hit = (keys: string) => words.every((w) => fold(keys).includes(w));

	const ROWS = {
		design: 'Design éditorial instrument carbone craie barre du haut magazine sommaire papier carte plan zoom',
		theme: `Thème couleurs sombre clair nuit ${THEMES.map((t) => t.label).join(' ')}`,
		density: 'Densité compacte normale confortable espace marges taille du texte',
		zoom: 'Zoom agrandir réduire taille police texte tout écran pourcentage loupe',
		sidebar: 'Barre latérale menu icônes noms replier',
		wide: 'Pleine largeur marges graphes',
		rows: 'Lignes compactes listes',
		logos: 'Logos des marques icônes catégorie',
		account: 'Compte sur chaque ligne badge transactions',
		strip: 'Bandeau du solde en haut des pages paie budget restant',
		layout: 'Réinitialiser la disposition des blocs tuiles',
		period: 'Budget période mois de paie à paie jour de paie calendrier civil',
		refresh: 'Mise à jour automatique actualiser rafraîchir relire synchroniser 30 minutes notifications alertes banque connexion',
		auto: 'Sauvegarde automatique chiffrée dossier',
		export: 'Export JSON télécharger sauvegarde',
		restore: 'Restaurer fichier sauvegarde',
		history: 'Historique points de restauration revenir',
		help: 'Aide raccourcis clavier palette',
		keys: 'Clavier touches raccourci mois précédent suivant flèches gauche droite'
	};
	const APPEARANCE = [ROWS.design, ROWS.theme, ROWS.density, ROWS.zoom, ROWS.sidebar, ROWS.wide, ROWS.rows, ROWS.logos, ROWS.account, ROWS.strip, ROWS.layout];
	const DATA = [ROWS.auto, ROWS.export, ROWS.restore, ROWS.history];
	const BUDGET_ROWS = [ROWS.period];

	/** The side whose key is being recorded (Réglages › Clavier); the next key pressed becomes it. */
	let recordSide = $state<keyof MonthKeys | null>(null);
	let keyError = $state('');
	function record(side: keyof MonthKeys) {
		recordSide = recordSide === side ? null : side;
		monthKeysState.recording = recordSide !== null;
		keyError = '';
	}
	function onRecordKey(e: KeyboardEvent) {
		if (!recordSide) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.key === 'Escape') return record(recordSide);
		if (['Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock'].includes(e.key)) return;
		if (e.ctrlKey || e.metaKey || e.altKey) {
			keyError = 'Une seule touche, sans Ctrl, Alt ni ⌘.';
			return;
		}
		const next = rebind(monthKeysState.keys, recordSide, e.key);
		if (!next) {
			keyError = `« ${keyLabel(e.key)} » sert déjà à autre chose : prends une flèche, Page ↑/↓ ou une autre touche.`;
			return;
		}
		setMonthKeys(next);
		record(recordSide);
	}
	$effect(() => () => {
		monthKeysState.recording = false;
	});

	function close() {
		uiState.settingsOpen = false;
		uiState.settingsSection = null;
	}

	/** Switches a module from Settings › Modules, with an undo toast; leaves the page of a module just removed. */
	function switchModule(id: ModuleId, on: boolean) {
		const message = setModuleActive(id, on);
		if (!on && route.path === MODULES.find((m) => m.id === id)?.route) navigate('/');
		showToast(message, 'Annuler', () => setModuleActive(id, !on));
	}

	const sections: Record<string, HTMLElement | null> = $state({ page: null, appearance: null, budget: null, connections: null, modules: null, data: null, help: null });
	const JUMPS = [
		{ id: 'appearance', label: 'Apparence' },
		{ id: 'budget', label: 'Budget' },
		{ id: 'connections', label: 'Connexions' },
		{ id: 'modules', label: 'Modules' },
		{ id: 'data', label: 'Données' },
		{ id: 'help', label: 'Aide' }
	] as const;

	/**
	 * Changing page closes the settings, like a module's « ⚙ » panel, and drops a ⚙ request meant for
	 * another page (a navigation that never reached it).
	 */
	$effect(() => {
		const path = route.path;
		untrack(() => {
			if (uiState.settingsOpen) close();
			if (uiState.pageSettingsFor && uiState.pageSettingsFor !== path) uiState.pageSettingsFor = null;
		});
	});

	/** A module's « ⚙ » panel opening on the same right edge closes the settings. */
	$effect(() => {
		if (!uiState.moduleOptions) return;
		untrack(() => {
			if (uiState.settingsOpen) close();
		});
	});

	/** Kraken keys flag, read again at each opening (the keyring flag is not reactive). */
	let krakenOn = $state(diskState.secrets.kraken);

	/**
	 * Each opening starts with an empty search and the Kraken flag read again; on a wide screen the
	 * cursor goes to the search field (typing filters at once; never on a phone, the keyboard would
	 * cover the panel).
	 */
	$effect(() => {
		if (!uiState.settingsOpen) return;
		untrack(() => {
			query = '';
			krakenOn = diskState.secrets.kraken;
		});
		if (uiState.settingsSection || !window.matchMedia('(min-width: 1024px)').matches) return;
		void tick().then(() => search?.focus({ preventScroll: true }));
	});

	/** Opened from « Tous les réglages des modules… »: scrolls to the Modules section. */
	$effect(() => {
		if (!uiState.settingsOpen || uiState.settingsSection !== 'modules') return;
		void tick().then(() => sections.modules?.scrollIntoView({ block: 'start' }));
	});

	/** Opens a dialog instead of the settings (never two stacked backdrops on a narrow screen). */
	function openInstead(open: () => void) {
		close();
		open();
	}

	/** Goes to a page and opens its own « ⚙ » (Énergie, Maison) or its module options. */
	function openPageSettings(path: RoutePath) {
		close();
		const module = moduleOfRoute(path);
		if (route.path === path && module && !OWN_SETTINGS_PAGES.has(path)) {
			uiState.moduleOptions = module;
			return;
		}
		uiState.pageSettingsFor = path;
		if (route.path !== path) navigate(path);
	}

	function exportJson() {
		const r = downloadBackup();
		showSuccess(`Sauvegarde ${r.fileName} : ${r.keys} enregistrement${r.keys > 1 ? 's' : ''}, ${Math.round(r.bytes / 1024)} Ko (sans les clés API)`);
	}

	/** Auto-backup status in one line, with the colour of its dot. */
	const autoStatus = $derived.by((): { text: string; color: string } => {
		if (!autoBackupState.supported) return { text: 'Indisponible dans ce navigateur', color: 'var(--text-3)' };
		if (!autoBackupState.enabled) return { text: 'Désactivée', color: 'var(--text-3)' };
		if (autoBackupState.error) return { text: `En erreur : ${autoBackupState.error}`, color: 'var(--amber)' };
		if (autoBackupState.permission !== 'granted') return { text: 'En pause : « Configurer » pour la reprendre', color: 'var(--amber)' };
		const last = autoBackupState.lastAt
			? ` · ${new Date(autoBackupState.lastAt).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
			: '';
		return { text: `Active${last}`, color: 'var(--accent)' };
	});

	const pageLink = $derived(NAV_LINKS.find((l) => l.href === route.path) ?? null);
	const pageModule = $derived(moduleOfRoute(route.path));
	const pageHasPanel = $derived(OWN_SETTINGS_PAGES.has(route.path) || !!pageModule);
	const showPage = $derived(!!pageLink && (pageHasPanel || !!layoutState.currentPage) && hit(`Cette page ${pageLink.label} réglages disposition`));

	type State = 'on' | 'off' | 'warn';
	interface Connection {
		id: string;
		label: string;
		what: string;
		state: State;
		open: () => void;
	}

	const active = (id: ModuleId) => modulesState.active.includes(id);

	/** Set up, then failing or working: a service never set up reads « À relier » whatever its last error. */
	const stateOf = (configured: boolean, failing: unknown): State => (!configured ? 'off' : failing ? 'warn' : 'on');

	/** Every service the app talks to (Kraken always, the others with their module): whether it is set up, and where. */
	const connectionList = $derived.by((): Connection[] => {
		const list: Connection[] = [
			{
				id: 'kraken',
				label: 'Kraken',
				what: 'Clés API en lecture seule, rangées dans le trousseau du système',
				state: krakenOn ? 'on' : 'off',
				open: () =>
					openInstead(() => {
						uiState.krakenModalOpen = true;
						if (active('patrimoine')) navigate('/patrimoine');
					})
			}
		];
		for (const s of bankState.sessions) list.push({ id: `bank-${s.aspsp}`, label: s.aspsp.replace(/\s+Banque$/i, ''), what: `Banque connectée (DSP2) · ${s.accounts.length} compte${s.accounts.length > 1 ? 's' : ''}`, state: sessionValid(s) ? 'on' : 'warn', open: () => openInstead(() => { uiState.importPanelOpen = true; openBankDialog('bank', s.aspsp); }) });
		if (active('portage')) for (const c of CONNECTORS) list.push({ id: c.id, label: c.name, what: c.brings, state: isConnected(c.id) ? (connectorUi.results[c.id]?.state === 'error' ? 'warn' : 'on') : 'off', open: () => openInstead(() => openConnector(c.id)) });
		if (active('energie')) {
			list.push({ id: 'enedis', label: 'Enedis', what: 'Compteur Linky : courbe et index d’électricité', state: stateOf(hasLinkyToken(), linkyState.failure), open: () => openPageSettings('/energie') });
			list.push({ id: 'grdf', label: 'GRDF', what: 'Compteur Gazpar : gaz par jour', state: stateOf(hasGrdfCredentials(), linkyState.gasFailure), open: () => openPageSettings('/energie') });
			list.push({ id: 'miele', label: 'Miele', what: 'Lave-linge et sèche-linge : état et cycles', state: stateOf(mieleState.connected, false), open: () => openPageSettings('/energie') });
		}
		if (active('maison')) {
			list.push({ id: 'switchbot', label: 'SwitchBot', what: 'Température et humidité par pièce', state: stateOf(maisonState.switchbot, maisonState.error), open: () => openPageSettings('/maison') });
			list.push({ id: 'meross', label: 'Meross', what: 'Prises connectées et déshumidificateur', state: stateOf(maisonState.meross, maisonState.merossError), open: () => openPageSettings('/maison') });
			list.push({ id: 'hue', label: 'Philips Hue', what: 'Lumières et thermomètres des détecteurs', state: stateOf(maisonState.hue, maisonState.hueError), open: () => openPageSettings('/maison') });
		}
		return list;
	});

	const STATE_TEXT: Record<State, string> = { on: 'Relié', off: 'À relier', warn: 'À revoir' };
</script>

<svelte:window onkeydowncapture={onRecordKey} />

<SidePanel open={uiState.settingsOpen} title="Réglages" onClose={close} width={460} closeOutside>
	{@const links = connectionList.filter((c) => hit(`${c.label} ${c.what} connexion ${STATE_TEXT[c.state]}`))}
	{@const linked = links.filter((c) => c.state === 'on').length}
	{@const modules = MODULES.filter((m) => hit(`Modules ${m.label} ${m.description}`))}
	{@const appearance = APPEARANCE.some(hit)}
	{@const data = DATA.some(hit)}
	{@const weather = hit(`Météo ville connexion ${weatherState.place ? placeLabel(weatherState.place) : ''}`)}
	{@const refresh = hit(ROWS.refresh)}
	{@const nothing = !showPage && !appearance && !links.length && !weather && !refresh && !modules.length && !data && !hit(ROWS.help) && !hit(ROWS.keys)}

	<div class="settings-head">
		<label class="search-field">
			<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
			<input
				bind:this={search}
				bind:value={query}
				type="search"
				class="min-w-0 flex-1 bg-transparent outline-none"
				placeholder="Chercher un réglage…"
				aria-label="Chercher un réglage"
				autocomplete="off"
				onkeydown={(e) => {
					if (e.key === 'Escape' && query) {
						e.stopPropagation();
						query = '';
					}
				}}
			/>
		</label>
		{#if !query}
			<nav class="mt-2 flex flex-wrap gap-1" aria-label="Sections des réglages">
				{#each JUMPS as j (j.id)}
					<button type="button" class="jump" onclick={() => sections[j.id]?.scrollIntoView({ block: 'start', behavior: 'smooth' })}>{j.label}</button>
				{/each}
			</nav>
		{/if}
	</div>

	{#if nothing}
		<p class="meta-xs mt-4 text-center">Aucun réglage pour « {query} »</p>
	{/if}

	<!-- This page: its own ⚙ and its layout reset -->
	{#if showPage && pageLink}
		<section bind:this={sections.page} class="page-card" aria-labelledby="settings-page">
			<h3 id="settings-page" class="label-plain mb-2">Cette page · {pageLink.label}</h3>
			<div class="flex flex-wrap gap-1.5">
				{#if pageHasPanel}
					<button type="button" class="btn btn-secondary btn-sm" onclick={() => openPageSettings(route.path)}>⚙ Réglages {pageLink.label}</button>
				{/if}
				{#if layoutState.currentPage}
					{@const page = layoutState.currentPage}
					<button type="button" class="btn btn-secondary btn-sm" title="Remet les blocs de la page à leur place d’origine (annulable)" onclick={() => openInstead(() => resetPage(page))}>Réinitialiser la disposition</button>
				{/if}
			</div>
		</section>
	{/if}

	<!-- Appearance: theme, density, sidebar, width, list display -->
	{#if appearance}
		<section bind:this={sections.appearance} class="settings-section" aria-labelledby="settings-apparence">
			<h3 id="settings-apparence" class="label-plain mb-2">Apparence</h3>
			{#if hit(ROWS.design)}
				<div class="row">
					<span id="settings-design" class="text-secondary" title="Éditorial : titres serif, cartes, barre latérale, thèmes couleurs — Instrument : barre du haut, panneaux filaires, une seule police, palettes Carbone (sombre) ou Craie (claire) — Magazine : papier, grands titres serif, sommaire, légendes rédigées — Carte : l’accueil devient un plan zoomable des blocs (molette, glisser, double-clic pour ouvrir), les autres pages gardent le look éditorial">Design</span>
					<div class="flex items-center gap-1" role="radiogroup" aria-labelledby="settings-design">
						{#each DESIGNS as meta (meta.id)}
							<button type="button" role="radio" aria-checked={design === meta.id} class="chip cursor-pointer {design === meta.id ? 'chip-accent' : 'chip-outline'}" onclick={() => onSelectDesign(meta.id)}>{meta.label}</button>
						{/each}
					</div>
				</div>
			{/if}
			{#if hit(ROWS.theme) && hasOwnPalette(design)}
				<p class="meta-xs mb-2">Ce design a ses propres couleurs : les thèmes ci-dessous s’appliquent au design éditorial.</p>
			{/if}
			{#if hit(ROWS.theme)}
				<div class="grid grid-cols-4 gap-2" role="radiogroup" aria-label="Thème">
					{#each THEMES as meta (meta.id)}
						{@const on = theme === meta.id}
						<button
							type="button"
							role="radio"
							aria-checked={on}
							class="press flex cursor-pointer flex-col items-center gap-1.5 rounded-lg p-0.5"
							title="{meta.label} ({meta.mode === 'dark' ? 'sombre' : 'clair'})"
							onclick={() => onSelectTheme(meta.id)}
						>
							<span
								class="flex h-10 w-full flex-col justify-center gap-1 rounded-md px-2"
								style="background-color: {meta.bg}; border: 1px solid {on ? 'var(--accent)' : 'var(--hairline)'}; box-shadow: {on ? '0 0 0 2px var(--accent-soft)' : 'none'};"
								aria-hidden="true"
							>
								<span class="h-1 w-5 rounded-full" style="background-color: {meta.accent};"></span>
								<span class="h-1 w-8 rounded-full" style="background-color: {meta.mode === 'dark' ? 'rgb(255 255 255 / 0.28)' : 'rgb(0 0 0 / 0.2)'};"></span>
							</span>
							<span class="serif text-[12px] leading-none" style="color: {on ? 'var(--text)' : 'var(--text-2)'};">{meta.label}</span>
						</button>
					{/each}
				</div>
			{/if}

			{#if hit(ROWS.theme)}
				<div class="row mt-2">
					<span id="settings-accent" class="text-secondary" title="Couleur des éléments actifs, des crédits et des courbes ; « Du thème » garde celle du thème">Accent</span>
					<span class="flex items-center gap-1.5" role="radiogroup" aria-labelledby="settings-accent">
						{#each ACCENTS as a (a.id)}
							{@const on = accentState.id === a.id}
							<button type="button" role="radio" aria-checked={on} class="accent-dot" class:on title={a.label} aria-label={a.label} style={a.id === 'theme' ? '' : `--dot: ${theme && THEMES.find((t) => t.id === theme)?.mode === 'dark' ? a.dark : a.light};`} onclick={() => setAccent(a.id)}>{#if a.id === 'theme'}<span aria-hidden="true">◐</span>{/if}</button>
						{/each}
					</span>
				</div>
			{/if}
			{#if hit(ROWS.density)}
				<div class="row">
					<span id="settings-densite" class="text-secondary" title="Taille du texte et espaces partout, barre latérale comprise">Densité</span>
					{@render segmented('settings-densite', DENSITIES, (d) => DENSITY_LABELS[d], layoutState.density, setDensity)}
				</div>
			{/if}
			{#if hit(ROWS.zoom)}
				<div class="row">
					<span id="settings-zoom" class="text-secondary" title="Agrandit ou réduit tout : texte, icônes, graphes, marges. Retenu pour cet écran seulement (navigateur)">Zoom</span>
					<div class="flex items-center rounded-full border p-0.5" style="border-color: var(--hairline);" role="group" aria-labelledby="settings-zoom">
						<button type="button" class="press cursor-pointer rounded-full px-2 py-0.5 text-[12px] text-secondary disabled:opacity-40" aria-label="Réduire le zoom" disabled={zoomState.pct <= ZOOMS[0]} onclick={() => setZoom(stepZoom(zoomState.pct, -1))}>−</button>
						<button type="button" class="press num min-w-[3.4rem] cursor-pointer rounded-full px-1.5 py-0.5 text-center text-[12px]" style={zoomState.pct === DEFAULT_ZOOM ? 'color: var(--text-2);' : 'background-color: var(--surface-2); color: var(--text);'} title="Revenir à 100 %" aria-live="polite" onclick={() => setZoom(DEFAULT_ZOOM)}>{zoomState.pct} %</button>
						<button type="button" class="press cursor-pointer rounded-full px-2 py-0.5 text-[12px] text-secondary disabled:opacity-40" aria-label="Agrandir le zoom" disabled={zoomState.pct >= ZOOMS[ZOOMS.length - 1]} onclick={() => setZoom(stepZoom(zoomState.pct, 1))}>+</button>
					</div>
				</div>
			{/if}
			{#if hit(ROWS.sidebar)}
				<div class="row">
					<span id="settings-barre" class="text-secondary" title="Repliée : les icônes seules — « Icônes + noms » ajoute un nom court sous chacune">Barre latérale</span>
					{@render segmented('settings-barre', SIDEBAR_MODES, (m) => SIDEBAR_MODE_LABELS[m], sidebarMode(), setSidebarMode)}
				</div>
			{/if}
			{#if hit(ROWS.wide)}
				<div class="row">
					<span id="settings-large" class="text-secondary" title="Sans marges latérales : graphes plus larges">Pleine largeur</span>
					<Switch checked={layoutState.wide} labelledby="settings-large" onchange={() => toggleWide()} />
				</div>
			{/if}
			{#if hit(ROWS.rows)}
				<div class="row">
					<span id="settings-lignes" class="text-secondary" title="Longues listes sur une ligne, point de couleur, fond alterné">Lignes compactes</span>
					<Switch checked={uiState.compactRows} labelledby="settings-lignes" onchange={toggleCompactRows} />
				</div>
			{/if}
			{#if hit(ROWS.logos)}
				<div class="row">
					<span id="settings-logos" class="text-secondary" title="Le logo quand la marque est connue, sinon l’icône de catégorie">Logos des marques</span>
					<Switch checked={uiState.brandLogos} labelledby="settings-logos" onchange={toggleBrandLogos} />
				</div>
			{/if}
			{#if hit(ROWS.account)}
				<div class="row">
					<span id="settings-compte" class="text-secondary" title="Le badge du compte sur chaque ligne de Transactions">Compte sur chaque ligne</span>
					<Switch checked={uiState.accountBadges} labelledby="settings-compte" onchange={toggleAccountBadges} />
				</div>
			{/if}
			{#if hit(ROWS.strip)}
				<div class="row">
					<span id="settings-strip" class="text-secondary" title="Solde, avant la paie et reste du budget en haut de chaque page (sauf l’Accueil)">Bandeau du solde</span>
					<Switch checked={uiState.balanceStrip} labelledby="settings-strip" onchange={toggleBalanceStrip} />
				</div>
			{/if}
			{#if hit(ROWS.layout)}
				<button
					type="button"
					class="link-quiet mt-2"
					title="Toutes les pages, pleine largeur et densité remises par défaut"
					onclick={() => {
						resetLayout();
						showToast('Disposition des blocs réinitialisée');
					}}
				>
					Réinitialiser toutes les dispositions
				</button>
			{/if}
		</section>
	{/if}

	<!-- Budget: the month the envelopes and the figures run on -->
	{#if BUDGET_ROWS.some(hit)}
		<section bind:this={sections.budget} class="settings-section" aria-labelledby="settings-budget">
			<h3 id="settings-budget" class="label-plain mb-2">Budget</h3>
			<div class="row">
				<span id="settings-periode" class="text-secondary" title="Le mois du budget va d'une paie à la suivante : enveloppes, rythme par jour, Accueil, Échéancier, Rapport et Analyse comptent de paie à paie. Décoché : le mois civil.">Mes mois vont de paie à paie</span>
				<Switch checked={periodPrefs.mode === 'payday'} labelledby="settings-periode" onchange={(on) => setPeriodMode(on ? 'payday' : 'calendar')} />
			</div>
			{#if periodPrefs.mode === 'payday'}
				{@const pay = detectedPay()}
				{#if pay}
					<p class="meta-xs mt-1">Paie détectée vers le {pay.day} ({pay.label}) : ses dates sur les relevés bornent les mois.</p>
				{:else}
					<div class="row mt-1">
						<label for="settings-jour-paie" class="meta-xs">Aucune paie régulière détectée · jour de paie</label>
						<input id="settings-jour-paie" type="number" min="1" max="31" class="input-surface w-16 text-right tabular" value={periodPrefs.day} onchange={(e) => setPayDay(Number(e.currentTarget.value))} />
					</div>
				{/if}
			{/if}
		</section>
	{/if}

	<!-- Connections: every service of the active modules, its state and where it is set; the automatic updates -->
	{#if links.length || weather || refresh}
		<section bind:this={sections.connections} class="settings-section" aria-labelledby="settings-connexions">
			<h3 id="settings-connexions" class="label-plain mb-1 flex items-center justify-between">
				<span>Connexions</span>
				{#if links.length}<span class="tabular" title="Services reliés">{linked}/{links.length}</span>{/if}
			</h3>
			<AccountCards bare items={links.map((c) => ({ id: c.id, name: c.label, brings: c.what, connected: c.state !== 'off', status: STATE_TEXT[c.state], warn: c.state === 'warn', onOpen: c.open }))} />
			{#if weather}<WeatherSettings />{/if}
			{#if refresh}<AutoRefreshSettings />{/if}
		</section>
	{/if}

	<!-- Modules: optional pages, switched on and off at once (data kept) -->
	{#if modules.length}
		<section bind:this={sections.modules} class="settings-section" aria-labelledby="settings-modules">
			<h3
				id="settings-modules"
				class="label-plain mb-1"
				title="Un module retiré quitte le menu, ses données restent — Toujours affichés : {ESSENTIAL_PAGES.map((p) => p.label).join(', ')}"
			>
				Modules
			</h3>
			<ul class="grid grid-cols-2 gap-x-4">
				{#each modules as m (m.id)}
					<li class="row mt-1.5">
						<span id="module-{m.id}" class="min-w-0 truncate" title={m.description}>{m.label}</span>
						<Switch checked={active(m.id)} labelledby="module-{m.id}" onchange={(on) => switchModule(m.id, on)} />
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<!-- Data: backups and restore points -->
	{#if data}
		<section bind:this={sections.data} class="settings-section" aria-labelledby="settings-donnees">
			<h3 id="settings-donnees" class="label-plain mb-1">Données</h3>
			{#if hit(ROWS.auto)}
				<div class="row">
					<span class="flex min-w-0 items-center gap-2" title="Sauvegarde automatique chiffrée : {autoStatus.text}">
						<span class="dot" style="background-color: {autoStatus.color};" aria-hidden="true"></span>
						<span class="truncate">Sauvegarde auto <span class="meta-xs">{autoStatus.text}</span></span>
					</span>
					<button type="button" class="btn btn-secondary btn-sm shrink-0" onclick={() => openInstead(() => (uiState.backupDialogOpen = true))}>Configurer…</button>
				</div>
			{/if}
			{#if hit(ROWS.export)}
				<div class="row">
					<span title="Fichier non chiffré, sans les clés API : à garder en lieu sûr">Export JSON</span>
					<button type="button" class="btn btn-secondary btn-sm shrink-0" onclick={exportJson}>Télécharger</button>
				</div>
			{/if}
			{#if hit(ROWS.restore)}
				<div class="row">
					<span title="Remplace toutes les données par celles du fichier">Restaurer</span>
					<div class="flex shrink-0 gap-1.5">
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => openInstead(pickAndRestore)}>JSON…</button>
						<button type="button" class="btn btn-secondary btn-sm" onclick={() => openInstead(() => void pickAndRestoreEncrypted())}>Chiffré…</button>
					</div>
				</div>
			{/if}
			{#if hit(ROWS.history)}
				<div class="row">
					<span title="Points de restauration : revenir à un état précédent">Historique</span>
					<button type="button" class="btn btn-secondary btn-sm shrink-0" title="Historique des données (G puis Y)" onclick={() => navigate('/historique')}>Ouvrir</button>
				</div>
			{/if}
		</section>
	{/if}

	<!-- Help -->
	{#if hit(ROWS.help) || hit(ROWS.keys)}
		<section bind:this={sections.help} class="settings-section" aria-labelledby="settings-aide">
			<h3 id="settings-aide" class="label-plain mb-1">Clavier et aide</h3>
			{#if hit(ROWS.keys)}
				<div class="row">
					<p class="meta-xs" title="Sur chaque page qui a des mois : Accueil, Budget, Rapport, Transactions, Énergie, Portage, Carte. Clique une touche puis appuie sur la nouvelle (Échap pour annuler).">Mois précédent / suivant</p>
					<span class="flex shrink-0 items-center gap-1.5">
						{#each ['prev', 'next'] as const as side (side)}
							<button type="button" class="btn btn-secondary btn-sm min-w-12" aria-pressed={recordSide === side} aria-label={side === 'prev' ? 'Touche du mois précédent' : 'Touche du mois suivant'} title={recordSide === side ? 'Appuie sur la nouvelle touche (Échap pour annuler)' : 'Changer la touche'} onclick={() => record(side)}>{recordSide === side ? 'touche…' : keyLabel(monthKeysState.keys[side])}</button>
						{/each}
						{#if !isDefaultMonthKeys(monthKeysState.keys)}<button type="button" class="meta-xs cursor-pointer underline" title="Revenir à ← →" onclick={() => setMonthKeys({ ...DEFAULT_MONTH_KEYS })}>par défaut</button>{/if}
					</span>
				</div>
				{#if keyError}<p class="meta-xs" style="color: var(--amber);" role="alert">{keyError}</p>{/if}
			{/if}
			<div class="row">
				<p class="meta-xs">
					Palette <kbd class="kbd">{mod} K</kbd> · Réglages <kbd class="kbd">{mod} ,</kbd>
				</p>
				<button type="button" class="btn btn-secondary btn-sm shrink-0" onclick={() => openInstead(() => (uiState.shortcutsOpen = true))}>
					Raccourcis clavier <kbd class="kbd">?</kbd>
				</button>
			</div>
		</section>
	{/if}
</SidePanel>

{#snippet segmented<T extends string>(labelledby: string, values: readonly T[], label: (v: T) => string, current: T, pick: (v: T) => void)}
	<div class="flex rounded-full border p-0.5" style="border-color: var(--hairline);" role="radiogroup" aria-labelledby={labelledby}>
		{#each values as v (v)}
			{@const on = current === v}
			<button
				type="button"
				role="radio"
				aria-checked={on}
				class="press cursor-pointer rounded-full px-2.5 py-0.5 text-[12px] whitespace-nowrap transition-colors duration-150"
				style={on ? 'background-color: var(--surface-2); color: var(--text);' : 'color: var(--text-2);'}
				onclick={() => pick(v)}
			>
				{label(v)}
			</button>
		{/each}
	</div>
{/snippet}

<style>
	/* Search and section jumps stay on top while the panel scrolls */
	.settings-head {
		position: sticky;
		top: -12px;
		z-index: 1;
		margin: -12px -16px 0;
		padding: 12px 16px 10px;
		background-color: var(--surface);
		border-bottom: 1px solid var(--border-subtle);
	}

	.search-field {
		display: flex;
		align-items: center;
		gap: 8px;
		padding: 6px 10px;
		border: 1px solid var(--hairline);
		border-radius: 8px;
		color: var(--text-2);
		background-color: var(--bg);
	}
	.search-field:focus-within {
		border-color: var(--accent);
	}
	.search-field input {
		color: var(--text);
	}

	.jump {
		cursor: pointer;
		padding: 1px 9px;
		border-radius: 999px;
		font-size: 11.5px;
		color: var(--text-2);
		border: 1px solid var(--border-subtle);
		transition: color 150ms ease, border-color 150ms ease;
	}
	.jump:hover {
		color: var(--text);
		border-color: var(--hairline);
	}

	.settings-section {
		margin-top: 14px;
		scroll-margin-top: 84px;
	}

	/* This page: a quiet tinted card, the first thing under the search */
	.page-card {
		margin-top: 12px;
		padding: 10px 12px;
		border-radius: 10px;
		background-color: var(--accent-soft);
		scroll-margin-top: 84px;
	}

	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		margin-top: 8px;
	}

	.dot {
		display: inline-block;
		flex-shrink: 0;
		width: 7px;
		height: 7px;
		border-radius: 999px;
	}

	.link-quiet {
		cursor: pointer;
		font-size: 12px;
		color: var(--text-2);
		text-underline-offset: 2px;
		transition: color 150ms ease;
	}
	.link-quiet:hover {
		color: var(--accent);
		text-decoration: underline;
	}
	.accent-dot {
		display: grid;
		place-items: center;
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 1px solid var(--hairline);
		background-color: var(--dot, transparent);
		font-size: 11px;
		color: var(--text-2);
		cursor: pointer;
	}
	.accent-dot.on {
		box-shadow:
			0 0 0 2px var(--surface),
			0 0 0 3.5px var(--text);
	}
</style>
