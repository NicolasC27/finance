import { persistJson } from './storage';
import { getPendingPlanPays, getPlanDeductible, portageState, setPortageYearsSource } from './portage.svelte';
import { reserveAsSalary, taxableBase, type PortageYearTax, type PortageYears, type ReserveAsSalary } from './portage';
import { getTransactions, getMerchantCategoryMap } from './store.svelte';
import { budgetState } from './budget.svelte';
import { subcategorize } from './subcategories';
import { signedAmount, spendAmount } from './data';
import type { Transaction } from './types';
import { getTaxNotices } from './taxes.svelte';
import { CESU_PLUS, computeTax, defaultTaxYear, effectiveRate, estimateReliability, type EstimateReliability, homeHelpCredit, isUnemploymentBenefit, lowerProjectedMonths, projectMonths, regularisation, settlementRange, type HomeHelpCredit, type Regularisation, type SettlementRange, type TaxInput, type TaxResult, type WithholdingMonth } from './incomeTax';
import { currentLawFor, rulesFor, rulesWarning, type TaxYearRules } from './incomeTaxRules';
import { franceTravailState } from './franceTravail.svelte';
import { isModuleActive } from './modules.svelte';
import { benefitTaxable, benefitYear, paidMonthOf } from './franceTravail';
import { todayIso } from './rangeCalendar';

/**
 * Income tax estimate, app side: the year's payslips (portage salarial), the salary received
 * before them (read from the « Salaire » credits, editable), the household and the figures typed
 * on the page for each income year (`budget:income-tax`, the only thing stored), and the result.
 */

const KEY = 'budget:income-tax';

/** Which home help payments went through the immediate advance: CESU+ labels, all, or none. */
export type HomeHelpAdvance = 'auto' | 'all' | 'none';

/** Figures typed for one income year. */
export interface YearInputs {
	/** Net taxable salary received before the first payslip of the year (null = estimated). */
	before: number | null;
	/** Withholding rate applied to that salary and to the benefits (%, null = rate of the first payslip). */
	beforeRate: number | null;
	/** Net taxable unemployment benefits of the year (France Travail certificate; null = estimated). */
	benefits: number | null;
	otherIncome: number;
	/** Actual professional expenses (null = flat 10 %). */
	actualExpenses: number | null;
	reductions: number;
	/** Paid into an individual PER during the year (deducted from the income, box 6NS). */
	retirementPayments: number;
	/** « Plafond épargne retraite » of the last notice: the most that can be deducted (null = not typed). */
	retirementCap: number | null;
	/** Partner's net taxable salary of the year and the tax withheld on it (couple). */
	partnerSalary: number;
	partnerWithheld: number;
	/** Home help paid through the URSSAF « avance immédiate » (half taken off each payment, credit already received): CESU+ labels only, all, or none. */
	homeHelpAdvance: HomeHelpAdvance;
}

/** Cards of the income tax page that fold their details behind a « + ». */
export const DETAIL_IDS = ['months', 'calc', 'crypto', 'boxes'] as const;
export type DetailId = (typeof DETAIL_IDS)[number];

export interface TaxSettings {
	couple: boolean;
	children: number;
	/** Scale used while the year's rules are a bill: the bill, or the law in force today. */
	scale: 'bill' | 'current';
	/** Income year shown (null = automatic). */
	year: number | null;
	years: Record<string, YearInputs>;
}

const EMPTY_YEAR: YearInputs = { before: null, beforeRate: null, benefits: null, otherIncome: 0, actualExpenses: null, reductions: 0, retirementPayments: 0, retirementCap: null, partnerSalary: 0, partnerWithheld: 0, homeHelpAdvance: 'auto' };
const num = (x: unknown, d: number) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : d);
const numOrNull = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);

