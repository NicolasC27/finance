import { COLLECTION_THRESHOLD, INSTALMENT_THRESHOLD, type TaxYearRules } from './incomeTaxRules';

/**
 * Income tax estimate (pure, testable): taxable salaries after the 10 % deduction (or actual
 * expenses), family quotient with its cap, progressive scale, décote, reductions; then the
 * withholding already taken and still to come against that tax, which gives the regularisation
 * of the next September (or a refund) and the rate that would avoid it.
 */

export interface Household {
	couple: boolean;
	children: number;
}

export interface TaxInput {
	/** Net taxable salary of the year per person (one entry, two for a couple). */
	salaries: readonly number[];
	/** Actual professional expenses per person instead of the 10 % deduction (null = 10 %). */
	actualExpenses?: readonly (number | null)[];
	/** Other income taxed on the scale (already net). */
	otherIncome: number;
	/** Payments deducted from the overall income (individual PER), €. */
	deductible?: number;
	household: Household;
	/** Tax reductions and credits (€). */
	reductions: number;
	/** Refundable credits paid back even beyond the tax (home help), €; negative when an advance went beyond the credit and is clawed back. */
	credits?: number;
}

export interface BracketLine {
	from: number;
	to: number | null;
	rate: number;
	/** Tax of this bracket for one part. */
	tax: number;
}

export interface TaxResult {
	grossSalaries: number;
	deduction: number;
	/** Deductible payments taken off (never more than the income). */
	deductible: number;
	netIncome: number;
	parts: number;
	/** Income per part. */
	quotient: number;
	brackets: BracketLine[];
	/** Scale tax with every part, and with the base parts only (1 or 2). */
	taxWithParts: number;
	taxBaseParts: number;
	/** Tax after the family quotient cap. */
	grossTax: number;
	/** The cap limited the advantage of the children. */
	capped: boolean;
	decote: number;
	reductions: number;
	/** Tax due (0 under the collection threshold). */
	netTax: number;
	/** Refundable credits, and the tax once they are taken off (negative = refunded). */
	credits: number;
	afterCredits: number;
	/** Rate of the last bracket reached (without the children's parts when the cap applies). */
	marginalRate: number;
	/** netTax / net income (%). */
	averageRate: number;
}

const round = (n: number) => Math.round(n);

/** Tax parts: 1 alone, 2 as a couple; ½ for each of the first two children, 1 from the third; +½ for a single parent. */
export function taxParts(h: Household): number {
	const c = Math.max(0, Math.floor(h.children));
	const children = Math.min(c, 2) * 0.5 + Math.max(0, c - 2);
	return (h.couple ? 2 : 1) + children + (!h.couple && c > 0 ? 0.5 : 0);
}

/** Flat professional deduction of one salary: 10 % between the floor and the cap, never more than the salary. */
export function professionalDeduction(salary: number, rules: TaxYearRules): number {
	if (!(salary > 0)) return 0;
	return round(Math.min(salary, Math.min(rules.deduction.cap, Math.max(rules.deduction.floor, (salary * rules.deduction.rate) / 100))));
}

/** Scale tax for one part of `quotient` €, bracket by bracket. */
export function scaleLines(quotient: number, rules: TaxYearRules): BracketLine[] {
	const out: BracketLine[] = [];
	let from = 0;
	for (const b of rules.brackets) {
		const top = b.upTo ?? Infinity;
		const slice = Math.max(0, Math.min(quotient, top) - from);
		out.push({ from, to: b.upTo, rate: b.rate, tax: (slice * b.rate) / 100 });
		from = top;
	}
	return out;
}

const scaleTax = (income: number, parts: number, rules: TaxYearRules) => scaleLines(income / parts, rules).reduce((s, l) => s + l.tax, 0) * parts;

