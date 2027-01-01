import type { Transaction } from './types';
import { formatEUR, formatEURCompact, monthKeyOf } from './format';
import { isBudgetFlow, wholeChangePct, type CatOf } from './totals';
import { signedAmount } from './data';
import { flowKind } from './flow';

/**
 * Written captions of the « Magazine » design (#229): one sentence under a chart or a figure,
 * composed from numbers the page already shows. Nothing is invented: every clause comes from an
 * input, and a clause is dropped when its input is missing. Pure functions, French output.
 */

export interface MonthCaptionInput {
	/** Month name in lowercase ('octobre'). */
	monthName: string;
	/** The calendar month is over: « en octobre », otherwise « au 3 » / « ce mois ». */
	closed: boolean;
	/** Current month: last day with data (the previous month is compared at the same day). */
	cutoffDay: number | null;
	/** Net spending of the month. */
	spent: number;
	/** Net spending of the previous month, at the same day for a current month; null without data. */
	previousSpent: number | null;
	previousMonthName: string | null;
	/** Category with the biggest net spending. */
	topCategory: { label: string; amount: number } | null;
	/** Biggest single expense of the month. */
	biggest: { label: string; amount: number } | null;
}

function when(input: Pick<MonthCaptionInput, 'monthName' | 'closed' | 'cutoffDay'>): string {
	if (input.closed) return `en ${input.monthName}`;
	return input.cutoffDay ? `au ${input.cutoffDay} ${input.monthName}` : 'ce mois';
}

/** « Tu as dépensé 178 € au 3 octobre, surtout en Alimentation (63 €) ; 132 % de plus qu’au 3 septembre. » */
export function monthCaption(input: MonthCaptionInput): string | null {
	if (input.spent <= 0) return null;
	const parts: string[] = [`Tu as dépensé ${formatEURCompact(input.spent)} ${when(input)}`];
	if (input.topCategory && input.topCategory.amount > 0) {
		parts.push(`, surtout en ${input.topCategory.label} (${formatEURCompact(input.topCategory.amount)})`);
	}
	if (input.biggest && input.biggest.amount > 0) {
		parts.push(` ; la plus grosse dépense : ${input.biggest.label}, ${formatEUR(input.biggest.amount)}`);
	}
	if (input.previousSpent !== null && input.previousSpent > 0 && input.previousMonthName) {
		const pct = wholeChangePct(input.previousSpent, input.spent);
		if (pct !== null && pct !== 0) {
			const ref = input.cutoffDay && !input.closed ? `qu’au ${input.cutoffDay} ${input.previousMonthName}` : `qu’en ${input.previousMonthName}`;
			parts.push(` ; ${Math.abs(pct)} % de ${pct < 0 ? 'moins' : 'plus'} ${ref}`);
		} else if (pct === 0) {
			parts.push(` ; autant qu’en ${input.previousMonthName}`);
		}
	}
	return `${parts.join('')}.`;
}

/**
 * Biggest single expense of a month (spending categories only), labelled by `labelOf` so the lede
 * names the merchant the way the lists do (listLabel: « Lyon LIDL », not the raw bank label).
 */
export function biggestSpend(txs: readonly Transaction[], monthKey: string, catOf: CatOf, labelOf: (tx: Transaction) => string): { label: string; amount: number } | null {
	let worst: Transaction | null = null;
	for (const tx of txs) {
		if (!isBudgetFlow(tx) || monthKeyOf(tx.booking_date) !== monthKey) continue;
		if (signedAmount(tx) >= 0 || (worst && signedAmount(tx) >= signedAmount(worst))) continue;
		if (flowKind(catOf(tx)) !== 'expense') continue;
		worst = tx;
	}
	return worst ? { label: labelOf(worst), amount: -signedAmount(worst) } : null;
}

export interface SpentTeaserInput {
	/** Amount already formatted (privacy mask applied by the caller). */
	amount: string;
	/** Month name in lowercase ('octobre'). */
	monthName: string;
	/** The month shown is the calendar month: « ce mois » instead of its name. */
	current: boolean;
}

/** Accueil teaser of the table of contents: « 178 € dépensés en octobre », « 0 € dépensés ce mois ». */
export function spentTeaser(input: SpentTeaserInput): string {
	return `${input.amount} dépensés ${input.current ? 'ce mois' : `en ${input.monthName}`}`;
}

export interface EnvelopesCaptionInput {
	spent: number;
	budgeted: number;
	/** Labels of the envelopes past their budget. */
	over: readonly string[];
	/** Days left in the month (null for a closed month). */
	daysLeft: number | null;
}

