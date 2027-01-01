/**
 * InfoPortage savings plans (#427), as the employer decision of 2026-01-12 sets them: a PEI
 * (locked five years) and a PERECO-I (until retirement) held at AXA. The consultant pays in and a
 * match of three times that payment is taken from their own turnover, free of charges and income
 * tax apart from CSG/CRDS, plus a « forfait social » also taken from the turnover. Pure and
 * testable; the yearly figures follow the social security ceiling (PASS): add each new year in
 * December.
 */

export type PlanId = 'pei' | 'pereco';

/** Annual social security ceiling (PASS) by year, the legal base of the match ceilings. */
export const PASS: Readonly<Record<number, number>> = { 2025: 47_100, 2026: 48_060, 2027: 48_900 };

export interface PlanRules {
	label: string;
	/** Most the match may reach in a year, as a share of the PASS (%). */
	ceilingShare: number;
	/** « Forfait social » on the match, taken from the turnover on top of it (%). */
	levy: number;
	/** When the money comes out. */
	lock: string;
}

export const PLANS: Readonly<Record<PlanId, PlanRules>> = {
	pei: { label: 'PEI', ceilingShare: 8, levy: 20, lock: 'bloqué 5 ans, libéré si ton contrat s’arrête, pour un mariage ou un PACS, ou l’achat de ta résidence principale' },
	pereco: { label: 'PERECO-I', ceilingShare: 16, levy: 16, lock: 'bloqué jusqu’à la retraite, libéré pour l’achat de ta résidence principale ; ton versement est déductible du revenu imposable' }
};

/** The match is this many times the voluntary payment. */
export const MATCH_RATE = 3;

/** CSG/CRDS taken off the match (%). */
export const MATCH_SOCIAL = 9.7;

/** Months of seniority before the plans open. */
export const SENIORITY_MONTHS = 3;

/** Payments allowed in a year, per plan. */
export const PAYMENTS_PER_YEAR = 2;

/** A payment starts between these days of a month, never in the closed months. */
export const WINDOW = { from: 5, to: 20, closedMonths: [1, 12] as readonly number[] } as const;

const r2 = (n: number) => Math.round(n * 100) / 100;
const pad = (n: number) => String(n).padStart(2, '0');

/** PASS of a year; a year not listed yet takes the last one known (`exact` false). */
export function passFor(year: number): { value: number; year: number; exact: boolean } {
	if (PASS[year] !== undefined) return { value: PASS[year], year, exact: true };
	const known = Object.keys(PASS).map(Number).sort((a, b) => a - b);
	const last = known.filter((y) => y < year).at(-1) ?? known[0]!;
	return { value: PASS[last]!, year: last, exact: false };
}

/** Most the match of a plan may reach in a year (€). */
export const matchCeiling = (plan: PlanId, year: number): number => r2((passFor(year).value * PLANS[plan].ceilingShare) / 100);

/** A payment made on a plan, as the user notes it. */
export interface PlanPayment {
	id: string;
	/** AAAA-MM-JJ. */
	date: string;
	plan: PlanId;
	voluntary: number;
	match: number;
}

export interface CeilingLeft {
	ceiling: number;
	used: number;
	left: number;
	/** Payments noted this year on the plan, and how many are still allowed. */
	count: number;
	countLeft: number;
}

/** What is left of a plan's yearly match ceiling once the payments noted that year are taken off. */
export function ceilingLeft(plan: PlanId, year: number, payments: readonly PlanPayment[]): CeilingLeft {
	const mine = payments.filter((p) => p.plan === plan && p.date.startsWith(`${year}-`));
	const ceiling = matchCeiling(plan, year);
	const used = r2(mine.reduce((s, p) => s + p.match, 0));
	const countLeft = Math.max(0, PAYMENTS_PER_YEAR - mine.length);
	return { ceiling, used, left: countLeft > 0 ? Math.max(0, r2(ceiling - used)) : 0, count: mine.length, countLeft };
}

/** First day the plans are open to someone who entered the company on `entry`. */
export function eligibleFrom(entry: string): string {
	const y = Number(entry.slice(0, 4));
	const m = Number(entry.slice(5, 7)) - 1 + SENIORITY_MONTHS;
	const year = y + Math.floor(m / 12);
	const month = (m % 12) + 1;
	const day = Math.min(Number(entry.slice(8, 10)), new Date(Date.UTC(year, month, 0)).getUTCDate());
	return `${year}-${pad(month)}-${pad(day)}`;
}