/** Income tax of the year, every step kept for display. */
export function computeTax(input: TaxInput, rules: TaxYearRules): TaxResult {
	const salaries = input.salaries.map((s) => Math.max(0, s));
	const grossSalaries = round(salaries.reduce((s, x) => s + x, 0));
	const deduction = salaries.reduce((s, x, i) => {
		const actual = input.actualExpenses?.[i];
		return s + (actual !== null && actual !== undefined && actual >= 0 ? Math.min(x, actual) : professionalDeduction(x, rules));
	}, 0);
	const beforeDeductible = Math.max(0, grossSalaries - deduction + Math.max(0, input.otherIncome));
	const deductible = Math.min(beforeDeductible, Math.max(0, input.deductible ?? 0));
	const netIncome = Math.floor(beforeDeductible - deductible);
	const parts = taxParts(input.household);
	const baseParts = input.household.couple ? 2 : 1;
	const taxWithParts = scaleTax(netIncome, parts, rules);
	const taxBaseParts = scaleTax(netIncome, baseParts, rules);
	const halfParts = Math.round((parts - baseParts) * 2);
	const singleParent = !input.household.couple && input.household.children > 0;
	const cap = singleParent ? rules.qfCapSingleParent + Math.max(0, halfParts - 2) * rules.qfCapPerHalfPart : halfParts * rules.qfCapPerHalfPart;
	const capped = taxBaseParts - taxWithParts > cap;
	const grossTax = round(capped ? taxBaseParts - cap : taxWithParts);
	const forfait = input.household.couple ? rules.decote.couple : rules.decote.single;
	const decote = round(Math.min(grossTax, Math.max(0, forfait - (rules.decote.rate / 100) * grossTax)));
	const reductions = Math.max(0, input.reductions);
	const due = Math.max(0, grossTax - decote - reductions);
	const netTax = due < COLLECTION_THRESHOLD ? 0 : round(due);
	const credits = round(input.credits ?? 0);
	const quotient = netIncome / parts;
	const brackets = scaleLines(quotient, rules);
	const marginalRate = [...(capped ? scaleLines(netIncome / baseParts, rules) : brackets)].reverse().find((l) => l.tax > 0)?.rate ?? 0;
	return {
		grossSalaries,
		deduction: round(deduction),
		deductible: round(deductible),
		netIncome,
		parts,
		quotient: round(quotient),
		brackets,
		taxWithParts: round(taxWithParts),
		taxBaseParts: round(taxBaseParts),
		grossTax,
		capped,
		decote,
		reductions,
		netTax,
		credits,
		afterCredits: netTax - credits,
		marginalRate,
		averageRate: netIncome > 0 ? Math.round((netTax / netIncome) * 1000) / 10 : 0
	};
}

export interface WhatIfIncome {
	result: TaxResult;
	/** Tax added by the extra income. */
	extraTax: number;
	/** Extra income once that tax is taken off. */
	kept: number;
	/** Tax − withheld, nothing more being withheld: > 0 to pay, < 0 refunded. */
	balance: number;
	/** Rate on the months left and the extra income that would bring the balance to zero (%), null without a month left. */
	rateToAvoid: number | null;
}

/** Rate on `taxable` that brings what was withheld up to the tax (%). */
const rateCovering = (tax: number, withheld: number, taxable: number) => Math.max(0, Math.round(((tax - withheld) / taxable) * 1000) / 10);

const withExtra = (input: TaxInput, extra: number): TaxInput => ({ ...input, salaries: input.salaries.map((s, i) => (i === 0 ? s + extra : s)) });

/** Most net taxable salary, to the euro, that still leaves the income per part below the next bracket; null in the top bracket. */
export function extraBeforeNextBracket(input: TaxInput, rules: TaxYearRules): { extra: number; rate: number } | null {
	const base = computeTax(input, rules);
	const next = base.brackets[base.brackets.findIndex((b) => b.to === null || base.quotient < b.to) + 1];
	if (!next) return null;
	const below = (extra: number) => computeTax(withExtra(input, extra), rules).quotient < next.from;
	let low = 0;
	let high = 5_000_000;
	if (below(high)) return null;
	while (high - low > 1) {
		const middle = Math.floor((low + high) / 2);
		if (below(middle)) low = middle;
		else high = middle;
	}
	return { extra: low, rate: next.rate };
}

/** The year again with `extra` € of net taxable salary for the first person, through the same calculation. */
export function whatIfIncome(input: TaxInput, rules: TaxYearRules, extra: number, reg: Pick<Regularisation, 'withheldSoFar' | 'withheldToCome' | 'remainingTaxable'>): WhatIfIncome {
	const before = computeTax(input, rules);
	const result = computeTax(withExtra(input, extra), rules);
	const extraTax = result.afterCredits - before.afterCredits;
	return { result, extraTax, kept: extra - extraTax, balance: Math.round(result.afterCredits - reg.withheldSoFar - reg.withheldToCome), rateToAvoid: reg.remainingTaxable > 0 ? rateCovering(result.afterCredits, reg.withheldSoFar, reg.remainingTaxable + extra) : null };
}

export interface WhatIfDeduction {
	result: TaxResult;
	/** Tax the payment takes off. */
	saved: number;
	/** What the payment really costs once that tax is taken off. */
	effort: number;
	/** Tax − withheld at the current rate: > 0 to pay, < 0 refunded. */
	balance: number;
}