/** « 178 € dépensés sur 2 860 € d’enveloppes ; il reste 2 682 € pour 28 jours ; Alimentation est dépassée. » */
export function envelopesCaption(input: EnvelopesCaptionInput): string | null {
	if (input.budgeted <= 0) return null;
	const left = input.budgeted - input.spent;
	const parts: string[] = [`${formatEURCompact(input.spent)} dépensés sur ${formatEURCompact(input.budgeted)} d’enveloppes`];
	if (left >= 0) {
		parts.push(` ; il reste ${formatEURCompact(left)}${input.daysLeft && input.daysLeft > 0 ? ` pour ${input.daysLeft} jour${input.daysLeft > 1 ? 's' : ''}` : ''}`);
	} else {
		parts.push(` ; le mois dépasse les enveloppes de ${formatEURCompact(-left)}`);
	}
	if (input.over.length === 1) parts.push(` ; ${input.over[0]} est dépassée`);
	else if (input.over.length > 1) parts.push(` ; ${input.over.length} enveloppes sont dépassées (${input.over.join(', ')})`);
	return `${parts.join('')}.`;
}

export interface SavingsCaptionInput {
	/** Months kept in the average. */
	months: number;
	/** Average net savings per month. */
	average: number;
	/** Savings rate in %, null without income. */
	rate: number | null;
	/** Best month: name and net savings, null when none is positive. */
	best: { monthName: string; amount: number } | null;
}

/** « Sur 6 mois, tu gardes en moyenne 410 € par mois, soit 18 % des revenus ; le meilleur mois : juin (980 €). » */
export function savingsCaption(input: SavingsCaptionInput): string | null {
	if (input.months < 2) return null;
	const kept = input.average >= 0 ? `tu gardes en moyenne ${formatEURCompact(input.average)} par mois` : `il manque en moyenne ${formatEURCompact(-input.average)} par mois`;
	const parts: string[] = [`Sur ${input.months} mois, ${kept}`];
	if (input.rate !== null && input.average >= 0) parts.push(`, soit ${Math.round(input.rate)} % des revenus`);
	if (input.best && input.best.amount > 0) parts.push(` ; le meilleur mois : ${input.best.monthName} (${formatEURCompact(input.best.amount)})`);
	return `${parts.join('')}.`;
}

export interface MonthSavingsCaptionInput {
	/** « juillet 2026 » */
	monthName: string;
	/** Net savings of the month. */
	savings: number;
	/** Savings rate of the month in %, null without income. */
	rate: number | null;
	/** The statement stops before the end of the month. */
	partial: boolean;
}

/** « En juillet 2026, tu gardes 1 750 €, soit 54 % des revenus du mois. » */
export function monthSavingsCaption(input: MonthSavingsCaptionInput): string {
	const kept = input.savings >= 0 ? `tu gardes ${formatEURCompact(input.savings)}` : `il manque ${formatEURCompact(-input.savings)}`;
	const rate = input.rate !== null && input.savings >= 0 ? `, soit ${Math.round(input.rate)} % des revenus du mois` : '';
	return `En ${input.monthName}, ${kept}${rate}${input.partial ? ' ; relevé partiel' : ''}.`;
}

export interface ScheduleCaptionInput {
	monthName: string;
	/** Fixed charges per month (recurring outflows brought to one month). */
	charges: number;
	/** Still to come before the end of the month. */
	left: number;
	/** Number of deadlines still to come. */
	count: number;
	overdue: number;
	/** Share of the usual net pay, in %, null without a pay. */
	payShare: number | null;
}

/** « Tes charges fixes font 1 240 € par mois, 41 % de la paie ; il reste 11 prélèvements d’ici la fin d’octobre, 1 196 € en tout ; 1 en retard. » */
export function scheduleCaption(input: ScheduleCaptionInput): string | null {
	if (input.charges <= 0 && input.count === 0) return null;
	const parts: string[] = [];
	if (input.charges > 0) {
		parts.push(`Tes charges fixes font ${formatEURCompact(input.charges)} par mois${input.payShare !== null ? `, ${input.payShare} % de la paie` : ''}`);
	}
	if (input.count > 0) {
		parts.push(`${parts.length ? ' ; il' : 'Il'} reste ${input.count} prélèvement${input.count > 1 ? 's' : ''} d’ici la fin ${withDe(input.monthName)}, ${formatEURCompact(input.left)} en tout`);
	}
	if (input.overdue > 0) parts.push(` ; ${input.overdue} en retard`);
	return `${parts.join('')}.`;
}

/** « d’octobre », « de mars » */
function withDe(monthName: string): string {
	return /^[aeiouyàâéèêëîïôöûüœ]/i.test(monthName) ? `d’${monthName}` : `de ${monthName}`;
}

export interface ListCaptionInput {
	shown: number;
	total: number;
	credit: number;
	debit: number;
	filtered: boolean;
}

/** « 143 opérations affichées sur 612 ; 3 210 € reçus, 2 980 € dépensés sur la sélection. » */
export function listCaption(input: ListCaptionInput): string | null {
	if (input.total === 0) return null;
	const shown = input.shown === input.total ? `${input.total} opération${input.total > 1 ? 's' : ''}` : `${input.shown} opération${input.shown > 1 ? 's' : ''} affichée${input.shown > 1 ? 's' : ''} sur ${input.total}`;
	return `${shown} ; ${formatEURCompact(input.credit)} reçus, ${formatEURCompact(input.debit)} dépensés${input.filtered ? ' sur la sélection' : ''}.`;
}