export interface PaymentWindow {
	/** Today is inside it. */
	open: boolean;
	from: string;
	to: string;
}

/**
 * The window open on this day to give the match instructions, else the next one. `confirmedUntil`
 * is a later last day the employer confirmed for the window under way (the 25th instead of the
 * 20th, for instance): it extends that window and nothing after it.
 */
export function paymentWindow(today: string, confirmedUntil?: string | null): PaymentWindow {
	if (confirmedUntil && today <= confirmedUntil) {
		const usual = paymentWindow(today);
		if (usual.open) return { ...usual, to: usual.to > confirmedUntil ? usual.to : confirmedUntil };
		if (usual.from > confirmedUntil) return { open: true, from: today, to: confirmedUntil };
		return { ...usual, to: usual.to > confirmedUntil ? usual.to : confirmedUntil };
	}
	let year = Number(today.slice(0, 4));
	let month = Number(today.slice(5, 7));
	for (let i = 0; i < 14; i++) {
		const from = `${year}-${pad(month)}-${pad(WINDOW.from)}`;
		const to = `${year}-${pad(month)}-${pad(WINDOW.to)}`;
		if (!WINDOW.closedMonths.includes(month) && today <= to) return { open: today >= from, from, to };
		month = month === 12 ? 1 : month + 1;
		if (month === 1) year++;
	}
	return { open: false, from: today, to: today };
}

/**
 * Payslip the match is taken from (AAAA-MM): the employer takes it from the turnover of the month
 * the instructions are given in, so that month's pay is the smaller one.
 */
export const payslipMonthOf = (date: string): string => date.slice(0, 7);

/** Days of the following month in which the voluntary payment is wired, as the employer asks. */
export const WIRE_DAYS = { from: 3, to: 7 } as const;

/** When the voluntary payment of instructions given on `date` is wired: early the next month. */
export function wireWindow(date: string): { from: string; to: string } {
	const y = Number(date.slice(0, 4));
	const m = Number(date.slice(5, 7));
	const month = m === 12 ? `${y + 1}-01` : `${y}-${pad(m + 1)}`;
	return { from: `${month}-${pad(WIRE_DAYS.from)}`, to: `${month}-${pad(WIRE_DAYS.to)}` };
}

export type WindowState = 'closed' | 'early' | 'past' | 'open' | 'ahead';

export interface MonthWindow {
	/** AAAA-MM. */
	month: string;
	/** closed: no payment that month; early: before the seniority is reached; past, open or ahead otherwise. */
	state: WindowState;
	from: string;
	to: string;
}

/** The twelve months of a year, each with its payment window and where it stands on this day. */
export function yearWindows(year: number, today: string, eligibleOn: string | null): MonthWindow[] {
	return Array.from({ length: 12 }, (_, i): MonthWindow => {
		const month = `${year}-${pad(i + 1)}`;
		const from = `${month}-${pad(WINDOW.from)}`;
		const to = `${month}-${pad(WINDOW.to)}`;
		const waiting = !!eligibleOn && today < eligibleOn;
		const state: WindowState = WINDOW.closedMonths.includes(i + 1) ? 'closed' : eligibleOn && to < eligibleOn ? 'early' : today > to ? 'past' : today >= from && !waiting ? 'open' : 'ahead';
		return { month, state, from, to };
	});
}

export interface PlanQuote {
	match: number;
	/** What the consultant wires: a third of the match. */
	voluntary: number;
	/** « Forfait social » taken from the turnover on top of the match. */
	levy: number;
	/** Turnover the match uses: the match and its forfait social. */
	turnover: number;
	/** CSG/CRDS taken off the match. */
	social: number;
	/** Match that ends up invested. */
	invested: number;
	/** Everything placed on the plan: the match invested and the voluntary payment. */
	placed: number;
}

/** What a match of `match` € on a plan takes and gives. */
export function planQuote(plan: PlanId, match: number): PlanQuote {
	const m = Math.max(0, match);
	const levy = r2((m * PLANS[plan].levy) / 100);
	const social = r2((m * MATCH_SOCIAL) / 100);
	const voluntary = r2(m / MATCH_RATE);
	const invested = r2(m - social);
	return { match: r2(m), voluntary, levy, turnover: r2(m + levy), social, invested, placed: r2(invested + voluntary) };
}

