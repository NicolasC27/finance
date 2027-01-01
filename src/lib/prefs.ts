/**
 * `budget:*` keys that hold a preference of this browser rather than data: the other tabs ignore
 * their writes (no « données modifiées » warning) and a full reset keeps the display ones.
 */

/** Every preference key (theme, sidebar, layout, modules, display toggles). */
export const PREF_KEYS: ReadonlySet<string> = new Set([
	'budget:theme',
	'budget:design',
	'budget:sidebar',
	'budget:ui-collapse',
	'budget:analyse-ui',
	'budget:layout',
	'budget:modules',
	'budget:car-options',
	'budget:privacy',
	'budget:compact-rows',
	'budget:account-badges',
	'budget:brand-logos',
	'budget:rail-labels',
	'budget:energy-detail',
	'budget:wealth-detail',
	'budget:weather-place',
	'budget:last-visit',
	'budget:accueil-mode',
	'budget:sidebar-views',
	'budget:sidebar-card',
	'budget:report-seen',
	'budget:tx-seen',
	'budget:tx-display',
	'budget:balance-strip',
	'budget:accent',
	'budget:review-seen',
	'budget:bank-attempt',
	'budget:auto-refresh',
	'budget:auto-refresh-run',
	'budget:nav-usage',
	'budget:recent-searches',
	'budget:search-memory',
	'budget:import-review',
	'budget:forecast-spend',
	'budget:month-keys',
	'budget:calculator'
]);

/** Preferences kept by « Tout réinitialiser »: the look of the app, never what it shows. */
export const KEPT_ON_RESET: ReadonlySet<string> = new Set(['budget:theme', 'budget:sidebar', 'budget:ui-collapse', 'budget:privacy', 'budget:compact-rows', 'budget:account-badges', 'budget:brand-logos', 'budget:rail-labels', 'budget:energy-detail', 'budget:wealth-detail', 'budget:accueil-mode', 'budget:sidebar-views', 'budget:sidebar-card', 'budget:month-keys']);
