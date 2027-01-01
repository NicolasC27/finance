import { PFU_BY_YEAR } from './cryptoTax';
import { TAX_RULES, type TaxRulesTable } from './incomeTaxRules';
import { LIVRET_A_RATES } from './inflation';
import { USURY } from './lendingRules';
import { PASS } from './savingsPlan';

/**
 * Official figures written in the code that go out of date on a known day: what is missing on
 * `today`. Each one is due a few days after its usual publication, so a missing figure shows up
 * (tests/yearlyFigures.test.ts) instead of an old one being used in silence.
 */

export interface StaleFigure {
	/** What is out of date, in French (shown as is). */
	label: string;
	/** File holding the figure. */
	file: string;
}

export interface FigureTables {
	flatTax: Readonly<Record<number, number>>;
	ceiling: Readonly<Record<number, number>>;
	incomeTax: TaxRulesTable;
	/** First day of the usury table. */
	usurySince: string;
	/** First day of the latest Livret A rate. */
	livretASince: string;
}

const KNOWN: FigureTables = {
	flatTax: PFU_BY_YEAR,
	ceiling: PASS,
	incomeTax: TAX_RULES,
	usurySince: USURY.since,
	livretASince: LIVRET_A_RATES.at(-1)!.depuis
};

/** First day of the quarter holding a day. */
const quarterStart = (iso: string): string => `${iso.slice(0, 5)}${String(Math.floor((Number(iso.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')}-01`;

const daysBefore = (iso: string, days: number): string => new Date(Date.parse(`${iso}T12:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

/** The Livret A rate is set every 1 February and 1 August, even when it does not change. */
function livretADue(iso: string): string {
	const year = Number(iso.slice(0, 4));
	return iso >= `${year}-08-01` ? `${year}-08-01` : iso >= `${year}-02-01` ? `${year}-02-01` : `${year - 1}-08-01`;
}

/** Figures out of date on a day (YYYY-MM-DD), empty when all of them are current. */
export function staleFigures(today: string, t: FigureTables = KNOWN): StaleFigure[] {
	const year = Number(today.slice(0, 4));
	const settled = daysBefore(today, 15);
	const lastIncome = t.incomeTax[Number(settled.slice(0, 4)) - 1];
	const out: StaleFigure[] = [];
	if (t.flatTax[year] === undefined) out.push({ label: `Taux de la flat tax ${year}`, file: 'src/lib/cryptoTax.ts' });
	if (t.ceiling[year] === undefined) out.push({ label: `Plafond de la Sécurité sociale ${year}`, file: 'src/lib/savingsPlan.ts' });
	if (!lastIncome || lastIncome.provisional) out.push({ label: `Barème de l’impôt sur les revenus ${Number(settled.slice(0, 4)) - 1}`, file: 'src/lib/incomeTaxRules.ts' });
	if (t.usurySince < quarterStart(settled)) out.push({ label: 'Taux d’usure du trimestre', file: 'src/lib/lendingRules.ts' });
	if (t.livretASince < livretADue(settled)) out.push({ label: 'Taux du Livret A', file: 'src/lib/inflation.ts' });
	return out;
}
