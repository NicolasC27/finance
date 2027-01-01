import { persistJson } from './storage';

/**
 * Display settings of the Transactions page (#311, #321–#324), saved with the data
 * (`budget:tx-display`), on by default except the folds: lighter rows without changing what they say.
 */

export interface TxDisplay {
	/** Category as coloured text, the select showing on hover and focus. */
	categoryText: boolean;
	/** Account badge only on the accounts other than the main one. */
	smartBadges: boolean;
	/** Sorted by date: a header per day (weekday, net) instead of the date column. */
	dayHeaders: boolean;
	/** One signed amount column instead of Débit / Crédit. */
	oneAmount: boolean;
	/** Swile and culture voucher lines: the shop alone, the explanation in the tooltip. */
	lightVouchers: boolean;
	/** One bank account listed by date: its end-of-day balance on each day header (#321). */
	endBalance: boolean;
	/** ↻ on the rows of a fixed recurring debit (#322). */
	recurringMark: boolean;
	/** Debits of a merchant seen 3+ times folded into their latest row (#323). */
	foldRepeats: boolean;
	/** Edge on the operations unseen at the last visit (#324). */
	newMarks: boolean;
	/** Payment method glyph on the merchant mark (#327). */
	paymentIcon: boolean;
	/** Date rail on the right edge of the list (#330, trial). */
	dateRail: boolean;
	/** Debits of the next 7 days above the list (#334). */
	upcomingBand: boolean;
	/** Labels without their town and legal form (#346). */
	shortLabels: boolean;
	/** Band and dotted leader on the current row (#349). */
	readingRuler: boolean;
	/** Rows outside the current month faded while the whole period is listed (#352). */
	focusMonth: boolean;
	/** Last list view chosen. */
	view: 'liste' | 'fil' | 'changes';
}

const KEY = 'budget:tx-display';
const DEFAULTS: TxDisplay = { categoryText: true, smartBadges: true, dayHeaders: true, oneAmount: true, lightVouchers: true, endBalance: true, recurringMark: true, foldRepeats: false, newMarks: true, paymentIcon: true, dateRail: true, upcomingBand: true, shortLabels: true, readingRuler: true, focusMonth: true, view: 'liste' };
const FLAGS = ['categoryText', 'smartBadges', 'dayHeaders', 'oneAmount', 'lightVouchers', 'endBalance', 'recurringMark', 'foldRepeats', 'newMarks', 'paymentIcon', 'dateRail', 'upcomingBand', 'shortLabels', 'readingRuler', 'focusMonth'] as const;
export type TxFlag = (typeof FLAGS)[number];

function load(): TxDisplay {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<TxDisplay>;
		const out = { ...DEFAULTS };
		for (const k of FLAGS) if (typeof v[k] === 'boolean') out[k] = v[k];
		if (v.view === 'fil' || v.view === 'liste' || v.view === 'changes') out.view = v.view;
		return out;
	} catch {
		return { ...DEFAULTS };
	}
}

export const txDisplay = $state<TxDisplay>(load());

export function setTxDisplay(patch: Partial<TxDisplay>): void {
	Object.assign(txDisplay, patch);
	persistJson(KEY, { ...txDisplay });
}