function readYear(v: unknown): YearInputs {
	const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
	return {
		before: numOrNull(o.before),
		beforeRate: numOrNull(o.beforeRate),
		benefits: numOrNull(o.benefits),
		otherIncome: num(o.otherIncome, 0),
		actualExpenses: numOrNull(o.actualExpenses),
		reductions: num(o.reductions, 0),
		retirementPayments: num(o.retirementPayments, 0),
		retirementCap: numOrNull(o.retirementCap),
		partnerSalary: num(o.partnerSalary, 0),
		partnerWithheld: num(o.partnerWithheld, 0),
		homeHelpAdvance: o.homeHelpAdvance === 'all' || o.homeHelpAdvance === 'none' ? o.homeHelpAdvance : 'auto'
	};
}

function load(): TaxSettings {
	const empty: TaxSettings = { couple: false, children: 0, scale: 'bill', year: null, years: {} };
	if (typeof localStorage === 'undefined') return empty;
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Record<string, unknown> | null;
		if (!v || typeof v !== 'object') return empty;
		const years: Record<string, YearInputs> = {};
		if (v.years && typeof v.years === 'object') for (const [y, inputs] of Object.entries(v.years)) if (/^\d{4}$/.test(y)) years[y] = readYear(inputs);
		return {
			couple: v.couple === true,
			children: Math.round(num(v.children, 0)),
			scale: v.scale === 'current' ? 'current' : 'bill',
			year: typeof v.year === 'number' && Number.isInteger(v.year) ? v.year : null,
			years
		};
	} catch {
		return empty;
	}
}

/** Cards left open on the page, read from the `details` field of the same stored settings. */
function loadDetails(): DetailId[] {
	if (typeof localStorage === 'undefined') return [];
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { details?: unknown } | null;
		return Array.isArray(v?.details) ? DETAIL_IDS.filter((id) => (v.details as unknown[]).includes(id)) : [];
	} catch {
		return [];
	}
}

export const taxSettings = $state({ v: load() });

/**
 * Cards of the page whose details are open (their « + »). Kept apart from `taxSettings` so that
 * opening a card never invalidates an estimate, yet saved in the same stored object.
 */
export const taxDetails = $state({ open: loadDetails() });

const save = () => persistJson(KEY, { ...taxSettings.v, details: taxDetails.open });

/** Opens or closes the details of one card. */
export function toggleTaxDetail(id: DetailId): void {
	taxDetails.open = taxDetails.open.includes(id) ? taxDetails.open.filter((d) => d !== id) : [...taxDetails.open, id];
	save();
}

/** Changes the household, the scale or the year shown. */
export function setTaxSettings(patch: Partial<Omit<TaxSettings, 'years'>>): void {
	taxSettings.v = { ...taxSettings.v, ...patch };
	save();
}

/** Changes the figures typed for one income year. */
export function setYearInputs(year: number, patch: Partial<YearInputs>): void {
	const current = taxSettings.v.years[String(year)] ?? EMPTY_YEAR;
	taxSettings.v = { ...taxSettings.v, years: { ...taxSettings.v.years, [String(year)]: { ...current, ...patch } } };
	save();
}

