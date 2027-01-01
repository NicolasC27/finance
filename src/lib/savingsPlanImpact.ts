import { computeTax, type TaxInput } from './incomeTax';
import type { TaxYearRules } from './incomeTaxRules';
import { planQuote, salaryGivenUp, type PlanId, type PlanQuote, type SalaryPerCost } from './savingsPlan';

/**
 * Everything a payment on the savings plans moves (#430): the pay of the next month, the year's
 * income tax and its balance next September, the fees, and what is left as a gain against the same
 * turnover paid as salary. One plan or both at once (#433).
 */

/** Years a payment stays locked on the PEI. */
export const PEI_LOCK_YEARS = 5;

/** The year's tax estimate the payment is weighed against. */
export interface PlanTaxContext {
	input: TaxInput;
	rules: TaxYearRules;
	/** Tax − everything withheld, as estimated today: > 0 to pay next September, < 0 refunded. */
	balance: number;
	/** Everything withheld over the year, as estimated today (€). */
	withheld: number;
	/** What is left of the ceiling for deductible retirement payments (€), null when no ceiling was typed. */
	deductionRoom: number | null;
}

export interface PlanTaxImpact {
	/** The year's tax without and with the payment. */
	before: number;
	after: number;
	/** Tax taken off by the smaller salary, and by the voluntary payment deducted (PERECO-I). */
	fromSalary: number;
	fromDeduction: number;
	/** Voluntary payment deducted from the income (€), 0 on the PEI. */
	deducted: number;
	withheldBefore: number;
	withheldAfter: number;
	balanceBefore: number;
	balanceAfter: number;
	/** Rate of the top bracket reached, without and with the payment (%). */
	marginalBefore: number;
	marginalAfter: number;
}

export interface PlanChoice {
	plan: PlanId;
	match: number;
}

export interface PlanCosts {
	/** Entry fees on everything placed (%), one rate for all plans or one per plan. */
	entryFeeRate?: number | Partial<Record<PlanId, number>>;
	/** Fixed fees taken from the turnover on top of the match (€). */
	fixedFees?: number;
}