const withDeductible = (input: TaxInput, amount: number): TaxInput => ({ ...input, deductible: (input.deductible ?? 0) + amount });

/** The year again with `amount` € more paid into a PER (deducted from the overall income), through the same calculation. */
export function whatIfDeduction(input: TaxInput, rules: TaxYearRules, amount: number, reg: Pick<Regularisation, 'withheldSoFar' | 'withheldToCome'>): WhatIfDeduction {
	const before = computeTax(input, rules);
	const result = computeTax(withDeductible(input, amount), rules);
	const saved = before.afterCredits - result.afterCredits;
	return { result, saved, effort: amount - saved, balance: Math.round(result.afterCredits - reg.withheldSoFar - reg.withheldToCome) };
}

/**
 * Smallest deductible payment, to the euro, that brings the income per part back to the bottom of
 * its bracket (no euro left taxed at its rate), and the rate of the bracket below; null in the
 * first bracket.
 */
export function deductionToLowerBracket(input: TaxInput, rules: TaxYearRules): { amount: number; rate: number; from: number } | null {
	const base = computeTax(input, rules);
	const index = base.brackets.findIndex((b) => b.to === null || base.netIncome / base.parts < b.to);
	const current = base.brackets[index];
	const below = base.brackets[index - 1];
	if (!current || !below) return null;
	const amount = Math.ceil(base.netIncome - current.from * base.parts);
	return amount > 0 ? { amount, rate: below.rate, from: current.rate } : null;
}

/** Home help (« emploi d'un salarié à domicile », art. 199 sexdecies CGI): a refundable credit of half the spending, within a cap. */
export const HOME_HELP = { rate: 50, cap: 12_000, perDependent: 1_500, maxCap: 15_000 } as const;

export interface HomeHelpCredit {
	/** Paid from the account. */
	spent: number;
	/** Real cost: what was paid, plus the half URSSAF already advanced on CESU+ payments. */
	cost: number;
	/** Credit already received through the CESU+ immediate advance. */
	advance: number;
	cap: number;
	/** Whole credit for the year, before the advance. */
	total: number;
	/** Credit still to come once the advance is taken off (negative: advance beyond the credit, clawed back). */
	credit: number;
}

/** CESU+ labels: the payment may go through the URSSAF immediate advance (an option of CESU+), the account then only paying half. */
export const CESU_PLUS = /\bCESU ?\+|AVANCE IMMEDIATE/i;

/**
 * Credit for the year's home help: 50 % of the real cost, capped at 12 000 € + 1 500 € per dependent child (15 000 € at most).
 * `advanced` is the part of `spent` paid with the immediate advance (CESU+): its real cost is twice that, its credit already received.
 */
export function homeHelpCredit(spent: number, children: number, advanced = 0): HomeHelpCredit {
	const cap = Math.min(HOME_HELP.maxCap, HOME_HELP.cap + Math.max(0, Math.round(children)) * HOME_HELP.perDependent);
	const paid = Math.max(0, spent);
	const half = Math.min(Math.max(0, advanced), paid);
	const cost = paid + half;
	const total = (Math.min(cost, cap) * HOME_HELP.rate) / 100;
	return { spent: round(paid), cost: round(cost), advance: round(half), cap, total: round(total), credit: round(total - half) };
}

const BENEFIT_LABEL = /\b(POLE ?EMPLOI|FRANCE ?TRAVAIL|ALLOCATIONS? ARE)\b/;

/** Is a credit an unemployment benefit (France Travail, ex-Pôle emploi), taxable like a salary? */
export function isUnemploymentBenefit(label: string): boolean {
	return BENEFIT_LABEL.test(label.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
}

/** Rate really applied (%, one decimal): what was withheld over the taxable amount, else `fallback`. */
export const effectiveRate = (withheld: number, taxable: number, fallback: number): number => (taxable > 0 ? Math.round((withheld / taxable) * 1000) / 10 : fallback);

/**
 * Income year to show by default: last year until October (declaration in May, regularisation in
 * September) as long as its notice has not been imported, else this year.
 */
export function defaultTaxYear(today: string, lastYearNoticeImported: boolean): number {
	const year = Number(today.slice(0, 4));
	return Number(today.slice(5, 7)) < 10 && !lastYearNoticeImported ? year - 1 : year;
}

export interface WithholdingMonth {
	/** YYYY-MM. */
	month: string;
	taxable: number;
	rate: number;
	withheld: number;
	/** Still to come: projected at the last payslip until December (its rate can still change). */
	projected: boolean;
	/** Already past but without payslip (missing between two, or not imported yet): estimated like the month before. */
	missing?: boolean;
	/** Net taxable taken off the projection by a cut already decided (savings plan match), €. */
	less?: number;
}

/** Months without payslip after which the estimate stops (the contract has probably ended). */
const STALE_MONTHS = 3;

const monthIndex = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7));