export interface IncomeTaxView {
	year: number;
	/** Years offered: last year and this year. */
	years: number[];
	/** The year was picked automatically. */
	auto: boolean;
	/** The year is over: every month comes from a payslip. */
	past: boolean;
	inputs: YearInputs;
	rules: TaxYearRules & { exact: boolean };
	months: WithholdingMonth[];
	/** Salary credits seen before the first payslip of the year, and the estimate drawn from them. */
	before: { credits: number; months: number; rate: number; taxable: number; withheld: number; estimated: boolean };
	/**
	 * Unemployment benefits of the whole year: months read on the imported France Travail statements
	 * (exact), other France Travail credits estimated like the salary. `rate` is what was withheld over
	 * the taxable amount (%), so the two always agree.
	 */
	benefits: { credits: number; months: number; statements: string[]; taxable: number; withheld: number; rate: number; estimated: boolean };
	portageTaxable: number;
	/** Home help of the year (operations in Logement › Ménage & services à domicile, refunds taken off) and its credit. */
	homeHelp: HomeHelpCredit & { operations: number; advancedOperations: number };
	result: TaxResult;
	/** What the result was computed from, for the « et si » slider. */
	taxInput: TaxInput;
	/** Voluntary payments noted on the PERECO-I for the year, deducted on top of the ones typed (€). */
	planDeductible: number;
	reg: Regularisation;
	/** Where the settlement falls with the months without a payslip at the lowest and the highest payslip of the year, null when it says nothing. */
	range: SettlementRange | null;
	/** While the year's scale is a bill: tax with the bill and with the law in force, and which one is used. */
	compare: { used: 'bill' | 'current'; bill: { rules: TaxYearRules; netTax: number }; current: { rules: TaxYearRules; netTax: number } } | null;
	/** The scale needs updating (still a bill after the vote, or missing year), else null. */
	warning: string | null;
	/** How much of the year's taxable income is read or typed, and what would raise it; null without income. */
	reliability: EstimateReliability | null;
	/** Reserve of the portage activity account as salary, for the what-if of a year still running; null otherwise. */
	reserve: ReserveAsSalary | null;
	/** The household read or typed some income for the year: its estimate can be compared with a notice. */
	hasIncome: boolean;
	/**
	 * Notice of the year shown (when it has arrived) and of the year before; `estimate` is the tax
	 * (credits taken off, flat-rate tax apart) the app reckons for that year, null when it read no income.
	 */
	notice: { incomeTax: number; remaining?: number } | null;
	lastYear: { year: number; incomeTax: number; estimate: number | null } | null;
}

/** What the estimates read in the transactions of one year, each operation subcategorised once. */
interface YearScan {
	/** Unemployment benefit credits (label or subcategory). */
	benefitCredits: Transaction[];
	/** Other credits filed under « Salaire ». */
	salaryCredits: Transaction[];
	/** Operations in Logement › Ménage & services à domicile. */
	helpOps: Transaction[];
}

/** Reads the transactions of `years` in one pass. */
function scanYears(years: readonly number[]): Map<number, YearScan> {
	const out = new Map<number, YearScan>(years.map((y) => [y, { benefitCredits: [], salaryCredits: [], helpOps: [] }]));
	const mm = getMerchantCategoryMap();
	for (const t of getTransactions()) {
		const scan = out.get(Number((t.booking_date ?? '').slice(0, 4)));
		if (!scan) continue;
		const sub = subcategorize(t, budgetState.overrides, undefined, mm);
		if (sub === 'menage-domicile') scan.helpOps.push(t);
		if (!(signedAmount(t) > 0)) continue;
		if (sub === 'chomage' || isUnemploymentBenefit(t.remittance_information.join(' '))) scan.benefitCredits.push(t);
		else if (sub === 'salaire') scan.salaryCredits.push(t);
	}
	return out;
}

/**
 * The three years an estimate can ask for (this year, the last one, and the one before for its
 * notice), read once: it only depends on the transactions and their categories, never on the tax
 * settings, so typing a figure or switching the year re-reads nothing.
 */
const yearScans = $derived.by(() => {
	const thisYear = Number(todayIso().slice(0, 4));
	return scanYears([thisYear - 2, thisYear - 1, thisYear]);
});

const sumTaxable = (months: readonly WithholdingMonth[]) => Math.round(months.reduce((sum, m) => sum + m.taxable, 0));

