/**
 * Global UI state (Svelte 5 runes): collapsed sidebar, Cmd+K palette, Kraken modal, cross-page
 * requests (CSV import, prefilled search).
 */

import { persistRaw, setPersistFailureHandler } from './storage';
import { setPrivacySource } from './format';

const SIDEBAR_KEY = 'budget:sidebar';
const COLLAPSE_KEY = 'budget:ui-collapse';
const PRIVACY_KEY = 'budget:privacy';
const COMPACT_ROWS_KEY = 'budget:compact-rows';
const ACCOUNT_BADGES_KEY = 'budget:account-badges';
const BALANCE_STRIP_KEY = 'budget:balance-strip';
const BRAND_LOGOS_KEY = 'budget:brand-logos';
const RAIL_LABELS_KEY = 'budget:rail-labels';
const ENERGY_DETAIL_KEY = 'budget:energy-detail';
const WEALTH_DETAIL_KEY = 'budget:wealth-detail';

/** Display preference stored as 'on' / 'off' (`fallback` while nothing is stored). */
function loadFlag(key: string, fallback: boolean): boolean {
	if (typeof localStorage === 'undefined') return fallback;
	try {
		const raw = localStorage.getItem(key);
		return raw === null ? fallback : raw === 'on';
	} catch {
		return fallback;
	}
}

function saveFlag(key: string, on: boolean): void {
	persistRaw(key, on ? 'on' : 'off');
}

function loadSidebar(): boolean {
	if (typeof localStorage === 'undefined') return false;
	try {
		return localStorage.getItem(SIDEBAR_KEY) === 'collapsed';
	} catch {
		return false;
	}
}