/**
 * Months of the year from the first payslip to December: each payslip as read; a month without
 * payslip before the last one, or after it but already past, estimated like the month before
 * (`missing`); months still to come projected at the last payslip (`projected`). Given `today`,
 * nothing is counted after a payslip three months old or more: the contract has probably ended
 * (a year already over then stops at its last payslip).
 */
export function projectMonths(payslips: readonly { month: string; taxable: number; rate: number; withheld: number }[], year: number, today?: string): WithholdingMonth[] {
	const own = payslips.filter((p) => p.month.startsWith(`${year}-`)).sort((a, b) => a.month.localeCompare(b.month));
	if (!own.length) return [];
	const lastRead = own[own.length - 1]!.month;
	const current = today ? today.slice(0, 7) : null;
	const stale = current !== null && monthIndex(current) - monthIndex(lastRead) >= STALE_MONTHS;
	const out: WithholdingMonth[] = [];
	let last = own[0]!;
	for (let m = Number(own[0]!.month.slice(5, 7)); m <= 12; m++) {
		const month = `${year}-${String(m).padStart(2, '0')}`;
		const p = own.find((x) => x.month === month);
		if (p) {
			last = p;
			out.push({ month, taxable: p.taxable, rate: p.rate, withheld: p.withheld, projected: false });
			continue;
		}
		if (month > lastRead && stale) break;
		const estimate = { month, taxable: last.taxable, rate: last.rate, withheld: Math.round(last.taxable * last.rate) / 100 };
		const past = month < lastRead || (current !== null && month < current);
		out.push(past ? { ...estimate, projected: false, missing: true } : { ...estimate, projected: true });
	}
	return out;
}

/**
 * The projected months with `less` € of net taxable salary taken off (by month, AAAA-MM), their
 * withholding following at their own rate: a cut already decided that the next payslips will
 * carry. Months read from a payslip are left as they are.
 */
export function lowerProjectedMonths(months: readonly WithholdingMonth[], less: ReadonlyMap<string, number>): WithholdingMonth[] {
	return months.map((m) => {
		const cut = m.projected ? Math.min(m.taxable, Math.max(0, less.get(m.month) ?? 0)) : 0;
		if (!(cut > 0)) return m;
		const taxable = Math.round((m.taxable - cut) * 100) / 100;
		return { ...m, taxable, withheld: Math.round(taxable * m.rate) / 100, less: cut };
	});
}

export interface Regularisation {
	/** Withheld on the payslips read and before them (€). */
	withheldSoFar: number;
	/** Still withheld until December at the current rate (€). */
	withheldToCome: number;
	/** Estimated tax − everything withheld: > 0 to pay next September, < 0 refunded. */
	balance: number;
	/** Paid in four instalments (September → December) when over 300 €. */
	instalments: number;
	/** Net taxable of the projected months, and the rate on them that would bring the balance to zero (%). */
	remainingTaxable: number;
	rateToAvoid: number | null;
}

/** Withholding against the estimated tax: what is left to pay (or refunded) and the rate that avoids it. */
export function regularisation(netTax: number, months: readonly WithholdingMonth[], before: { withheld: number }): Regularisation {
	const withheldSoFar = Math.round(before.withheld + months.filter((m) => !m.projected).reduce((s, m) => s + m.withheld, 0));
	const toCome = months.filter((m) => m.projected);
	const withheldToCome = Math.round(toCome.reduce((s, m) => s + m.withheld, 0));
	const balance = Math.round(netTax - withheldSoFar - withheldToCome);
	const remainingTaxable = Math.round(toCome.reduce((s, m) => s + m.taxable, 0));
	const rateToAvoid = remainingTaxable > 0 ? rateCovering(netTax, withheldSoFar, remainingTaxable) : null;
	return { withheldSoFar, withheldToCome, balance, instalments: balance > INSTALMENT_THRESHOLD ? 4 : balance > 0 ? 1 : 0, remainingTaxable, rateToAvoid };
}

export interface SettlementRange {
	/** Balance (> 0 to pay, < 0 refunded) at the lower and the upper end. */
	low: number;
	high: number;
	/** Payslips the two levels come from (YYYY-MM): the lowest and the highest of the year. */
	lowestMonth: string;
	highestMonth: string;
	/** Months without a payslip the range moves. */
	months: number;
}