/** The estimate of one income year (`auto`: the year was picked by the app; `withPrevious`: also estimate the year before, for its notice). */
function yearView(year: number, today: string, auto: boolean, withPrevious = true): IncomeTaxView {
	const thisYear = Number(today.slice(0, 4));
	const s = taxSettings.v;
	const notices = getTaxNotices();
	const inputs = s.years[String(year)] ?? EMPTY_YEAR;
	const slips = portageState.data.paies
		.filter((p) => p.pas && p.mois.startsWith(`${year}-`))
		.map((p) => ({ month: p.mois, taxable: Math.round(taxableBase(p) * 100) / 100, rate: p.pas!.taux, withheld: p.pas!.montant }));
	const months = lowerProjectedMonths(projectMonths(slips, year, today), new Map(getPendingPlanPays().map((p) => [p.month, p.taxable])));
	const firstMonth = months[0]?.month ?? `${year}-13`;
	const scan = yearScans.get(year) ?? scanYears([year]).get(year)!;
	const benefitCredits = scan.benefitCredits;
	const salaryCredits = scan.salaryCredits.filter((t) => t.booking_date.slice(0, 7) < firstMonth);
	const credits = Math.round(salaryCredits.reduce((sum, t) => sum + signedAmount(t), 0));
	const creditMonths = new Set(salaryCredits.map((t) => t.booking_date.slice(0, 7))).size;
	const rate = inputs.beforeRate ?? months[0]?.rate ?? 0;
	const estimatedTaxable = rate < 100 ? Math.round(credits / (1 - rate / 100)) : credits;
	const beforeTaxable = inputs.before ?? estimatedTaxable;
	const beforeWithheld = Math.round((beforeTaxable * rate) / 100);
	const statements = franceTravailState.months.filter((m) => benefitYear(m) === year);
	const covered = new Set(franceTravailState.months.map((m) => m.month));
	const uncovered = benefitCredits.filter((t) => !covered.has(paidMonthOf(t.booking_date)));
	const benefitTotal = Math.round(uncovered.reduce((sum, t) => sum + signedAmount(t), 0));
	const statementTaxable = statements.reduce((sum, m) => sum + benefitTaxable(m), 0);
	const statementWithheld = statements.reduce((sum, m) => sum + m.tax, 0);
	const creditTaxable = rate < 100 ? benefitTotal / (1 - rate / 100) : benefitTotal;
	const benefitsTaxable = inputs.benefits ?? Math.round(statementTaxable + creditTaxable);
	const benefitsWithheld = inputs.benefits !== null ? Math.round((inputs.benefits * rate) / 100) : Math.round(statementWithheld + (creditTaxable * rate) / 100);
	const benefitsEstimated = inputs.benefits === null ? Math.min(benefitsTaxable, Math.round(creditTaxable)) : 0;
	const portageTaxable = Math.round(months.reduce((sum, m) => sum + m.taxable, 0));
	const ownTaxable = beforeTaxable + benefitsTaxable + portageTaxable;
	const helpOps = scan.helpOps;
	const advancedOps = inputs.homeHelpAdvance === 'all' ? helpOps : inputs.homeHelpAdvance === 'none' ? [] : helpOps.filter((t) => CESU_PLUS.test(t.remittance_information.join(' ')));
	const paidOf = (ops: Transaction[]) => ops.reduce((sum, t) => sum + (spendAmount(t, 'logement') ?? 0), 0);
	const homeHelp = { ...homeHelpCredit(paidOf(helpOps), s.children, paidOf(advancedOps)), operations: helpOps.length, advancedOperations: advancedOps.length };
	const planDeductible = getPlanDeductible(year);
	const input = {
		salaries: s.couple ? [ownTaxable, inputs.partnerSalary] : [ownTaxable],
		actualExpenses: inputs.actualExpenses === null ? undefined : [inputs.actualExpenses, null],
		otherIncome: inputs.otherIncome,
		deductible: inputs.retirementCap === null ? inputs.retirementPayments + planDeductible : Math.min(inputs.retirementPayments + planDeductible, inputs.retirementCap),
		household: { couple: s.couple, children: s.children },
		reductions: inputs.reductions,
		credits: homeHelp.credit
	};
	const billRules = rulesFor(year);
	const currentRules = currentLawFor(year);
	const useCurrent = currentRules !== null && s.scale === 'current';
	const rules = useCurrent ? { ...currentRules, exact: true } : billRules;
	const result = computeTax(input, rules);
	const compare = currentRules
		? {
				used: useCurrent ? ('current' as const) : ('bill' as const),
				bill: { rules: billRules, netTax: useCurrent ? computeTax(input, billRules).netTax : result.netTax },
				current: { rules: currentRules, netTax: useCurrent ? result.netTax : computeTax(input, currentRules).netTax }
			}
		: null;
	const reg = regularisation(result.afterCredits, months, { withheld: beforeWithheld + benefitsWithheld + (s.couple ? inputs.partnerWithheld : 0) });
	const own = notices.find((n) => n.year === year);
	const prev = notices.find((n) => n.year === year - 1);
	const previous = prev && withPrevious ? yearView(year - 1, today, false, false) : null;
	return {
		year,
		years: [thisYear - 1, thisYear],
		auto,
		past: year < thisYear,
		inputs,
		rules,
		months,
		before: { credits, months: creditMonths, rate, taxable: beforeTaxable, withheld: beforeWithheld, estimated: inputs.before === null },
		benefits: { credits: benefitTotal, months: new Set(uncovered.map((t) => t.booking_date.slice(0, 7))).size, statements: statements.map((m) => m.month), taxable: benefitsTaxable, withheld: benefitsWithheld, rate: effectiveRate(benefitsWithheld, benefitsTaxable, rate), estimated: inputs.benefits === null && benefitTotal > 0 },
		portageTaxable,
		homeHelp,
		result,
		taxInput: input,
		planDeductible,
		reg,
		range: settlementRange(input, rules, months, reg),
		compare,
		warning: rulesWarning(year, today),
		notice: own ? { incomeTax: own.incomeTax, ...(own.remaining !== undefined ? { remaining: own.remaining } : {}) } : null,
		reliability: estimateReliability({
			read: sumTaxable(months.filter((m) => !m.projected && !m.missing)) + (inputs.before === null ? 0 : beforeTaxable) + benefitsTaxable - benefitsEstimated + (s.couple ? inputs.partnerSalary : 0) + inputs.otherIncome,
			before: inputs.before === null ? beforeTaxable : 0,
			missing: { amount: sumTaxable(months.filter((m) => m.missing)), months: months.filter((m) => m.missing).length },
			benefits: benefitsEstimated,
			projected: { amount: sumTaxable(months.filter((m) => m.projected)), months: months.filter((m) => m.projected).length }
		}),
		reserve: year === thisYear && isModuleActive('portage') ? reserveAsSalary(portageState.data) : null,
		hasIncome: ownTaxable > 0,
		lastYear: prev ? { year: prev.year, incomeTax: prev.incomeTax, estimate: previous?.hasIncome ? previous.result.afterCredits : null } : null
	};
}

