<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { uiState, showToast, showSuccess, toggleAccountBadges, toggleBrandLogos, toggleCompactRows, togglePrivacy, setSidebarMode, sidebarMode, SIDEBAR_MODE_LABELS, type SidebarMode } from '$lib/ui.svelte';
	import { openCalculator } from '$lib/calculator.svelte';
	import { navigate, type RoutePath } from '$lib/router.svelte';
	import { getTransactions, resetImported, restoreImported } from '$lib/store.svelte';
	import { layoutState, toggleWide, resetLayout, resetPage, setFullscreen, setDensity, DENSITY_LABELS, type Density } from '$lib/layout.svelte';
	import { resetAll, listDataKeys } from '$lib/reset';
	import { downloadBackup, pickAndRestore } from '$lib/backup';
	import { pickAndRestoreEncrypted } from '$lib/autoBackup.svelte';
	import { organizeCurrentPage } from '$lib/aiOrganize.svelte';
	import { cleanLabel, formatEUR, formatDate, monthKeyOf, sensitiveEUR } from '$lib/format';
	import { signedAmount } from '$lib/data';
	import { CATEGORIES, categorize, getCategory, txKey } from '$lib/categories';
	import { budgetState } from '$lib/budget.svelte';
	import { getMerchantCategoryMap } from '$lib/store.svelte';
	import { listLabel, merchantSearchQuery, transactionSearchText } from '$lib/merchantSearch';
	import { fold, parseComparison, parseRecategorise, parseSearch, SEARCH_WORDS, type SearchQuery } from '$lib/searchQuery';
	import { buildLexicon, correctQuery, wordsOf, type Fix } from '$lib/searchLexicon';
	import { askSearchAi, forgetSearchMemory, learnedCount, learnFixes, learnRewrite, searchMemory, sentenceKey } from '$lib/searchMemory.svelte';
	import { relayConfig } from '$lib/quickEntry.svelte';
	import { addRule, extractKeyword, isGenericKeyword } from '$lib/rules.svelte';
	import { patchOverrides } from '$lib/budget.svelte';
	import { isComputedEntry } from '$lib/data';
	import { forgetSearch, recentState, rememberSearch } from '$lib/recents.svelte';
	import { matchesTxFilters, sidebarState, viewPeriodLabel, viewTxFilter } from '$lib/sidebar.svelte';
	import { getListedTransactions } from '$lib/transfers.svelte';
	import { todayIso } from '$lib/forecast';
	import Sparkline from './Sparkline.svelte';
	import type { CategoryId, Transaction } from '$lib/types';

	import { THEMES, type Theme } from '$lib/theme';
	import { moduleOfRoute, type ModuleId } from '$lib/modules';
	import { isModuleActive } from '$lib/modules.svelte';
	import { isLuccaConnected, openLuccaDraft } from '$lib/lucca.svelte';
	import { modal } from '$lib/actions/modal';

	/**
	 * Command palette (Cmd/Ctrl+K): centred overlay, accents ignored. Empty: recent searches and pinned
	 * views first. Typed: an instant answer for searches in everyday words (« lidl > 30 septembre »:
	 * count and total before opening), then pages, categories and merchants (with their last six
	 * months), actions, appearance and single operations (opened in place). Full keyboard navigation,
	 * match highlighting, 150 ms animations.
	 */
	let { onSelectTheme }: { onSelectTheme: (t: Theme) => void } = $props();

	type Group = 'Recherche' | 'Récents' | 'Vues' | 'Pages' | 'Catégories' | 'Marchands' | 'Actions' | 'Apparence' | 'Transactions';

	interface PaletteItem {
		id: string;
		group: Group;
		label: string;
		hint?: string;
		matches?: number[]; // highlighted positions (in the label)
		run: () => void;
		/** Page or command of a module: hidden while the module is switched off. */
		module?: ModuleId;
		/** Last six months (merchants, categories). */
		spark?: number[];
		/** Two totals side by side (a comparison). */
		bars?: [number, number];
		/** Stays open after running (a recent search fills the field). */
		keepOpen?: boolean;
		/** Removable from the list (recent search). */
		onRemove?: () => void;
	}

	let query = $state('');
	let activeIndex = $state(0);
	let inputEl = $state<HTMLInputElement | null>(null);

	/** Fuzzy subsequence score: null when there is no match, lower is better. */
	function fuzzy(text: string, q: string): { score: number; matches: number[] } | null {
		const t = fold(text);
		q = fold(q);
		const at = t.indexOf(q);
		if (at >= 0) return { score: at - 10 + text.length * 0.01, matches: Array.from({ length: q.length }, (_, i) => at + i) };
		let ti = 0;
		const matches: number[] = [];
		for (const ch of q) {
			const idx = t.indexOf(ch, ti);
			if (idx === -1) return null;
			matches.push(idx);
			ti = idx + 1;
		}
		const span = matches[matches.length - 1]! - matches[0]!;
		if (q.length >= 3 && span > q.length * 2 + 2) return null;
		return { score: matches[0]! * 2 + span + text.length * 0.01, matches };
	}

	const pages: { href: RoutePath; label: string; hint: string }[] = [
		{ href: '/', label: 'Accueil', hint: 'Tableau de bord du mois' },
		{ href: '/budget', label: 'Budget', hint: 'Suivi par catégorie' },
		{ href: '/echeancier', label: 'Échéancier', hint: 'Prélèvements, crédits, impôts, voiture, épargne salariale : tout ce qui arrive' },
		{ href: '/analyse', label: 'Analyse', hint: 'Épargne par mois, courbes par catégorie' },
		{ href: '/trier', label: 'À trier', hint: 'Catégoriser les opérations en « Autre », au clavier' },
		{ href: '/transactions', label: 'Transactions', hint: 'Liste complète et imports' },
		{ href: '/patrimoine', label: 'Patrimoine', hint: 'Vue globale banques + épargne + crypto' },
		{ href: '/crypto', label: 'Crypto', hint: 'Portefeuille Kraken, gains, positions' },
		{ href: '/rapport', label: 'Rapport mensuel', hint: 'Synthèse du mois, imprimable' },
		{ href: '/ia', label: 'Analyse IA', hint: 'Questions, modifications et rapports par Claude (relais local)' },
		{ href: '/portage', label: 'Portage', hint: 'Activité, salaire, notes de frais, impôt' },
		{ href: '/avantages', label: 'Avantages', hint: 'Titres-restaurant Swile, chèques culture, cartes cadeaux, Wawashi' },
		{ href: '/envies', label: 'Envies', hint: 'Produits gardés pour plus tard, plugin navigateur' },
		{ href: '/cra', label: 'CRA', hint: 'Compte rendu d’activité du mois, jours travaillés, PDF signé' },
		{ href: '/sante', label: 'Santé', hint: 'Remboursements ameli, franchises, décomptes PDF' },
		{ href: '/voiture', label: 'Voiture', hint: 'Fiche véhicule : compteur, coût par mois, contrôle technique' },
		{ href: '/energie', label: 'Énergie', hint: 'Compteur Linky : kWh par mois, prix réel du kWh, régularisation' },
		{ href: '/maison', label: 'Maison', hint: 'Température et humidité par pièce, prises connectées, déshumidificateur' },
		{ href: '/historique', label: 'Historique des données', hint: 'Points de restauration : différences, revenir en arrière' },
		{ href: '/simulateur', label: 'Simulateur', hint: 'Et si… : crédit, déménagement, revenu en baisse, nouvel abonnement' },
		{ href: '/bilan', label: 'Bilan', hint: 'Dépenses, épargne, points à surveiller et trajectoire à 10 ans, avec la lecture de l’IA' },
		{ href: '/impot', label: 'Impôt sur le revenu', hint: 'Estimation de l’année, prélèvement à la source, régularisation de septembre' }
	];

	/** Static items (Pages, Actions and one Appearance command per theme), built once. */
	function staticItems(): PaletteItem[] {
		return [
			...pages.map(
				(p): PaletteItem => ({
					id: `page-${p.href}`,
					group: 'Pages',
					label: p.label,
					hint: p.hint,
					run: () => navigate(p.href),
					module: moduleOfRoute(p.href) ?? undefined
				})
			),
			{
				id: 'action-quick-entry',
				group: 'Actions',
				label: 'Saisir une dépense',
				hint: 'En une phrase, comptée tout de suite (touche +)',
				run: () => {
					uiState.quickEntryOpen = true;
				}
			},
			{
				id: 'action-calculator',
				group: 'Actions',
				label: 'Calculatrice',
				hint: 'Flottante, sur toutes les pages (touche =)',
				run: () => openCalculator()
			},
			...(learnedCount() > 0
				? [
						{
							id: 'action-forget-search',
							group: 'Actions' as const,
							label: 'Recherche : oublier ce qu’elle a appris',
							hint: `${learnedCount()} fautes, mots et phrases retenus`,
							run: () => {
								forgetSearchMemory();
								showSuccess('La recherche a tout oublié');
							}
						}
					]
				: []),
			...(isLuccaConnected()
				? [
						{
							id: 'action-lucca-draft',
							group: 'Actions' as const,
							label: 'Nouvelle note de frais Lucca',
							hint: 'Brouillon sans achat carte : télétravail, forfait…',
							module: 'portage' as const,
							run: () => openLuccaDraft()
						}
					]
				: []),
			{
				id: 'action-rescue-xlsx',
				group: 'Actions',
				label: 'Exporter le classeur Excel de secours',
				hint: 'Opérations, budget par mois, paies, notes de frais, santé : lisible sans l’app',
				run: () => {
					uiState.backupDialogOpen = true;
				}
			},
			{
				id: 'action-rules',
				group: 'Actions',
				label: 'Règles apprises',
				hint: 'Libellé → catégorie : suggestions, modifier, supprimer',
				run: () => {
					uiState.rulesFocus = '';
					uiState.rulesPanelOpen = true;
				}
			},
			{
				id: 'action-privacy',
				group: 'Actions',
				label: uiState.privacy ? 'Afficher les montants' : 'Mode discret : masquer les montants',
				hint: 'Partage d’écran, lieu public (touche H)',
				run: () => togglePrivacy()
			},
			{
				id: 'action-modules',
				group: 'Actions',
				label: 'Modules : activer ou retirer',
				hint: 'Voiture, Portage, Crypto, Analyse IA… (ou clic droit sur la barre latérale)',
				run: () => {
					uiState.settingsSection = 'modules';
					uiState.settingsOpen = true;
				}
			},
			{
				id: 'action-import-cm',
				group: 'Actions',
				label: 'Importer un CSV/XLSX Crédit Mutuel',
				hint: 'Page Transactions',
				run: () => {
					uiState.importRequest = 'cm';
					navigate('/transactions');
				}
			},
			{
				id: 'action-import-natixis',
				group: 'Actions',
				label: 'Importer un CSV Natixis',
				hint: 'Page Transactions',
				run: () => {
					uiState.importRequest = 'natixis';
					navigate('/transactions');
				}
			},
			{
				id: 'action-kraken',
				group: 'Actions',
				label: 'Configurer les clés Kraken',
				hint: 'API lecture seule',
				run: () => {
					uiState.krakenModalOpen = true;
					if (isModuleActive('patrimoine')) navigate('/patrimoine');
				}
			},
			{
				id: 'action-imports',
				group: 'Actions',
				label: 'Importer des fichiers',
				hint: 'Panneau Imports : relevés, exports, PDF, format reconnu tout seul (ou glissez un fichier n’importe où)',
				run: () => {
					uiState.importPanelOpen = true;
				}
			},
			{
				id: 'action-settings',
				group: 'Actions',
				label: 'Réglages',
				hint: 'Thème, densité, sauvegardes, clés Kraken (Ctrl+,)',
				run: () => {
					uiState.settingsOpen = true;
				}
			},
			{
				id: 'action-changelog',
				group: 'Actions',
				label: 'Nouveautés',
				hint: 'Ce qui a changé à chaque version',
				run: () => {
					uiState.changelogOpen = true;
				}
			},
			{
				id: 'action-shortcuts',
				group: 'Actions',
				label: 'Raccourcis clavier',
				hint: 'Touche ? n’importe où',
				run: () => {
					uiState.shortcutsOpen = true;
				}
			},
			{
				id: 'action-backup',
				group: 'Actions',
				label: 'Exporter une sauvegarde',
				hint: 'Un fichier JSON avec toutes vos données (transactions, règles, Kraken, Natixis, impôts)',
				run: () => {
					const r = downloadBackup();
					showSuccess(`Sauvegarde ${r.fileName} : ${r.keys} enregistrement${r.keys > 1 ? 's' : ''}, ${Math.round(r.bytes / 1024)} Ko (sans les clés API)`);
				}
			},
			{
				id: 'action-restore',
				group: 'Actions',
				label: 'Restaurer une sauvegarde',
				hint: 'Remplace toutes les données par celles du fichier',
				run: () => pickAndRestore()
			},
			{
				id: 'action-autobackup',
				group: 'Actions',
				label: 'Sauvegarde automatique chiffrée',
				hint: 'Copie chiffrée réécrite dans un dossier de votre choix à chaque changement',
				run: () => {
					uiState.backupDialogOpen = true;
				}
			},
			{
				id: 'action-restore-enc',
				group: 'Actions',
				label: 'Restaurer une sauvegarde chiffrée',
				hint: 'Fichier budget-sauvegarde.enc.json + phrase secrète',
				run: () => void pickAndRestoreEncrypted()
			},
			{
				id: 'action-reset',
				group: 'Actions',
				label: 'Réinitialiser les transactions importées',
				hint: 'Budgets, comptes et Kraken conservés',
				run: () => {
					if (!window.confirm('Supprimer toutes les transactions importées ?')) return;
					const removed = resetImported();
					showToast(`${removed.length} opération${removed.length > 1 ? 's' : ''} supprimée${removed.length > 1 ? 's' : ''}`, 'Annuler', () => restoreImported(removed));
				}
			},
			{
				id: 'action-reset-all',
				group: 'Actions',
				label: 'Tout réinitialiser',
				hint: 'Transactions, budgets, objectifs, comptes, Kraken, Natixis — repart de zéro',
				run: () => {
					const n = listDataKeys().length;
					if (window.confirm(`Effacer toutes les données de l’application (${n} enregistrement${n > 1 ? 's' : ''}) ? Le thème est conservé.`)) {
						resetAll({ keepPrefs: true });
					}
				}
			},
			{
				id: 'layout-wide',
				group: 'Apparence',
				label: layoutState.wide ? 'Mode normal (marges, largeur limitée)' : 'Mode large (sans marges, pleine largeur)',
				hint: 'Les graphes prennent toute la fenêtre',
				run: () => toggleWide()
			},
			...(layoutState.currentPage
				? [
						{
							id: 'layout-reset-page',
							group: 'Apparence' as const,
							label: 'Réinitialiser la disposition de la page',
							hint: 'Tuiles, blocs rangés et éléments de cette page par défaut (annulable)',
							run: () => {
								if (layoutState.currentPage) resetPage(layoutState.currentPage);
							}
						},
						{
							id: 'layout-organiser-ia',
							group: 'Apparence' as const,
							label: "Organiser la page par l'IA",
							hint: 'Claude propose une disposition des tuiles (titres et tailles seulement, annulable)',
							run: () => organizeCurrentPage()
						}
					]
				: []),
			{
				id: 'layout-reset',
				group: 'Apparence',
				label: 'Réinitialiser la disposition des blocs',
				hint: 'Ordre, tailles, blocs masqués et éléments par défaut sur toutes les pages, mode normal',
				run: () => resetLayout()
			},
			{
				id: 'report-pdf',
				group: 'Actions',
				module: 'rapport',
				label: 'Rapport du mois en PDF',
				hint: 'Ouvre le rapport et lance l’impression (choisir « Enregistrer en PDF »)',
				run: () => {
					navigate('/rapport');
					window.setTimeout(() => window.print(), 700);
				}
			},
			{
				id: 'notes',
				group: 'Actions',
				label: 'Bloc-notes',
				hint: 'Sur l’accueil (déplaçable, plein écran)',
				run: () => {
					navigate('/');
					setFullscreen('dashboard', 'notes', true);
				}
			},
			...(['compact', 'normal', 'confort'] as Density[]).map(
				(d): PaletteItem => ({
					id: `density-${d}`,
					group: 'Apparence',
					label: `Densité : ${DENSITY_LABELS[d].toLowerCase()}${layoutState.density === d ? ' (actuelle)' : ''}`,
					hint: d === 'compact' ? 'Texte et marges réduits (≈ zoom 80 %)' : d === 'confort' ? 'Plus d’air' : 'Réglage par défaut',
					run: () => setDensity(d)
				})
			),
			...(['full', 'icons', 'labels'] as SidebarMode[]).map(
				(m): PaletteItem => ({
					id: `sidebar-${m}`,
					group: 'Apparence',
					label: `Barre latérale : ${SIDEBAR_MODE_LABELS[m].toLowerCase()}${sidebarMode() === m ? ' (actuelle)' : ''}`,
					hint: m === 'full' ? 'Noms des pages et cartes' : m === 'icons' ? 'Repliée, icônes seules' : 'Repliée, un nom court sous chaque icône',
					run: () => setSidebarMode(m)
				})
			),
			{
				id: 'compact-rows',
				group: 'Apparence',
				label: `Lignes compactes : ${uiState.compactRows ? 'désactiver' : 'activer'}`,
				hint: 'Longues listes sur une ligne, point de couleur, fond alterné',
				run: toggleCompactRows
			},
			{
				id: 'brand-logos',
				group: 'Apparence',
				label: `Logos des marques : ${uiState.brandLogos ? 'revenir aux icônes de catégorie' : 'afficher'}`,
				hint: 'Le logo quand la marque est connue',
				run: toggleBrandLogos
			},
			{
				id: 'account-badges',
				group: 'Apparence',
				label: `Compte sur chaque ligne : ${uiState.accountBadges ? 'masquer' : 'afficher'}`,
				hint: 'Le badge du compte dans Transactions',
				run: toggleAccountBadges
			},
			...THEMES.map(
				(meta): PaletteItem => ({
					id: `theme-${meta.id}`,
					group: 'Apparence',
					label: `Thème : ${meta.label}`,
					hint: meta.mode === 'dark' ? 'Sombre' : 'Clair',
					run: () => onSelectTheme(meta.id)
				})
			)
		];
	}

	const catOf = (tx: Transaction): CategoryId => categorize(tx, budgetState.overrides, undefined, getMerchantCategoryMap());

	/** The six months ending with the current one (« AAAA-MM »). */
	function lastMonths(): string[] {
		const today = todayIso();
		const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
		return Array.from({ length: 6 }, (_, i) => {
			const d = new Date(Date.UTC(y, m - 6 + i, 1));
			return d.toISOString().slice(0, 7);
		});
	}

	/** Spending per category and per merchant over the last six months, built when first searched. */
	const spending = $derived.by(() => {
		const months = lastMonths();
		const index = new Map(months.map((m, i) => [m, i]));
		const byCat = new Map<CategoryId, number[]>();
		const merchants = new Map<string, { name: string; sample: Transaction; count: number; total: number; months: number[] }>();
		for (const tx of getTransactions()) {
			const i = index.get(monthKeyOf(tx.booking_date || tx.value_date));
			if (i === undefined) continue;
			const amount = signedAmount(tx);
			const cat = catOf(tx);
			const row = byCat.get(cat) ?? new Array<number>(6).fill(0);
			row[i]! += -amount;
			byCat.set(cat, row);
			const name = listLabel(tx);
			if (!name) continue;
			const key = fold(name);
			const m = merchants.get(key) ?? { name, sample: tx, count: 0, total: 0, months: new Array<number>(6).fill(0) };
			m.count++;
			m.total += amount;
			m.months[i]! += Math.abs(amount);
			merchants.set(key, m);
		}
		return { months, byCat, merchants: [...merchants.values()] };
	});

	type MerchantShare = { name: string; sample: Transaction; count: number; total: number };

	/**
	 * Operations a search in everyday words covers: the list Transactions will show, by its own rules.
	 * `byMerchant` collects them per merchant when given.
	 */
	function answer(s: SearchQuery, byMerchant?: Map<string, MerchantShare>): { count: number; total: number } {
		const text = fold(s.text.trim());
		const filters = { categoryId: s.categoryId, type: s.type, minAmount: s.min, maxAmount: s.max };
		let count = 0;
		let total = 0;
		for (const tx of getListedTransactions()) {
			if (!matchesTxFilters(tx, filters, s.from ?? '', s.to ?? '', text)) continue;
			count++;
			total += signedAmount(tx);
			const name = byMerchant ? listLabel(tx).replace(/ · [^·]+ \d{4}$/, '') : '';
			if (!name) continue;
			const share = byMerchant!.get(fold(name)) ?? { name, sample: tx, count: 0, total: 0 };
			share.count++;
			share.total += signedAmount(tx);
			byMerchant!.set(fold(name), share);
		}
		return { count, total: Math.round(total * 100) / 100 };
	}

	/**
	 * The merchants that make most of a comparison's gap (« dont Lidl +42 € »), when both sides
	 * search the same text: in spending, + is spent more on the left side.
	 */
	function whyItems(
		left: SearchQuery,
		right: SearchQuery,
		byLeft: Map<string, MerchantShare>,
		byRight: Map<string, MerchantShare>,
		spending: boolean,
		open: (s: SearchQuery) => () => void
	): PaletteItem[] {
		const keys = new Set([...byLeft.keys(), ...byRight.keys()]);
		if (fold(left.text) !== fold(right.text) || keys.size < 2) return [];
		return [...keys]
			.map((k) => {
				const [l, r] = [byLeft.get(k), byRight.get(k)];
				const gap = (l?.total ?? 0) - (r?.total ?? 0);
				return { share: (l ?? r)!, inLeft: l?.count ?? 0, inRight: r?.count ?? 0, change: Math.round((spending ? -gap : gap) * 100) / 100 };
			})
			.filter((d) => Math.abs(d.change) >= 1)
			.sort((p, q) => Math.abs(q.change) - Math.abs(p.change))
			.slice(0, 3)
			.map(
				(d): PaletteItem => ({
					id: `compare-why-${d.share.name}`,
					group: 'Recherche',
					label: `dont ${d.share.name}`,
					hint: `${signed(d.change)} · ${d.inLeft} op. contre ${d.inRight}`,
					run: open({ ...(d.inLeft ? left : right), text: merchantSearchQuery(d.share.sample) })
				})
			);
	}

	const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${sensitiveEUR(Math.abs(n))}`;
	const plural = (n: number, w: string) => `${n} ${w}${n > 1 ? 's' : ''}`;

	/**
	 * « lidl → alimentation »: how many operations hold the text and where they are now; Enter moves
	 * them and adds a rule per merchant for the next imports (one Ctrl+Z undoes both).
	 */
	function recategoriseItem(text: string, categoryId: CategoryId): PaletteItem {
		const q = fold(text);
		const target = getCategory(categoryId).label;
		const ops = getListedTransactions().filter((tx) => !isComputedEntry(tx) && fold(`${cleanLabel(tx.remittance_information)} ${listLabel(tx)}`).includes(q));
		const now = new Map<CategoryId, number>();
		for (const tx of ops) now.set(catOf(tx), (now.get(catOf(tx)) ?? 0) + 1);
		const moving = ops.filter((tx) => catOf(tx) !== categoryId);
		const where = [...now]
			.sort((a, b) => b[1] - a[1])
			.slice(0, 3)
			.map(([id, n]) => `${getCategory(id).label} ${n}`)
			.join(', ');
		return {
			id: 'recategorise',
			group: 'Recherche',
			label: `« ${text} » → ${target}`,
			hint: ops.length ? `${plural(ops.length, 'opération')} · aujourd’hui : ${where}` : 'aucune opération',
			keepOpen: ops.length === 0,
			run: () => {
				if (!ops.length) return;
				const keywords = [...new Set(ops.map(extractKeyword))].filter((k) => k && !isGenericKeyword(k)).slice(0, 10);
				patchOverrides(Object.fromEntries(moving.map((tx) => [txKey(tx), categoryId])));
				for (const k of keywords) addRule(k, categoryId);
				rememberSearch(text);
				showSuccess(`${plural(moving.length, 'opération')} → ${target}${keywords.length ? ` · ${plural(keywords.length, 'règle')} pour les prochaines` : ''} (Ctrl+Z pour annuler)`);
			}
		};
	}

	function viewItems(fq: string): PaletteItem[] {
		return sidebarState.views
			.filter((v) => !fq || fold(v.name).includes(fq))
			.map((v) => ({
				id: `view-${v.id}`,
				group: 'Vues' as const,
				label: v.name,
				hint: viewPeriodLabel(v),
				run: () => {
					uiState.txFilter = viewTxFilter(v);
					navigate('/transactions');
				}
			}));
	}

	/** Words of the labels with how often each is met: what a typo may be fixed towards, and what stays as typed. */
	const labelWords = $derived.by(() => {
		const counts = new Map<string, number>();
		for (const tx of getTransactions()) for (const w of new Set(wordsOf(transactionSearchText(tx)))) counts.set(w, (counts.get(w) ?? 0) + 1);
		return counts;
	});
	/** Words the AI taught, unless a label holds them (a merchant word stays a text search). */
	const taughtWords = $derived(Object.fromEntries(Object.entries(searchMemory.words).filter(([w]) => !labelWords.has(w))) as Record<string, CategoryId>);
	const lexicon = $derived(buildLexicon([...SEARCH_WORDS, ...Object.keys(taughtWords)], labelWords));

	const categoryLabel = (id: CategoryId) => getCategory(id).label;

	/**
	 * What the query says once read: a sentence the AI already rewrote is taken as it was, otherwise
	 * typos are fixed (kept fixes first); then a recategorisation, a comparison or a search.
	 */
	const reading = $derived.by(() => {
		const raw = query.trim();
		const today = todayIso();
		const remembered = searchMemory.rewrites[sentenceKey(raw)];
		const { text, fixes } = remembered ? { text: remembered, fixes: [] as Fix[] } : correctQuery(raw, lexicon, searchMemory.fixes);
		const recat = parseRecategorise(text);
		const comparison = recat ? null : parseComparison(text, today, categoryLabel, taughtWords);
		const structured = comparison || recat ? null : parseSearch(text, today, categoryLabel, taughtWords);
		return { raw, text, fixes, remembered: !!remembered, recat, comparison, structured };
	});

	/**
	 * Lost: two words or more, and words left that no label holds (« combien en bouffe hier »: the
	 * period is read, « combien en bouffe » is not); the AI may help.
	 */
	const lost = $derived.by(() => {
		const r = reading;
		if (!uiState.paletteOpen || r.recat || r.comparison || r.raw.split(/\s+/).length < 2 || !relayConfig()) return false;
		const f = fold(r.structured ? r.structured.text : r.text).trim();
		return !!f && !getTransactions().some((tx) => transactionSearchText(tx).includes(f));
	});

	let ai = $state<{ key: string; status: 'asking' | 'done' | 'failed'; requete?: string; mots?: Record<string, CategoryId> } | null>(null);

	/** Bumped by « réessayer »: asks the AI again for the same sentence. */
	let aiAttempt = $state(0);

	/**
	 * One AI request at a time, after a 600 ms pause: a new sentence, a closed palette or a retry
	 * aborts the one running, which frees the relay at once.
	 */
	$effect(() => {
		aiAttempt;
		if (!lost) return;
		const raw = reading.raw;
		const key = sentenceKey(raw);
		if (untrack(() => ai?.key) === key) return;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			ai = { key, status: 'asking' };
			const merchants = [...spending.merchants].sort((a, b) => b.count - a.count).slice(0, 60).map((m) => m.name);
			const answer = await askSearchAi(raw, todayIso(), merchants, controller.signal);
			if (controller.signal.aborted) {
				if (ai?.key === key && ai.status === 'asking') ai = null;
				return;
			}
			if (ai?.key !== key) return;
			const words = { ...taughtWords, ...(answer?.mots ?? {}) };
			const usable = answer && answer.requete && (parseComparison(answer.requete, todayIso(), categoryLabel, words) || parseSearch(answer.requete, todayIso(), categoryLabel, words));
			ai = usable && fold(answer.requete) !== fold(reading.text) ? { key, status: 'done', requete: answer.requete, mots: answer.mots } : { key, status: 'failed' };
		}, 600);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	});

	/** The AI's row: reading, its rewrite (Enter keeps it for good), or a retry. */
	function aiItems(): PaletteItem[] {
		if (!lost || ai?.key !== sentenceKey(reading.raw)) return [];
		const raw = reading.raw;
		if (ai.status === 'asking') return [{ id: 'ai-reading', group: 'Recherche', label: `L’IA lit « ${raw} »…`, hint: 'quelques secondes', keepOpen: true, run: () => {} }];
		if (ai.status === 'failed') return [{ id: 'ai-failed', group: 'Recherche', label: 'L’IA n’a pas trouvé de recherche dans cette phrase', hint: 'réessayer', keepOpen: true, run: () => {
						ai = null;
						aiAttempt++;
					} }];
		const { requete, mots } = ai;
		return [
			{
				id: 'ai-rewrite',
				group: 'Recherche',
				label: `IA : ${requete}`,
				hint: 'Entrée : utiliser et retenir',
				keepOpen: true,
				run: () => learnRewrite(raw, requete!, mots ?? {})
			}
		];
	}

	/**
	 * Results grouped and scored for the query: the instant answer of a search in everyday words,
	 * then Pages and Actions by fuzzy match on the label, categories and merchants whose name holds
	 * the query, and single operations by fuzzy match on label + note (top 8).
	 */
	const results = $derived.by((): PaletteItem[] => {
		const q = query.trim().toLowerCase();
		const items = staticItems().filter((i) => !i.module || isModuleActive(i.module));
		if (!q) {
			const recents = recentState.searches.map(
				(r): PaletteItem => ({
					id: `recent-${r}`,
					group: 'Récents',
					label: r,
					hint: 'rechercher à nouveau',
					keepOpen: true,
					run: () => (query = r),
					onRemove: () => forgetSearch(r)
				})
			);
			return [...recents, ...viewItems(''), ...items];
		}
		const { raw, text: understood, fixes, remembered, recat, comparison, structured } = reading;
		const fq = fold(understood);
		const typed = understood.toLowerCase();
		const keep = () => learnFixes(fixes);
		const structuredItems: PaletteItem[] = [...aiItems()];
		const understoodItems: PaletteItem[] = [];
		if (fixes.length || remembered)
			understoodItems.push({
				id: 'understood',
				group: 'Recherche',
				label: `≈ ${understood}`,
				hint: remembered ? 'compris grâce à l’IA, retenu' : fixes.map((f) => `${f.from} → ${f.to}`).join(', '),
				keepOpen: true,
				run: () => {
					keep();
					query = understood;
				}
			});
		if (recat) {
			const item = recategoriseItem(recat.text, recat.categoryId);
			structuredItems.push({
				...item,
				run: () => {
					keep();
					item.run();
				}
			});
		}
		if (comparison) {
			const byLeft = new Map<string, MerchantShare>();
			const byRight = new Map<string, MerchantShare>();
			const a = answer(comparison.left, byLeft);
			const b = answer(comparison.right, byRight);
			const [x, y] = [Math.abs(a.total), Math.abs(b.total)];
			const change = y > 0 ? Math.round(((x - y) / y) * 100) : null;
			const open = (s: SearchQuery) => () => {
				keep();
				rememberSearch(raw);
				uiState.txFilter = { from: s.from, to: s.to, minAmount: s.min, maxAmount: s.max, search: s.text, categoryId: s.categoryId, type: s.type };
				navigate('/transactions');
			};
			structuredItems.push(
				{
					id: 'compare',
					group: 'Recherche',
					label: `${comparison.left.chips.join(' · ')}  vs  ${comparison.rightChips.join(' · ')}`,
					hint: `${change === null ? '' : `${change > 0 ? '+' : change < 0 ? '−' : ''}${Math.abs(change)} % · `}${sensitiveEUR(x)} contre ${sensitiveEUR(y)}`,
					bars: [x, y],
					run: open(comparison.left)
				},
				{
					id: 'compare-right',
					group: 'Recherche',
					label: `Ouvrir ${comparison.rightChips.join(' · ')}`,
					hint: `${plural(b.count, 'opération')} · ${signed(b.total)}`,
					run: open(comparison.right)
				},
				...whyItems(comparison.left, comparison.right, byLeft, byRight, a.total + b.total <= 0, open)
			);
		}
		if (structured) {
			const r = answer(structured);
			structuredItems.push({
				id: 'tx-filter',
				group: 'Recherche',
				label: structured.chips.join(' · '),
				hint: r.count ? `${plural(r.count, 'opération')} · ${signed(r.total)}` : 'aucune opération',
				run: () => {
					keep();
					rememberSearch(raw);
					uiState.txFilter = { from: structured.from, to: structured.to, minAmount: structured.min, maxAmount: structured.max, search: structured.text, categoryId: structured.categoryId, type: structured.type };
					navigate('/transactions');
				}
			});
		}

		const withScore = items
			.map((item) => ({ item, m: fuzzy(item.label, typed) }))
			.filter((x): x is { item: PaletteItem; m: { score: number; matches: number[] } } => x.m !== null)
			.sort((a, b) => a.m.score - b.m.score)
			.map(({ item, m }) => ({ ...item, matches: m.matches }));

		const catItems: PaletteItem[] =
			fq.length < 2
				? []
				: CATEGORIES.filter((c) => fold(c.label).includes(fq)).map((c): PaletteItem => {
						const at = fold(c.label).indexOf(fq);
						const row = spending.byCat.get(c.id) ?? [];
						const month = spending.months.at(-1)!;
						return {
							id: `cat-${c.id}`,
							group: 'Catégories',
							label: c.label,
							matches: Array.from({ length: fq.length }, (_, i) => at + i),
							hint: `${sensitiveEUR(Math.max(0, row.at(-1) ?? 0))} ce mois`,
							spark: row.map((v) => Math.max(0, v)),
							run: () => {
								uiState.txFilter = { categoryId: c.id, from: `${month}-01`, to: new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10) };
								navigate('/transactions');
							}
						};
					});

		const merchantItems: PaletteItem[] =
			fq.length < 2
				? []
				: spending.merchants
						.filter((m) => fold(m.name).includes(fq))
						.sort((a, b) => b.count - a.count)
						.slice(0, 4)
						.map((m): PaletteItem => {
							const at = fold(m.name).indexOf(fq);
							return {
								id: `merchant-${m.name}`,
								group: 'Marchands',
								label: m.name,
								matches: Array.from({ length: fq.length }, (_, i) => at + i),
								hint: `${plural(m.count, 'opération')} · ${signed(m.total)} sur 6 mois`,
								spark: m.months,
								run: () => {
									rememberSearch(m.name);
									uiState.txFilter = { search: merchantSearchQuery(m.sample) };
									navigate('/transactions');
								}
							};
						});

		const txItems = getTransactions()
					.map((tx) => {
						const label = cleanLabel(tx.remittance_information);
						const m = fuzzy(`${label} ${tx.note ?? ''}`, typed);
						return m ? { tx, label, m } : null;
					})
					.filter((x): x is NonNullable<typeof x> => x !== null)
					.sort((a, b) => a.m.score - b.m.score)
					.slice(0, 8)
					.map(({ tx, label, m }): PaletteItem => {
						const amount = signedAmount(tx);
						return {
							id: `tx-${txKey(tx)}`,
							group: 'Transactions',
							label,
							matches: m.matches.filter((i) => i < label.length),
							hint: `${tx.booking_date ? formatDate(tx.booking_date) : 'En cours'} · ${signed(amount)}`,
							run: () => {
								rememberSearch(raw);
								uiState.txFilter = { openKey: txKey(tx) };
								navigate('/transactions');
							}
						};
					});

		return [...structuredItems, ...understoodItems, ...viewItems(fq), ...withScore, ...catItems, ...merchantItems, ...txItems];
	});

	/** Grouped for display (fixed group order). */
	const grouped = $derived.by((): { group: Group; items: { item: PaletteItem; flatIndex: number }[] }[] => {
		const order: Group[] = ['Recherche', 'Récents', 'Vues', 'Pages', 'Catégories', 'Marchands', 'Actions', 'Apparence', 'Transactions'];
		const out: { group: Group; items: { item: PaletteItem; flatIndex: number }[] }[] = [];
		results.forEach((item, flatIndex) => {
			let g = out.find((x) => x.group === item.group);
			if (!g) {
				g = { group: item.group, items: [] };
				out.push(g);
			}
			g.items.push({ item, flatIndex });
		});
		return out.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
	});

	// On open: reset + focus; when results change: back to the top
	$effect(() => {
		if (uiState.paletteOpen) {
			query = '';
			activeIndex = 0;
			void tick().then(() => inputEl?.focus());
		}
	});

	$effect(() => {
		results.length;
		activeIndex = 0;
	});

	function close() {
		uiState.paletteOpen = false;
	}

	function runItem(item: PaletteItem) {
		if (!item.keepOpen) close();
		item.run();
		if (item.keepOpen) inputEl?.focus();
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			activeIndex = results.length > 0 ? (activeIndex + 1) % results.length : 0;
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			activeIndex = results.length > 0 ? (activeIndex - 1 + results.length) % results.length : 0;
		} else if (e.key === 'Enter') {
			e.preventDefault();
			const item = results[activeIndex];
			if (item) runItem(item);
		}
	}

	/** Splits the label into highlighted segments. */
	function parts(label: string, matches: number[] | undefined): { text: string; hit: boolean }[] {
		if (!matches || matches.length === 0) return [{ text: label, hit: false }];
		const hitSet = new Set(matches);
		const out: { text: string; hit: boolean }[] = [];
		for (let i = 0; i < label.length; i++) {
			const hit = hitSet.has(i);
			const last = out[out.length - 1];
			if (last && last.hit === hit) last.text += label[i];
			else out.push({ text: label[i]!, hit });
		}
		return out;
	}
</script>

{#if uiState.paletteOpen}
	<!-- Backdrop: light blur, click = close -->
	<div
		class="palette-backdrop fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]"
		role="presentation"
		onclick={(e) => {
			if (e.target === e.currentTarget) close();
		}}
		onkeydown={onKeydown}
	>
		<div
			class="palette-panel w-full max-w-xl overflow-hidden rounded-2xl border shadow-2xl"
			style="border-color: var(--border); background-color: var(--surface);"
			role="dialog"
			aria-modal="true"
			aria-label="Palette de commandes"
			use:modal={{ onEscape: close }}
		>
			<!-- Search field -->
			<div class="flex items-center gap-3 border-b px-4" style="border-color: var(--border-subtle);">
				<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--text-secondary)" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" class="shrink-0">
					<circle cx="11" cy="11" r="7" />
					<path d="m20 20-3.5-3.5" />
				</svg>
				<input
					bind:this={inputEl}
					bind:value={query}
					type="text"
					placeholder="Pages, marchands, catégories, ou « lidl > 30 septembre »…"
					class="h-12 w-full bg-transparent text-sm outline-none placeholder:text-[var(--text-secondary)]"
					aria-label="Rechercher une commande"
				/>
				<kbd class="shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] text-secondary" style="border-color: var(--border);">
					Esc
				</kbd>
			</div>

			<!-- Grouped results -->
			<div class="max-h-[46vh] overflow-y-auto p-2">
				{#each grouped as g (g.group)}
					<p class="label-plain px-3 pt-2.5 pb-1.5">{g.group}</p>
					{#each g.items as { item, flatIndex } (item.id)}
						{@const active = flatIndex === activeIndex}
						<button
							type="button"
							class="press flex w-full cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition-colors duration-100 {active
								? ''
								: 'text-secondary'}"
							style={active ? 'background-color: var(--accent-soft); color: var(--text);' : ''}
							onmouseenter={() => (activeIndex = flatIndex)}
							onclick={() => runItem(item)}
						>
							<span class="min-w-0 flex-1 truncate">
								{#each parts(item.label, item.matches) as part, i (i)}
									{#if part.hit}<span class="font-semibold" style="color: var(--accent);">{part.text}</span>{:else}{part.text}{/if}
								{/each}
							</span>
							{#if item.spark && item.spark.some((v) => v > 0)}
								<Sparkline values={item.spark} width={48} height={16} />
							{/if}
							{#if item.bars}
								{@const top = Math.max(...item.bars) || 1}
								<span class="vs-bars" aria-hidden="true">
									<span style="width: {(item.bars[0] / top) * 100}%; background-color: var(--accent);"></span>
									<span style="width: {(item.bars[1] / top) * 100}%; background-color: var(--text-secondary); opacity: 0.45;"></span>
								</span>
							{/if}
							{#if item.hint}
								<span class="meta-xs shrink-0 tabular">{item.hint}</span>
							{/if}
							{#if item.onRemove}
								<span
									role="button"
									tabindex="-1"
									class="meta-xs shrink-0 rounded px-1 hover:bg-[var(--surface-hover)]"
									title="Oublier cette recherche"
									onclick={(e) => {
										e.stopPropagation();
										item.onRemove?.();
									}}
									onkeydown={() => {}}>✕</span
								>
							{/if}
						</button>
					{/each}
				{:else}
					<p class="px-3 py-8 text-center text-sm text-secondary">Aucun résultat pour « {query} ».</p>
				{/each}
			</div>

			<!-- Keyboard help -->
			<div class="meta-xs flex items-center gap-4 border-t px-4 py-2" style="border-color: var(--border-subtle);">
				<span>↑↓ naviguer</span>
				<span>↵ exécuter</span>
				<span>Esc fermer</span>
			</div>
		</div>
	</div>
{/if}

<style>
	.vs-bars {
		display: flex;
		width: 48px;
		flex-shrink: 0;
		flex-direction: column;
		gap: 2px;
	}
	.vs-bars span {
		height: 4px;
		min-width: 2px;
		border-radius: 2px;
	}
	/* Animated open/close: backdrop fade + panel scale (150 ms) */
	.palette-backdrop {
		background-color: color-mix(in srgb, var(--bg) 60%, transparent);
		backdrop-filter: blur(6px);
		animation: palette-fade 150ms ease-out backwards;
	}

	.palette-panel {
		animation: palette-pop 150ms ease-out backwards;
		box-shadow: var(--shadow-soft, 0 1px 2px rgba(0, 0, 0, 0.25));
	}

	@keyframes palette-fade {
		from {
			opacity: 0;
		}
	}

	@keyframes palette-pop {
		from {
			opacity: 0;
			transform: scale(0.97) translateY(-6px);
		}
	}
</style>