/** Fewest payslips read before a range is drawn from them. */
const RANGE_MIN_PAYSLIPS = 3;

/** Under this spread (€) the range says nothing more than the estimate. */
const RANGE_MIN_SPREAD = 20;

/**
 * Where the settlement falls when every month without a payslip (projected or missing) is at the
 * lowest, then at the highest payslip read in the year, its withholding following at its own rate.
 * Null with fewer than three payslips read, no such month, or two ends a few euros apart.
 */
export function settlementRange(input: TaxInput, rules: TaxYearRules, months: readonly WithholdingMonth[], reg: Pick<Regularisation, 'withheldSoFar' | 'withheldToCome'>): SettlementRange | null {
	const read = months.filter((m) => !m.projected && !m.missing);
	const open = months.filter((m) => m.projected || m.missing);
	if (read.length < RANGE_MIN_PAYSLIPS || !open.length) return null;
	const lowest = read.reduce((a, b) => (b.taxable < a.taxable ? b : a));
	const highest = read.reduce((a, b) => (b.taxable > a.taxable ? b : a));
	const balanceAt = (level: number) => {
		const extra = open.reduce((sum, m) => sum + level - m.taxable, 0);
		const withheld = open.reduce((sum, m) => sum + ((level - m.taxable) * m.rate) / 100, 0);
		return Math.round(computeTax(withExtra(input, extra), rules).afterCredits - reg.withheldSoFar - reg.withheldToCome - withheld);
	};
	const ends = [balanceAt(lowest.taxable), balanceAt(highest.taxable)];
	const low = Math.min(...ends);
	const high = Math.max(...ends);
	if (high - low < RANGE_MIN_SPREAD) return null;
	return { low, high, lowestMonth: lowest.month, highestMonth: highest.month, months: open.length };
}

export interface NoticeGap {
	/** Estimate − notice (€): > 0 when the app estimated more than the notice. */
	gap: number;
	/** The gap as a share of the notice (%, one decimal), null for a notice at zero. */
	share: number | null;
}

/** How far the app's estimate of a year stands from the tax of its notice. */
export function noticeGap(estimate: number, notice: number): NoticeGap {
	const gap = Math.round(estimate - notice);
	return { gap, share: notice !== 0 ? Math.round((Math.abs(gap) / Math.abs(notice)) * 1000) / 10 : null };
}

/** What an estimated part of the income comes from: salary before the first payslip guessed from bank credits, payslips not imported, benefits without a statement, months still to come. */
export type ReliabilityGap = 'before' | 'missing' | 'benefits' | 'projected';

export interface ReliabilityInput {
	/** Income read on a document or typed (€). */
	read: number;
	/** Estimated income by cause (€), with the months it covers where it is counted by month. */
	before: number;
	missing: { amount: number; months: number };
	benefits: number;
	projected: { amount: number; months: number };
}

export interface EstimateReliability {
	/** Share of the year's taxable income read on a document or typed (%, whole). */
	read: number;
	/** Estimated income by cause, causes without any left out. */
	gaps: { id: ReliabilityGap; amount: number; months?: number }[];
	/** The cause the user can remove that weighs most, and the share read once it is; null when nothing can be done today. */
	best: { id: Exclude<ReliabilityGap, 'projected'>; read: number } | null;
}

/** Share read from which the estimate counts as reliable (%). */
export const RELIABLE_SHARE = 80;

/**
 * How much of the estimate stands on documents: the share of the taxable income that is read or
 * typed, what the rest comes from, and which input would raise it most (months still to come
 * cannot be read yet). Null without any income.
 */
export function estimateReliability(i: ReliabilityInput): EstimateReliability | null {
	const all: EstimateReliability['gaps'] = [
		{ id: 'before', amount: i.before },
		{ id: 'missing', amount: i.missing.amount, months: i.missing.months },
		{ id: 'benefits', amount: i.benefits },
		{ id: 'projected', amount: i.projected.amount, months: i.projected.months }
	];
	const gaps = all.filter((g) => g.amount > 0);
	const total = Math.max(0, i.read) + gaps.reduce((sum, g) => sum + g.amount, 0);
	if (!(total > 0)) return null;
	const share = (n: number) => Math.floor((n / total) * 100);
	const fixable = gaps.filter((g): g is { id: Exclude<ReliabilityGap, 'projected'>; amount: number; months?: number } => g.id !== 'projected').sort((a, b) => b.amount - a.amount)[0];
	return { read: share(i.read), gaps, best: fixable ? { id: fixable.id, read: share(i.read + fixable.amount) } : null };
}