const view = $derived.by((): IncomeTaxView => {
	const today = todayIso();
	const thisYear = Number(today.slice(0, 4));
	const s = taxSettings.v;
	const autoYear = defaultTaxYear(today, getTaxNotices().some((n) => n.year === thisYear - 1));
	const year = s.year === thisYear || s.year === thisYear - 1 ? s.year : autoYear;
	return yearView(year, today, year === autoYear && s.year === null);
});

/**
 * Settlements still estimated, for the schedule: this income year and the last one, when the app
 * read some income for it and its notice has not been imported. The same array while nothing
 * changes, so the schedule is not rebuilt for nothing.
 */
let lastEstimatesKey = '';
let lastEstimates: { year: number; balance: number; instalments: number }[] = [];

const settlementEstimates = $derived.by((): { year: number; balance: number; instalments: number }[] => {
	const today = todayIso();
	const thisYear = Number(today.slice(0, 4));
	const noticed = new Set(getTaxNotices().map((n) => n.year));
	const out = [thisYear - 1, thisYear]
		.filter((year) => !noticed.has(year))
		.map((year) => yearView(year, today, false, false))
		.filter((v) => v.hasIncome)
		.map((v) => ({ year: v.year, balance: v.reg.balance, instalments: v.reg.instalments }));
	const key = JSON.stringify(out);
	if (key !== lastEstimatesKey) {
		lastEstimatesKey = key;
		lastEstimates = out;
	}
	return lastEstimates;
});