/** Persisted collapsible sections (SPEC v13 §B): Record<id, true = collapsed>. */
function loadCollapse(): Record<string, boolean> {
	if (typeof localStorage === 'undefined') return {};
	try {
		const parsed = JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? '{}') as Record<string, boolean>;
		return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

export const uiState = $state({
	/** Collapsed sidebar (icons only), persisted. */
	sidebarCollapsed: loadSidebar(),
	/** Collapsed sidebar shows a short name under each icon; persisted. */
	railLabels: loadFlag(RAIL_LABELS_KEY, false),
	/** Énergie opens on every tile instead of the essential view. */
	energyDetail: loadFlag(ENERGY_DETAIL_KEY, false),
	/** Patrimoine opens on every block instead of the essential view. */
	wealthDetail: loadFlag(WEALTH_DETAIL_KEY, false),
	/** Privacy mode: every amount masked (screen sharing, public place), persisted. */
	privacy: loadFlag(PRIVACY_KEY, false),
	/** Compact rows: long lists on one line per row, a colour dot for the mark, alternate tint; persisted. */
	compactRows: loadFlag(COMPACT_ROWS_KEY, false),
	/** Account badge on each row of Transactions; persisted. */
	accountBadges: loadFlag(ACCOUNT_BADGES_KEY, true),
	/** Balance strip under the header of every page but the home page (#316); persisted. */
	balanceStrip: loadFlag(BALANCE_STRIP_KEY, true),
	/** Brand logos on operation rows when the brand is known (else the category mark); persisted. */
	brandLogos: loadFlag(BRAND_LOGOS_KEY, true),
	/** Command palette open (Cmd/Ctrl+K). */
	paletteOpen: false,
	/** Quick expense entry dialog (palette, « + » shortcut, a digit typed anywhere, the row's details). */
	quickEntryOpen: false,
	/** Sentence the quick entry starts with when it opens (a digit typed on a page, the row's details). */
	quickEntryText: '',
	/** Page whose own « ⚙ » panel was asked from Réglages (the page opens it and clears this). */
	pageSettingsFor: null as string | null,
	/** Kraken keys configuration modal. */
	krakenModalOpen: false,
	/** Keyboard shortcuts cheat sheet ('?' key). */
	shortcutsOpen: false,
	/** Encrypted auto-backup setting. */
	backupDialogOpen: false,
	/** Settings: theme, density, width, backups, Kraken (sidebar gear, Ctrl+,). */
	settingsOpen: false,
	/** 'Imports' panel (right drawer): file drop, format recognised automatically. */
	importPanelOpen: false,
	/** 'Règles apprises' panel (right drawer), from Transactions, the palette or a right-click. */
	rulesPanelOpen: false,
	/** « Nouveautés » panel (right drawer): what changed in each version (#242). */
	changelogOpen: false,
	/** Rule to bring into view and highlight when the rules panel opens ('' for none). */
	rulesFocus: '',
	/** Settings section to scroll to when the dialog opens (« Tous les réglages des modules… »). */
	settingsSection: null as 'modules' | null,
	/** Options panel of a module (right drawer, ⚙ button of the module page). */
	moduleOptions: null as import('./modules').ModuleId | null,
	/**
	 * Modules menu (right-click on the sidebar, « + Modules », long press on « Plus »): the point it
	 * opens at (its top-left corner, or its bottom-left one with `above`) and the module right-clicked.
	 */
	modulesMenu: null as { x: number; y: number; above: boolean; target: import('./modules').ModuleId | null } | null,
	/**
	 * Files dropped in the panel for Transactions (statements, exports, Krak / Natixis PDFs, tax
	 * notices): the page imports them on opening with its multi-file import, then resets to null.
	 */
	importsEnAttente: null as File[] | null,
	/** 'Corriger les colonnes…' requested from the panel: Transactions reopens its remapper. */
	remapRequest: false,
	/**
	 * CSV import request triggered outside the Transactions page (Cmd+K palette, Patrimoine card): the
	 * page opens the file picker.
	 */
	importRequest: null as 'cm' | 'natixis' | null,
	/** Learned rule whose operations the Transactions page shows (« N op. » in the rules panel), consumed on arrival. */
	txRule: null as string | null,
	/** Search to prefill on the Transactions page. */
	txSearch: null as string | null,
	/**
	 * Filter requested from the Transactions page (click on a donut segment, a Budget card…):
	 * category, subcategory (null = 'Autres', no subcategory), date range. Consumed then reset to null.
	 */
	txFilter: null as { categoryId?: import('./types').CategoryId; subId?: string | null; from?: string; to?: string; vacationId?: string; minAmount?: number; maxAmount?: number; search?: string; accountId?: string; tag?: string; type?: 'CRDT' | 'DBIT'; openKey?: string } | null,
	/** Goal form prefill (link from the Advice card). */
	goalPrefill: null as { name: string; targetAmount: number } | null,
	/** Global toast (e.g. 'Opération supprimée — Annuler'), auto-closes after 5 s. */
	toast: null as { message: string; actionLabel?: string; onAction?: () => void; success?: boolean; nonce: number } | null,
	/** Collapsed page sections (persisted in `budget:ui-collapse`, true = collapsed). */
	sectionCollapse: loadCollapse(),
	/**
	 * Number of open dialogs (`use:modal` action): single-key page shortcuts are ignored while a
	 * dialog is in front.
	 */
	dialogDepth: 0
});

/** Sections collapsed until the user chooses (Budget page density). */
const COLLAPSED_BY_DEFAULT = new Set(['advisor', 'waterfall', 'notes']);

/** Is section `id` collapsed? (default: expanded, except COLLAPSED_BY_DEFAULT) */
export function isSectionCollapsed(id: string): boolean {
	return uiState.sectionCollapse[id] ?? COLLAPSED_BY_DEFAULT.has(id);
}

/**
 * Collapses/expands a section and persists the choice (survives visits; in memory only for the
 * session if storage is unavailable).
 */
export function toggleSectionCollapse(id: string): void {
	uiState.sectionCollapse = { ...uiState.sectionCollapse, [id]: !isSectionCollapsed(id) };
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(COLLAPSE_KEY, JSON.stringify(uiState.sectionCollapse));
	} catch {
	}
}

/** Shows the global toast (replaces any current toast). */
export function showToast(message: string, actionLabel?: string, onAction?: () => void): void {
	uiState.toast = { message, actionLabel, onAction, nonce: Date.now() };
}

/** Shows the global toast with an animated success check (something was saved or applied). */
export function showSuccess(message: string, actionLabel?: string, onAction?: () => void): void {
	uiState.toast = { message, actionLabel, onAction, success: true, nonce: Date.now() };
}