/** What 1 € of salary cost (gross plus employer charges) gives the consultant, from one payslip. */
export interface SalaryPerCost {
	/** Month of the payslip (AAAA-MM). */
	month: string;
	/** Net salary before income tax. */
	netBeforeTax: number;
	/** Net taxable salary. */
	taxable: number;
	/** Withholding tax rate of that payslip (%), 0 when it shows none. */
	pasRate: number;
	/** Salary cost of that month (€): the turnover left for the pay once fees, vouchers and reserve were taken. */
	cost: number;
}

/** Salary the same turnover would have paid: net before income tax, and the taxable part of it. */
export function salaryGivenUp(turnover: number, ratio: SalaryPerCost): { netBeforeTax: number; taxable: number } {
	return { netBeforeTax: r2(turnover * ratio.netBeforeTax), taxable: r2(turnover * ratio.taxable) };
}

export interface PlanFund {
	id: string;
	name: string;
	kind: 'FCPE' | 'SICAV' | 'Grille';
	/** Entry fee on what is placed (%), null when the employer decision gives none. */
	entryFee: number | null;
	/** Plans the fund is open to (all of them when absent). */
	plans?: readonly PlanId[];
	/** Risk and return level of the fund sheet, 1 (lowest) to 7; absent for the age-based grid. */
	risk?: number;
	/** Shortest holding period the sheet recommends (months). */
	holdMonths?: number;
	/** Ongoing charges a year (%), null when the sheet gives none. */
	yearlyFee?: number | null;
	category?: string;
}

/** Day of the AXA fund sheet the risk levels, holding periods and yearly fees come from (document 42b). */
export const FUND_SHEET_DATE = '2021-04-30';

/** Funds of the plans and their entry fees (employer decision of 12 January 2026, article 1.7). */
export const FUNDS: readonly PlanFund[] = [
	{ id: 'europe-actions', name: 'AXA Génération Europe Actions 2R', kind: 'FCPE', entryFee: 2.5, risk: 6, holdMonths: 96, yearlyFee: 0.6, category: 'Actions Europe, ISR' },
	{ id: 'vitalite', name: 'AXA Génération Vitalité 2R', kind: 'FCPE', entryFee: 2.5, risk: 5, holdMonths: 72, yearlyFee: 2.59, category: 'Diversifié, ISR' },
	{ id: 'long-terme', name: 'AXA ES Long Terme 2R', kind: 'FCPE', entryFee: 2.5, risk: 4, holdMonths: 96, yearlyFee: null, category: 'Diversifié' },
	{ id: 'equilibre', name: 'AXA Génération Équilibre 2R', kind: 'FCPE', entryFee: 2.5, risk: 4, holdMonths: 48, yearlyFee: 1.2, category: 'Diversifié, ISR' },
	{ id: 'tempere-solidaire', name: 'AXA Génération Tempéré Solidaire 2R', kind: 'FCPE', entryFee: null, risk: 4, holdMonths: 36, yearlyFee: 0.77, category: 'Diversifié, solidaire et ISR' },
	{ id: 'euro-obligations', name: 'AXA Génération Euro Obligations 2R', kind: 'FCPE', entryFee: 1, risk: 3, holdMonths: 36, yearlyFee: 0.4, category: 'Obligations euro, ISR' },
	{ id: 'monetaire', name: 'Capital Monétaire 2R', kind: 'FCPE', entryFee: 0.5, risk: 1, holdMonths: 3, yearlyFee: 0.1, category: 'Monétaire euro, ISR' },
	{ id: 'r-co-valor', name: 'R-co Valor F', kind: 'SICAV', entryFee: 2.5, risk: 6, holdMonths: 60, yearlyFee: 2.03, category: 'Diversifié flexible' },
	{ id: 'mandarine-unique', name: 'Mandarine Unique Small & Mid Caps Europe R', kind: 'SICAV', entryFee: 2.5, risk: 6, holdMonths: 96, yearlyFee: 2.63, category: 'Actions Europe, petites et moyennes valeurs' },
	{ id: 'framlington-microcap', name: 'AXA WF Framlington Europe ex-UK MicroCap A', kind: 'SICAV', entryFee: 2.5, risk: 6, holdMonths: 96, yearlyFee: 2.31, category: 'Actions Europe, très petites valeurs' },
	{ id: 'aedificandi', name: 'AXA Aedificandi A', kind: 'SICAV', entryFee: 2.5, risk: 6, holdMonths: 60, yearlyFee: 1.68, category: 'Actions euro, immobilier coté' },
	{ id: 'horizon-equilibre', name: 'Gestion par Horizon Équilibre', kind: 'Grille', entryFee: null, plans: ['pereco'] }
];

