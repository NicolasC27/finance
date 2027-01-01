import type { WithholdingMonth } from './incomeTax';

/**
 * The income tax return box by box (#297), from the estimate of the Impôt page: what to check or
 * type in each box of form 2042 for the income year, read (from payslips and statements) or ≈
 * estimated, with why.
 */

export interface TaxBox {
	box: string;
	label: string;
	value: number;
	/** Shown instead of the amount (a box to tick). */
	text?: string;
	estimated: boolean;
	note: string;
}

export interface BoxInput {
	year: number;
	past: boolean;
	months: readonly WithholdingMonth[];
	before: { taxable: number; withheld: number; estimated: boolean; months: number };
	benefits: { taxable: number; withheld: number; estimated: boolean };
	portageTaxable: number;
	homeHelp: { cost: number; advance: number; operations: number };
	/** Paid into an individual PER during the year (typed), 0 without any. */
	retirementPayments?: number;
	/** Crypto disposals of the year (form 2086), null without any. */
	crypto?: { gain: number; exempt: boolean; disposals: number } | null;
	/** First day of an account held abroad (Kraken), null without one. */
	foreignSince?: string | null;
}

const r0 = (n: number) => Math.round(n);

export function declarationBoxes(i: BoxInput): TaxBox[] {
	const guessed = i.months.some((m) => m.projected || m.missing);
	const out: TaxBox[] = [];
	const salaries = i.before.taxable + i.portageTaxable;
	if (salaries > 0)
		out.push({
			box: '1AJ',
			label: 'Salaires (net imposable)',
			value: r0(salaries),
			estimated: i.before.estimated || guessed || !i.past,
			note: [i.portageTaxable > 0 && 'fiches de paie du portage', i.before.months > 0 && (i.before.estimated ? `≈ ${i.before.months} mois avant le portage, estimés sur les virements` : `${i.before.months} mois avant le portage, saisis`), guessed && 'mois sans fiche de paie projetés'].filter(Boolean).join(' · ') + ' · la déclaration préremplie doit donner le même total'
		});
	if (i.benefits.taxable > 0) out.push({ box: '1AP', label: 'Allocations chômage', value: r0(i.benefits.taxable), estimated: i.benefits.estimated, note: i.benefits.estimated ? 'en partie estimé sur les virements France Travail' : 'lu sur les relevés France Travail' });
	const withheld = i.months.reduce((s, m) => s + m.withheld, 0) + i.before.withheld + i.benefits.withheld;
	if (withheld > 0) out.push({ box: '8HV', label: 'Prélèvement à la source déjà payé', value: r0(withheld), estimated: guessed || i.before.estimated || i.benefits.estimated || !i.past, note: 'préremplie par les impôts : vérifie seulement' });
	if (i.homeHelp.cost > 0) out.push({ box: '7DB', label: 'Emploi d’un salarié à domicile', value: r0(i.homeHelp.cost), estimated: false, note: `${i.homeHelp.operations} paiement${i.homeHelp.operations > 1 ? 's' : ''} de l’année, au coût total${i.homeHelp.advance > 0 ? ' : avance immédiate URSSAF comprise (les impôts la retirent)' : ''}` });
	if (i.retirementPayments && i.retirementPayments > 0) out.push({ box: '6NS', label: 'Versements sur un PER', value: r0(i.retirementPayments), estimated: false, note: 'saisi sur cette page · déduit du revenu dans la limite du plafond épargne retraite de ton avis' });
	if (i.crypto && !i.crypto.exempt && Math.round(i.crypto.gain) !== 0) {
		const gain = i.crypto.gain > 0;
		out.push({ box: gain ? '3AN' : '3BN', label: gain ? 'Plus-value nette sur actifs numériques' : 'Moins-value nette sur actifs numériques', value: r0(Math.abs(i.crypto.gain)), estimated: !i.past, note: `résultat du formulaire 2086 (${i.crypto.disposals} cession${i.crypto.disposals > 1 ? 's' : ''} Kraken, méthode 150 VH bis) · cours du jour de chaque cession : compare avec ton relevé` });
	}
	if (i.foreignSince && i.foreignSince <= `${i.year}-12-31`) out.push({ box: '8UU', label: 'Compte détenu à l’étranger', value: 0, text: 'à cocher', estimated: false, note: 'compte Kraken (hors de France) : coche 8UU et remplis le formulaire 3916-bis, même sans vente dans l’année' });
	return out;
}

/** The boxes as text to paste beside the online return. */
export const boxesText = (year: number, boxes: readonly TaxBox[]): string => [`Déclaration des revenus ${year}`, ...boxes.map((b) => `${b.box} · ${b.label} : ${b.text ?? `${b.estimated ? '≈ ' : ''}${b.value.toLocaleString('fr-FR')} €`}`)].join('\n');