// localStorage write failure (quota full…): reported instead of swallowed
setPersistFailureHandler(() =>
	showToast('Stockage du navigateur plein : les dernières modifications ne sont pas enregistrées. Faites une sauvegarde, puis libérez de la place.')
);

/**
 * Collapses/expands the sidebar and persists the choice (in memory only for the session if storage
 * is unavailable).
 */
export function toggleSidebar(): void {
	setSidebarCollapsed(!uiState.sidebarCollapsed);
}

function setSidebarCollapsed(collapsed: boolean): void {
	uiState.sidebarCollapsed = collapsed;
	if (typeof localStorage === 'undefined') return;
	try {
		localStorage.setItem(SIDEBAR_KEY, collapsed ? 'collapsed' : 'expanded');
	} catch {
	}
}

/** Pages whose ⚙ is their own panel rather than the module options. */
export const OWN_SETTINGS_PAGES: ReadonlySet<string> = new Set(['/energie', '/maison']);

/** Takes a Réglages request for the ⚙ of the page at `path`: true once, then the request is gone. */
export function pageSettingsAsked(path: string): boolean {
	if (uiState.pageSettingsFor !== path) return false;
	uiState.pageSettingsFor = null;
	return true;
}

export type SidebarMode = 'full' | 'icons' | 'labels';

export const SIDEBAR_MODE_LABELS: Record<SidebarMode, string> = { full: 'Complète', icons: 'Icônes', labels: 'Icônes + noms' };

export const sidebarMode = (): SidebarMode => (!uiState.sidebarCollapsed ? 'full' : uiState.railLabels ? 'labels' : 'icons');

/** Full sidebar, icons only, or icons with a short name under each (both collapsed); remembered. */
export function setSidebarMode(mode: SidebarMode): void {
	setSidebarCollapsed(mode !== 'full');
	if (mode === 'full') return;
	uiState.railLabels = mode === 'labels';
	saveFlag(RAIL_LABELS_KEY, uiState.railLabels);
}

export function setWealthDetail(on: boolean): void {
	uiState.wealthDetail = on;
	saveFlag(WEALTH_DETAIL_KEY, on);
}

export function setEnergyDetail(on: boolean): void {
	uiState.energyDetail = on;
	saveFlag(ENERGY_DETAIL_KEY, on);
}

/** Width of the desktop sidebar in px: 196 expanded, 60 collapsed, 72 collapsed with names. */
export const sidebarWidth = (): number => (!uiState.sidebarCollapsed ? 196 : uiState.railLabels ? 72 : 60);

setPrivacySource(() => uiState.privacy);

/** Toggles privacy mode (every amount masked) and remembers it. */
export function togglePrivacy(): void {
	uiState.privacy = !uiState.privacy;
	document.documentElement.classList.toggle('privacy', uiState.privacy);
	saveFlag(PRIVACY_KEY, uiState.privacy);
	showToast(uiState.privacy ? 'Mode discret : montants masqués (touche H pour les afficher)' : 'Montants affichés');
}

if (typeof document !== 'undefined') document.documentElement.classList.toggle('privacy', uiState.privacy);

/** Toggles compact rows on every long list (see « Compact rows » in app.css) and remembers it. */
export function toggleCompactRows(): void {
	uiState.compactRows = !uiState.compactRows;
	document.documentElement.toggleAttribute('data-compact-rows', uiState.compactRows);
	saveFlag(COMPACT_ROWS_KEY, uiState.compactRows);
}

/** Switches between brand logos and category icons on operation rows and remembers it. */
export function toggleBrandLogos(): void {
	uiState.brandLogos = !uiState.brandLogos;
	saveFlag(BRAND_LOGOS_KEY, uiState.brandLogos);
}

/** Shows or hides the balance strip of the pages (#316) and remembers it. */
export function toggleBalanceStrip(): void {
	uiState.balanceStrip = !uiState.balanceStrip;
	saveFlag(BALANCE_STRIP_KEY, uiState.balanceStrip);
}

/** Shows or hides the account badge on the rows of Transactions and remembers it. */
export function toggleAccountBadges(): void {
	uiState.accountBadges = !uiState.accountBadges;
	saveFlag(ACCOUNT_BADGES_KEY, uiState.accountBadges);
}

if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-compact-rows', uiState.compactRows);