/** Where a payment goes when the form names no fund (AXA form, « Comment verser ? »). */
export const DEFAULT_FUND: Readonly<Record<PlanId, string>> = { pei: 'monetaire', pereco: 'horizon-equilibre' };

/** Funds a plan is open to. */
export const fundsOf = (plan: PlanId): PlanFund[] => FUNDS.filter((f) => !f.plans || f.plans.includes(plan));

/** Funds of a plan from the safest to the riskiest, then by holding period; the age-based grid, which has no level, comes last. */
export function fundsByRisk(plan: PlanId): PlanFund[] {
	return [...fundsOf(plan)].sort((a, b) => (a.risk ?? 8) - (b.risk ?? 8) || (a.holdMonths ?? 0) - (b.holdMonths ?? 0));
}

/** « plus de 3 mois », « plus de 4 ans ». */
export function holdText(months: number): string {
	return months < 12 ? `plus de ${months} mois` : `plus de ${Math.round(months / 12)} an${months >= 24 ? 's' : ''}`;
}

/** The fund picked for a plan, else the plan's default one. */
export const fundOf = (plan: PlanId, picked?: string | null): PlanFund => fundsOf(plan).find((f) => f.id === picked) ?? FUNDS.find((f) => f.id === DEFAULT_FUND[plan])!;

/** Highest entry fee of the list (%): what is counted for a fund without a rate. */
export const MAX_ENTRY_FEE = Math.max(...FUNDS.map((f) => f.entryFee ?? 0));

/** Entry fee counted on a plan for the fund picked, or its default fund (%). */
export const entryFeeOf = (plan: PlanId, picked?: string | null): number => fundOf(plan, picked).entryFee ?? MAX_ENTRY_FEE;

/** Yearly fixed fees taken from the turnover (€ excl. VAT), the years a plan gets a payment: the employer's file fee per plan, and AXA's account fee for one plan or both. */
export const PLAN_FEES = { file: 20, account: [0, 12, 18] } as const;

/** Turnover the fixed fees take when `plans` get a payment, given the plans already paid this year. */
export function fixedFees(plans: readonly PlanId[], paid: readonly PlanId[]): number {
	const before = new Set(paid);
	const after = new Set([...paid, ...plans]);
	return (after.size - before.size) * PLAN_FEES.file + PLAN_FEES.account[after.size]! - PLAN_FEES.account[before.size]!;
}

/** Voluntary payments noted on the PERECO-I that are wired in `year`: deductible from that year's income (€). */
export function deductibleNoted(payments: readonly PlanPayment[], year: number): number {
	return r2(payments.filter((p) => p.plan === 'pereco' && wireWindow(p.date).from.startsWith(`${year}-`)).reduce((sum, p) => sum + p.voluntary, 0));
}

/** What a noted payment still takes from a pay to come. */
export interface PendingPay {
	/** Payslip month (AAAA-MM). */
	month: string;
	turnover: number;
	netBeforeTax: number;
	taxable: number;
	/** Withholding tax no longer taken (€). */
	withheldLess: number;
	/** What the pay loses: net before tax, minus that withholding. */
	payLess: number;
}

/**
 * The noted payments whose payslip is not read yet, summed per payslip month: the turnover they
 * take (match, forfait social, fixed fees once a year per plan) and the salary it would have paid.
 * A payslip read for the month already carries the cut, so the payment no longer counts. A month
 * cannot give more than the turnover that makes its pay.
 */
export function pendingPays(payments: readonly PlanPayment[], readMonths: ReadonlySet<string>, ratio: SalaryPerCost | null): PendingPay[] {
	if (!ratio) return [];
	const turnover = new Map<string, number>();
	const paid = new Map<string, PlanId[]>();
	for (const p of [...payments].sort((a, b) => a.date.localeCompare(b.date))) {
		const year = p.date.slice(0, 4);
		const before = paid.get(year) ?? [];
		const month = payslipMonthOf(p.date);
		if (!readMonths.has(month)) turnover.set(month, (turnover.get(month) ?? 0) + planQuote(p.plan, p.match).turnover + fixedFees([p.plan], before));
		paid.set(year, [...before, p.plan]);
	}
	return [...turnover].sort(([a], [b]) => a.localeCompare(b)).map(([month, t]) => {
		const given = salaryGivenUp(Math.min(t, ratio.cost), ratio);
		const withheldLess = r2((given.taxable * ratio.pasRate) / 100);
		return { month, turnover: r2(t), ...given, withheldLess, payLess: r2(given.netBeforeTax - withheldLess) };
	});
}
