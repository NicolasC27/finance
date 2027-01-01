import type { Payslip, VoucherCostRatio, VoucherCredit } from './portage';
import { claimValue, WAWASHI_FEE_RATE, YEARLY_FEES, type ClaimView } from './wawashi';

/**
 * Yearly benefits review (#269), pure and testable. The umbrella company pays the benefits from
 * the turnover without social charges; the same money paid as salary would have given `ratio` € of
 * net per euro. For each benefit: what it was worth, what it really cost in net salary, the gain.
 * - meal vouchers: both parts of the year's payslips; the employee part is taken from the net pay
 *   (1 € for 1 €), the employer part from the turnover;
 * - culture vouchers: credits loaded that year, less what resales gave up; the yearly fee is paid
 *   from the turnover too;
 * - Wawashi: claims paid back by the year's transfers, plus 5 % fee and the yearly fee.
 */

export type PerkKind = 'tr' | 'culture' | 'wawashi';

export interface PerkLine {
	kind: PerkKind;
	label: string;
	/** What the benefit was worth to me (€). */
	value: number;
	/** Turnover it took (€): what would have become salary. */
	turnover: number;
	/** Net pay given up for it (meal vouchers' employee part), € for €. */
	fromNet: number;
	/** Real cost in net salary, after or before income tax. */
	cost: number;
	costBeforeTax: number;
	gain: number;
	gainBeforeTax: number;
	/** How it was reckoned (tooltip). */
	detail: string;
}

export interface PerksReview {
	year: string;
	lines: PerkLine[];
	value: number;
	cost: number;
	gain: number;
	gainBeforeTax: number;
}

export interface PerksInput {
	year: string;
	payslips: readonly Payslip[];
	cultureCredits: readonly Pick<VoucherCredit, 'date' | 'montant'>[];
	/** Value given up on culture vouchers resold that year (face value − money received). */
	resaleLoss: readonly { date: string; amount: number }[];
	wawashi: readonly ClaimView[];
	ratio: VoucherCostRatio | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const eur = (n: number) => `${n.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

function line(kind: PerkKind, label: string, value: number, turnover: number, fromNet: number, ratio: VoucherCostRatio, detail: string): PerkLine {
	const cost = r2(fromNet + turnover * ratio.afterTax);
	const costBeforeTax = r2(fromNet + turnover * ratio.beforeTax);
	return { kind, label, value: r2(value), turnover: r2(turnover), fromNet: r2(fromNet), cost, costBeforeTax, gain: r2(value - cost), gainBeforeTax: r2(value - costBeforeTax), detail };
}

/** Year of the day a Wawashi claim was paid back (bank day, else the transfer's creation). */
function paidYear(c: ClaimView): string | null {
	if (c.step !== 'paid' && c.step !== 'sent') return null;
	return (c.paidOn ?? c.withdrawal?.createdAt ?? '').slice(0, 4) || null;
}

/** The year's review; null without a cost ratio (no payslip with its activity statement). */
export function perksReview(input: PerksInput): PerksReview | null {
	const { year, ratio } = input;
	if (!ratio) return null;
	const lines: PerkLine[] = [];
	const slips = input.payslips.filter((p) => p.mois.startsWith(year) && p.titresRestaurant && p.titresRestaurant.nombre > 0);
	if (slips.length) {
		const employee = slips.reduce((s, p) => s + p.titresRestaurant!.partSalariale, 0);
		const employer = slips.reduce((s, p) => s + p.titresRestaurant!.partPatronale, 0);
		const count = slips.reduce((s, p) => s + p.titresRestaurant!.nombre, 0);
		lines.push(line('tr', 'Titres-restaurant', employee + employer, employer, employee, ratio, `${count} titres sur ${slips.length} paie${slips.length > 1 ? 's' : ''} : ${eur(employee)} pris sur ton net, ${eur(employer)} sur le chiffre d’affaires sans charges.`));
	}
	const credits = input.cultureCredits.filter((c) => c.date.startsWith(year) && c.montant > 0);
	if (credits.length) {
		const loaded = credits.reduce((s, c) => s + c.montant, 0);
		const lost = input.resaleLoss.filter((x) => x.date.startsWith(year)).reduce((s, x) => s + x.amount, 0);
		lines.push(line('culture', 'Chèques culture', loaded - lost, loaded + YEARLY_FEES.culture, 0, ratio, `${eur(loaded)} chargés${lost > 0.005 ? `, ${eur(lost)} de décote sur les reventes` : ''} ; coût : les chèques + ${eur(YEARLY_FEES.culture)} de frais annuels, sur le chiffre d’affaires.`));
	}
	const paid = input.wawashi.filter((c) => paidYear(c) === year);
	if (paid.length) {
		const refunded = paid.reduce((s, c) => s + claimValue(c), 0);
		lines.push(line('wawashi', 'Wawashi', refunded, refunded * (1 + WAWASHI_FEE_RATE) + YEARLY_FEES.wawashi, 0, ratio, `${paid.length} dépense${paid.length > 1 ? 's' : ''} remboursée${paid.length > 1 ? 's' : ''} (${eur(refunded)}) ; coût : + ${Math.round(WAWASHI_FEE_RATE * 100)} % de frais et ${eur(YEARLY_FEES.wawashi)} par an, sur le chiffre d’affaires.`));
	}
	if (!lines.length) return null;
	const sum = (f: (l: PerkLine) => number) => r2(lines.reduce((s, l) => s + f(l), 0));
	return { year, lines, value: sum((l) => l.value), cost: sum((l) => l.cost), gain: sum((l) => l.gain), gainBeforeTax: sum((l) => l.gainBeforeTax) };
}

/** Years with something to review, newest first (payslips with meal vouchers, culture credits, Wawashi refunds). */
export function perkYears(input: Omit<PerksInput, 'year' | 'ratio' | 'resaleLoss'>): string[] {
	const years = new Set<string>();
	for (const p of input.payslips) if (p.titresRestaurant?.nombre) years.add(p.mois.slice(0, 4));
	for (const c of input.cultureCredits) if (c.montant > 0) years.add(c.date.slice(0, 4));
	for (const c of input.wawashi) {
		const y = paidYear(c);
		if (y) years.add(y);
	}
	return [...years].sort().reverse();
}