export interface PlanImpact {
	/** Quote of each plan chosen, and their sum. */
	quotes: Partial<Record<PlanId, PlanQuote>>;
	quote: PlanQuote;
	fixedFees: number;
	/** Turnover used: the matches, their forfait social and the fixed fees. */
	turnover: number;
	/** Part of that turnover beyond what makes a month's pay (€): the account cannot give it. */
	overMonth: number;
	/** Salary that turnover would have paid, null without a payslip to read the ratio from. */
	given: { netBeforeTax: number; taxable: number } | null;
	/** Withholding tax no longer taken on that salary (€). */
	withheldLess: number;
	/** What the pay loses: the net before tax, minus the withholding no longer taken. */
	payLess: number | null;
	tax: PlanTaxImpact | null;
	/** Entry fees on everything placed (€), and the part of them on the match invested. */
	entryFee: number;
	entryFeeOnMatch: number;
	/** Net salary given up once the tax it would have borne is taken off. */
	netLost: number | null;
	/** Match invested, minus the entry fees, minus that net salary. */
	gain: number | null;
	/** How much the funds may lose before the salary does better (%), null without a gain. */
	margin: number | null;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const withSalary = (input: TaxInput, extra: number): TaxInput => ({ ...input, salaries: input.salaries.map((s, i) => (i === 0 ? s + extra : s)) });

const QUOTE_FIELDS = ['match', 'voluntary', 'levy', 'turnover', 'social', 'invested', 'placed'] as const;

/**
 * The matches of `choices`: the salary given up (from `ratio`, no more than a month's pay), the tax and its balance (from `tax`,
 * when the pay it is taken from falls in the estimated year) and the gain once the fees are taken
 * off. A voluntary payment is the user's own money either way: it only counts through its entry
 * fees and, on the PERECO-I, through its deduction from the taxable income.
 */
export function plansImpact(choices: readonly PlanChoice[], ratio: SalaryPerCost | null, tax: PlanTaxContext | null, costs: PlanCosts = {}): PlanImpact {
	const quotes: Partial<Record<PlanId, PlanQuote>> = {};
	for (const c of choices) quotes[c.plan] = planQuote(c.plan, (quotes[c.plan]?.match ?? 0) + c.match);
	const all = Object.values(quotes);
	const quote = Object.fromEntries(QUOTE_FIELDS.map((k) => [k, r2(all.reduce((sum, q) => sum + q[k], 0))])) as unknown as PlanQuote;
	const fixed = quote.match > 0 ? Math.max(0, costs.fixedFees ?? 0) : 0;
	const turnover = r2(quote.turnover + fixed);
	const overMonth = ratio ? r2(Math.max(0, turnover - ratio.cost)) : 0;
	const given = ratio ? salaryGivenUp(turnover - overMonth, ratio) : null;
	const withheldLess = given && ratio ? r2((given.taxable * ratio.pasRate) / 100) : 0;
	const rates = costs.entryFeeRate ?? 0;
	const feeRate = (plan: PlanId) => Math.max(0, typeof rates === 'number' ? rates : (rates[plan] ?? 0)) / 100;
	const feeOn = (field: 'placed' | 'invested') => r2((Object.keys(quotes) as PlanId[]).reduce((sum, plan) => sum + quotes[plan]![field] * feeRate(plan), 0));
	const entryFee = feeOn('placed');

	let taxImpact: PlanTaxImpact | null = null;
	if (tax && given) {
		const voluntary = quotes.pereco?.voluntary ?? 0;
		const deducted = tax.deductionRoom === null ? voluntary : Math.min(voluntary, Math.max(0, tax.deductionRoom));
		const base = computeTax(tax.input, tax.rules);
		const lessSalary = withSalary(tax.input, -given.taxable);
		const afterSalary = computeTax(lessSalary, tax.rules).afterCredits;
		const result = computeTax({ ...lessSalary, deductible: (lessSalary.deductible ?? 0) + deducted }, tax.rules);
		const fromSalary = r2(base.afterCredits - afterSalary);
		const fromDeduction = r2(afterSalary - result.afterCredits);
		taxImpact = {
			before: r2(base.afterCredits),
			after: r2(result.afterCredits),
			fromSalary,
			fromDeduction,
			deducted,
			withheldBefore: r2(tax.withheld),
			withheldAfter: r2(tax.withheld - withheldLess),
			balanceBefore: r2(tax.balance),
			balanceAfter: r2(tax.balance - fromSalary - fromDeduction + withheldLess),
			marginalBefore: base.marginalRate,
			marginalAfter: result.marginalRate
		};
	}

	const netLost = given ? r2(Math.max(0, given.netBeforeTax - (taxImpact?.fromSalary ?? 0))) : null;
	const gain = netLost === null ? null : r2(quote.invested - entryFee - netLost);
	const kept = quote.placed - entryFee;
	const margin = netLost !== null && gain !== null && gain > 0 && kept > 0 ? Math.round((1 - (netLost + quote.voluntary) / kept) * 1000) / 10 : null;
	return { quotes, quote, fixedFees: fixed, turnover, overMonth, given, withheldLess, payLess: given ? r2(given.netBeforeTax - withheldLess) : null, tax: taxImpact, entryFee, entryFeeOnMatch: feeOn('invested'), netLost, gain, margin };
}

/** One plan alone (see `plansImpact`). */
export function planImpact(plan: PlanId, match: number, ratio: SalaryPerCost | null, tax: PlanTaxContext | null, costs: PlanCosts = {}): PlanImpact {
	return plansImpact([{ plan, match }], ratio, tax, costs);
}

/**
 * Smallest match from 1 € to `max`, to the euro, for which `reached` holds; null when it never
 * does or already does without a match. `reached` must stay true once it is.
 */
export function smallestMatch(max: number, reached: (match: number) => boolean): number | null {
	let high = Math.floor(max);
	if (high < 1 || reached(0) || !reached(high)) return null;
	let low = 0;
	while (high - low > 1) {
		const middle = Math.floor((low + high) / 2);
		if (reached(middle)) high = middle;
		else low = middle;
	}
	return high;
}

/** Income tax brackets a payment may fall in when it leaves the plan (%). */
export const EXIT_RATES = [0, 11, 30, 41, 45] as const;

export interface PlanExit {
	/** Voluntary payment deducted on the way in, taxed at the income tax scale on the way out (€). */
	deducted: number;
	/** Bracket assumed at the exit (%). */
	rate: number;
	/** Income tax on it at the exit (€). */
	tax: number;
	/** Tax its deduction takes off today (€). */
	saved: number;
	/** What the deduction leaves once the exit is taxed. */
	net: number;
}

/**
 * The exit of a PERECO-I payment in capital, at retirement or to buy a main residence (#440): the
 * match bears no income tax; the voluntary payment that was deducted is taxed at the income tax
 * scale, here at `rate`, the bracket assumed that year. The levies on the gains are left out, as
 * no return is assumed. Null without a deducted payment.
 */
export function perecoExit(tax: Pick<PlanTaxImpact, 'deducted' | 'fromDeduction'> | null, rate: number): PlanExit | null {
	if (!tax || !(tax.deducted > 0)) return null;
	const due = r2((tax.deducted * Math.max(0, rate)) / 100);
	return { deducted: tax.deducted, rate, tax: due, saved: tax.fromDeduction, net: r2(tax.fromDeduction - due) };
}

/** Levies on the gains at the exit (%): social levies on the match side, flat tax on the voluntary side (rates of cryptoTax.ts since 2025). */
export const EXIT_GAIN_LEVIES = { match: 18.6, voluntary: 31.4 } as const;

export interface ExitValue {
	/** What the plan holds after the years, at the yearly return. */
	value: number;
	gains: number;
	/** Levies on the gains, each side at its rate (€). */
	levies: number;
	/** Left for the purchase: the value, less the tax on the deducted payment and the levies. */
	net: number;
}

/**
 * What a PERECO-I payment leaves at an exit in capital (#445): `kept` is what went into the plan
 * once the entry fees were taken, on each side; it grows `years` at `yearlyReturn` % a year, then
 * the tax on the deducted payment (`exitTax`) and the levies on the gains come off. A loss bears
 * no levy.
 */
export function exitValue(kept: { match: number; voluntary: number }, years: number, yearlyReturn: number, exitTax: number): ExitValue {
	const growth = Math.pow(1 + yearlyReturn / 100, Math.max(0, years));
	const start = kept.match + kept.voluntary;
	const value = r2(start * growth);
	const gains = r2(value - start);
	const share = start > 0 ? kept.match / start : 0;
	const levies = gains > 0 ? r2((gains * share * EXIT_GAIN_LEVIES.match + gains * (1 - share) * EXIT_GAIN_LEVIES.voluntary) / 100) : 0;
	return { value, gains, levies, net: r2(value - Math.max(0, exitTax) - levies) };
}

/** Month from which a payment made on `date` is available again (AAAA-MM): five years on for the PEI, null for the PERECO-I (retirement). */
export function availableFrom(plan: PlanId, date: string): string | null {
	return plan === 'pei' ? `${Number(date.slice(0, 4)) + PEI_LOCK_YEARS}-${date.slice(5, 7)}` : null;
}