/** Settings of the popover (#331): short label, group, and the hint shown as a tooltip. */
export const TX_DISPLAY_OPTIONS: readonly { key: TxFlag; label: string; group: 'lignes' | 'reperes' | 'liste'; hint: string }[] = [
	{ key: 'categoryText', label: 'Catégorie en texte', group: 'lignes', hint: 'La liste des catégories apparaît au survol' },
	{ key: 'smartBadges', label: 'Compte s’il change', group: 'lignes', hint: 'Pas de badge pour le compte principal' },
	{ key: 'oneAmount', label: 'Un seul montant', group: 'lignes', hint: 'Une colonne signée au lieu de Débit et Crédit' },
	{ key: 'lightVouchers', label: 'Swile allégé', group: 'lignes', hint: 'Lignes Swile et chèques culture : la boutique seule, le détail au survol' },
	{ key: 'shortLabels', label: 'Libellés courts', group: 'lignes', hint: 'Sans la ville ni la forme juridique (« Lyon LIDL » → « LIDL ») ; le libellé complet au survol' },
	{ key: 'readingRuler', label: 'Règle de lecture', group: 'lignes', hint: 'La ligne sous la souris ou le curseur en bande, avec des pointillés jusqu’à la colonne suivante' },
	{ key: 'recurringMark', label: '↻ Récurrents', group: 'reperes', hint: 'Abonnements, loyer, assurances : prochaine date et hausse de prix au survol' },
	{ key: 'newMarks', label: 'Nouvelles', group: 'reperes', hint: 'Liseré sur les opérations arrivées depuis ta dernière visite' },
	{ key: 'paymentIcon', label: 'Moyen de paiement', group: 'reperes', hint: 'Carte, prélèvement, virement… ; clic sur l’icône pour filtrer' },
	{ key: 'endBalance', label: 'Solde du jour', group: 'reperes', hint: 'Solde en fin de journée quand un seul compte est affiché' },
	{ key: 'dayHeaders', label: 'En-tête par jour', group: 'liste', hint: 'Un en-tête par jour avec son total, au lieu de la colonne Date' },
	{ key: 'upcomingBand', label: 'À venir', group: 'liste', hint: 'Les prélèvements des 7 prochains jours au-dessus de la liste' },
	{ key: 'foldRepeats', label: 'Regrouper les achats', group: 'liste', hint: '3 achats ou plus chez un commerçant dans le mois : une ligne' },
	{ key: 'dateRail', label: 'Barre des dates', group: 'liste', hint: 'À droite : clic sur un mois pour y aller (essai)' },
	{ key: 'focusMonth', label: 'Focus mois', group: 'liste', hint: 'Sur toute la période, les lignes des autres mois s’estompent un peu ; nettes au survol' }
];

export const TX_GROUPS = [
	{ id: 'lignes', label: 'Lignes' },
	{ id: 'reperes', label: 'Repères' },
	{ id: 'liste', label: 'Liste' }
] as const;

/** Presets of the popover: every setting given. */
export const TX_PRESETS: readonly { id: string; label: string; title: string; values: Record<TxFlag, boolean> }[] = [
	{
		id: 'compact',
		label: 'Compact',
		title: 'Le moins de repères possible, achats répétés regroupés',
		values: { categoryText: true, smartBadges: true, dayHeaders: false, oneAmount: true, lightVouchers: true, endBalance: false, recurringMark: false, foldRepeats: true, newMarks: true, paymentIcon: false, dateRail: true, upcomingBand: false, shortLabels: true, readingRuler: true, focusMonth: true }
	},
	{ id: 'equilibre', label: 'Équilibré', title: 'Les réglages de départ', values: Object.fromEntries(FLAGS.map((k) => [k, DEFAULTS[k]])) as Record<TxFlag, boolean> },
	{
		id: 'detaille',
		label: 'Détaillé',
		title: 'Tout visible : catégorie en liste, tous les badges, Débit et Crédit',
		values: { categoryText: false, smartBadges: false, dayHeaders: true, oneAmount: false, lightVouchers: false, endBalance: true, recurringMark: true, foldRepeats: false, newMarks: true, paymentIcon: true, dateRail: true, upcomingBand: true, shortLabels: false, readingRuler: true, focusMonth: false }
	}
];

/** Preset the settings match, 'perso' otherwise. */
export function currentPreset(d: TxDisplay): string {
	return TX_PRESETS.find((p) => FLAGS.every((k) => p.values[k] === d[k]))?.id ?? 'perso';
}

export function applyPreset(id: string): void {
	const p = TX_PRESETS.find((x) => x.id === id);
	if (p) setTxDisplay({ ...p.values });
}