export interface CarCaptionInput {
	/** Average cost of the car per month since its purchase. */
	perMonth: number;
	/** That cost per kilometre at the average yearly mileage of the readings; null without readings. */
	perKm: number | null;
	/** The cost counts the loss of value (otherwise only the money that left the account). */
	countsLoss: boolean;
	/** Biggest cost item and its amount per month; null drops the clause. */
	top: { label: string; amount: number } | null;
}

/** « Ta voiture te coûte 365 € par mois, environ 0,28 € par kilomètre ; premier poste : mensualités du crédit, 171 €. » */
export function carCaption(input: CarCaptionInput): string | null {
	if (input.perMonth <= 0) return null;
	const perKm = input.perKm !== null && input.perKm > 0 ? `, environ ${input.perKm.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € par kilomètre` : '';
	const lead = `Ta voiture te coûte ${formatEURCompact(input.perMonth)} par mois${input.countsLoss ? ', perte de valeur comprise' : ''}${perKm}`;
	if (!input.top || input.top.amount <= 0) return `${lead}.`;
	return `${lead} ; premier poste : ${input.top.label.charAt(0).toLowerCase()}${input.top.label.slice(1)}, ${formatEURCompact(input.top.amount)}.`;
}

export interface ProjectionCaptionInput {
	/** Years from today (0 = today). */
	years: number;
	/** Projected net worth at that horizon, with the scenario. */
	value: number;
	/** Gap with today's course at that horizon (0 without a change). */
	gap: number;
	/** Monthly savings behind the projection, named when there is no gap; null drops the clause. */
	savings: number | null;
}

/** « 286 681 € de patrimoine dans 20 ans ; 46 169 € de moins que sans le scénario. » */
export function projectionCaption(input: ProjectionCaptionInput): string {
	const when = input.years <= 0 ? 'aujourd’hui' : `dans ${input.years} an${input.years > 1 ? 's' : ''}`;
	const lead = `${formatEURCompact(input.value)} de patrimoine ${when}`;
	const gap = Math.round(input.gap);
	if (gap !== 0) return `${lead} ; ${formatEURCompact(Math.abs(gap))} de ${gap > 0 ? 'plus' : 'moins'} que sans le scénario.`;
	if (input.savings !== null && input.savings > 0 && input.years > 0) return `${lead} ; à ${formatEURCompact(input.savings)} d’épargne par mois.`;
	return `${lead}.`;
}

export interface CryptoCaptionInput {
	/** Portfolio value today. */
	value: number;
	/** Gain since the start (value + withdrawals − deposits); null without a ledger or when it is out of date. */
	gain: number | null;
	/** Deposits since the start. */
	invested: number | null;
	/** The gain in % of the deposits, as the page computes it. */
	gainPct: number | null;
	/** Today's move in euros; null when a price lacks its change of the day. */
	day: number | null;
}

/** « 3 836 € gagnés pour 8 008 € d’apports (+48 %) ; +133 € aujourd’hui. » */
export function cryptoCaption(input: CryptoCaptionInput): string | null {
	const known = input.gain !== null && input.invested !== null && input.invested > 0;
	if (!known && input.value <= 0) return null;
	const pct = input.gainPct !== null && Math.round(input.gainPct) !== 0 ? ` (${input.gainPct > 0 ? '+' : '−'}${Math.abs(Math.round(input.gainPct))} %)` : '';
	const lead = known ? `${formatEURCompact(Math.abs(input.gain!))} ${input.gain! >= 0 ? 'gagnés' : 'perdus'} pour ${formatEURCompact(input.invested!)} d’apports${pct}` : `${formatEURCompact(input.value)} en crypto`;
	const day = input.day === null || Math.round(input.day) === 0 ? '' : ` ; ${input.day > 0 ? '+' : '−'}${formatEURCompact(Math.abs(input.day))} aujourd’hui`;
	return `${lead}${day}.`;
}

export interface CryptoDayCaptionInput {
	/** The day under the cursor, already written (« 21 avr. 2026 »). */
	dateLabel: string;
	/** Portfolio value that day and today, from the same curve. */
	value: number;
	today: number;
}

/** « Le 21 avr. 2026, le portefeuille valait 11 124 € ; 720 € de moins qu’aujourd’hui. » */
export function cryptoDayCaption(input: CryptoDayCaptionInput): string {
	const gap = Math.round(input.today) - Math.round(input.value);
	const rest = gap === 0 ? 'autant qu’aujourd’hui' : `${formatEURCompact(Math.abs(gap))} de ${gap > 0 ? 'moins' : 'plus'} qu’aujourd’hui`;
	return `Le ${input.dateLabel}, le portefeuille valait ${formatEURCompact(input.value)} ; ${rest}.`;
}