/** Estimated settlements of the years without a notice (see `settlementEstimates`). */
export function getSettlementEstimates(): { year: number; balance: number; instalments: number }[] {
	return settlementEstimates;
}

/**
 * One income year as the Portage page sees it: what the estimate counts, the tax against what is
 * withheld, and the average rate the portage salaries should carry for their share of the tax
 * (the tax on other income, which may pay its own instalments, and what is withheld outside the
 * portage taken off).
 */
function portageYear(year: number, today: string): PortageYearTax | null {
	const v = yearView(year, today, false);
	if (!v.months.length) return null;
	const s = taxSettings.v;
	const sum = (months: WithholdingMonth[]) => Math.round(months.reduce((total, m) => total + m.taxable, 0));
	const future = v.months.filter((m) => m.projected);
	const estimated = v.months.filter((m) => m.missing);
	const partner = s.couple ? v.inputs.partnerSalary : 0;
	const salaries = v.before.taxable + v.benefits.taxable + v.portageTaxable + partner;
	const all = salaries + v.inputs.otherIncome;
	const tax = v.result.afterCredits;
	const salaryTax = all > 0 ? (tax * salaries) / all : tax;
	const elsewhere = v.before.withheld + v.benefits.withheld + (s.couple ? v.inputs.partnerWithheld : 0);
	const lastMonth = v.months.at(-1)!.month;
	return {
		year: v.year,
		tax,
		withheldSoFar: v.reg.withheldSoFar,
		withheldToCome: v.reg.withheldToCome,
		balance: v.reg.balance,
		instalments: v.reg.instalments,
		rateToAvoid: v.reg.rateToAvoid,
		portageRate: v.portageTaxable > 0 ? Math.max(0, Math.round(((salaryTax - elsewhere) / v.portageTaxable) * 10000) / 100) : null,
		income: { before: v.before.taxable, benefits: v.benefits.taxable, portage: sum(v.months.filter((m) => !m.projected && !m.missing)), estimated: sum(estimated), projected: sum(future), partner, other: v.inputs.otherIncome },
		estimatedMonths: estimated.length,
		withheldEstimated: Math.round(estimated.reduce((total, m) => total + m.withheld, 0)),
		projectedMonths: future.length,
		otherTax: Math.round(tax - salaryTax),
		household: { couple: s.couple, children: s.children },
		stoppedAt: lastMonth < `${year}-12` ? lastMonth : null,
		exactRules: v.rules.exact
	};
}

let lastYearsKey = '';
let lastYears: PortageYears = new Map();

/** The last two income years with payslips, estimated (the same map while nothing changes, so the budget is not rebuilt for nothing). */
const portageYears = $derived.by((): PortageYears => {
	const today = todayIso();
	const years = [...new Set(portageState.data.paies.filter((p) => p.pas).map((p) => Number(p.mois.slice(0, 4))))].sort((a, b) => b - a).slice(0, 2);
	const out = new Map<number, PortageYearTax>();
	for (const y of years) {
		const estimate = portageYear(y, today);
		if (estimate) out.set(y, estimate);
	}
	const key = JSON.stringify([...out]);
	if (key !== lastYearsKey) {
		lastYearsKey = key;
		lastYears = out;
	}
	return lastYears;
});

setPortageYearsSource(() => portageYears);

/** Estimate of the income year shown, recomputed from the data and the settings. */
export function getIncomeTax(): IncomeTaxView {
	return view;
}

/**
 * Estimate of the income year the app picks by itself, whatever year the page shows: the one the
 * home page speaks about (set-aside task, tax tile).
 */
const automatic = $derived.by((): IncomeTaxView => {
	const today = todayIso();
	const thisYear = Number(today.slice(0, 4));
	const autoYear = defaultTaxYear(today, getTaxNotices().some((n) => n.year === thisYear - 1));
	return view.year === autoYear ? view : yearView(autoYear, today, true);
});

/** Estimate of the income year in play today (see `automatic`). */
export function getIncomeTaxNow(): IncomeTaxView {
	return automatic;
}
