import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeTax, lowerProjectedMonths, type TaxInput, type WithholdingMonth } from '../src/lib/incomeTax';
import { TAX_RULES } from '../src/lib/incomeTaxRules';
import { planQuote } from '../src/lib/savingsPlan';
import { availableFrom, planImpact, plansImpact, smallestMatch, type PlanTaxContext, exitValue, perecoExit } from '../src/lib/savingsPlanImpact';

const rules = TAX_RULES[2026]!;
const ratio = { month: '2026-10', netBeforeTax: 0.5, taxable: 0.55, pasRate: 6, cost: 9000 };
const input: TaxInput = { salaries: [40_000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 };
const context = (over: Partial<PlanTaxContext> = {}): PlanTaxContext => {
	const tax = computeTax(input, rules).afterCredits;
	return { input, rules, withheld: tax - 1000, balance: 1000, deductionRoom: null, ...over };
};
const near = (a: number, b: number, eps = 0.02) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

test('planImpact without a payslip: only the quote and the fees', () => {
	const i = planImpact('pei', 3000, null, null, { entryFeeRate: 2 });
	assert.deepEqual(i.quote, planQuote('pei', 3000));
	assert.equal(i.given, null);
	assert.equal(i.tax, null);
	assert.equal(i.gain, null);
	assert.equal(i.margin, null);
	near(i.entryFee, (i.quote.placed * 2) / 100);
	near(i.entryFeeOnMatch, (i.quote.invested * 2) / 100);
});

test('planImpact on the PEI: the balance falls by the tax saved, less the withholding no longer taken', () => {
	const i = planImpact('pei', 3000, ratio, context());
	const t = i.tax!;
	const taxable = i.quote.turnover * 0.55;
	near(i.given!.taxable, taxable);
	near(i.withheldLess, taxable * 0.06);
	near(i.payLess!, i.given!.netBeforeTax - i.withheldLess);
	const expected = computeTax(input, rules).afterCredits - computeTax({ ...input, salaries: [40_000 - i.given!.taxable] }, rules).afterCredits;
	near(t.fromSalary, expected);
	assert.ok(t.fromSalary > 0);
	assert.equal(t.fromDeduction, 0);
	assert.equal(t.deducted, 0);
	near(t.balanceAfter, 1000 - t.fromSalary + i.withheldLess);
	near(t.withheldAfter, t.withheldBefore - i.withheldLess);
	near(t.after - t.withheldAfter, t.balanceAfter);
	near(i.netLost!, i.given!.netBeforeTax - t.fromSalary);
	near(i.gain!, i.quote.invested - i.netLost!);
});

test('planImpact on the PERECO-I: the voluntary payment is deducted, within the room left', () => {
	const free = planImpact('pereco', 3000, ratio, context());
	assert.equal(free.tax!.deducted, free.quote.voluntary);
	assert.ok(free.tax!.fromDeduction > 0);
	near(free.tax!.balanceAfter, 1000 - free.tax!.fromSalary - free.tax!.fromDeduction + free.withheldLess);
	near(free.gain!, free.quote.invested - free.netLost!, 0.02);

	const capped = planImpact('pereco', 3000, ratio, context({ deductionRoom: 400 }));
	assert.equal(capped.tax!.deducted, 400);
	assert.ok(capped.tax!.fromDeduction < free.tax!.fromDeduction);
	assert.equal(planImpact('pereco', 3000, ratio, context({ deductionRoom: 0 })).tax!.fromDeduction, 0);
});

test('planImpact: entry fees and fixed fees come off the gain, and the margin is what the funds may lose', () => {
	const none = planImpact('pei', 3000, ratio, context());
	const fees = planImpact('pei', 3000, ratio, context(), { entryFeeRate: 3 });
	near(fees.entryFee, none.quote.placed * 0.03);
	near(fees.gain!, none.gain! - fees.entryFee);
	const kept = none.quote.placed * (1 - none.margin! / 100);
	near(kept, none.netLost! + none.quote.voluntary, none.quote.placed * 0.001);
	assert.ok(fees.margin! < none.margin!);

	const fixed = planImpact('pei', 3000, ratio, context(), { fixedFees: 32 });
	near(fixed.turnover, none.turnover + 32);
	assert.ok(fixed.netLost! > none.netLost!);
	assert.ok(fixed.gain! < none.gain!);
	assert.equal(planImpact('pei', 0, ratio, context(), { fixedFees: 32 }).turnover, 0, 'no payment, no fixed fee');
});

test('plansImpact: both plans at once share one tax calculation', () => {
	const both = plansImpact([{ plan: 'pei', match: 2000 }, { plan: 'pereco', match: 3000 }], ratio, context());
	const pei = planImpact('pei', 2000, ratio, context());
	const pereco = planImpact('pereco', 3000, ratio, context());
	near(both.quote.match, 5000);
	near(both.quote.turnover, pei.quote.turnover + pereco.quote.turnover);
	near(both.quote.placed, pei.quote.placed + pereco.quote.placed);
	assert.equal(both.tax!.deducted, pereco.quote.voluntary);
	const taxable = both.given!.taxable;
	const expected = computeTax(input, rules).afterCredits - computeTax({ ...input, salaries: [40_000 - taxable], deductible: pereco.quote.voluntary }, rules).afterCredits;
	near(both.tax!.before - both.tax!.after, expected);
	assert.ok(both.tax!.marginalAfter <= both.tax!.marginalBefore);
});

test('plansImpact never gives up more than a month of pay', () => {
	const small = { ...ratio, cost: 3000 };
	const i = planImpact('pereco', 7000, small, context());
	assert.ok(i.turnover > 3000);
	near(i.overMonth, i.turnover - 3000);
	near(i.given!.netBeforeTax, 1500);
	near(i.given!.taxable, 1650);
	assert.equal(planImpact('pei', 1000, small, context()).overMonth, 0);
});

test('plansImpact: one entry fee rate per plan', () => {
	const i = plansImpact([{ plan: 'pei', match: 2000 }, { plan: 'pereco', match: 3000 }], ratio, context(), { entryFeeRate: { pei: 0.5, pereco: 2.5 } });
	near(i.entryFee, i.quotes.pei!.placed * 0.005 + i.quotes.pereco!.placed * 0.025);
	near(i.entryFeeOnMatch, i.quotes.pei!.invested * 0.005 + i.quotes.pereco!.invested * 0.025);
});

test('planImpact with no match: nothing moves', () => {
	const i = planImpact('pei', 0, ratio, context());
	assert.equal(i.tax!.balanceAfter, 1000);
	assert.equal(i.gain, 0);
	assert.equal(i.margin, null);
});

test('smallestMatch finds the first euro where the condition holds', () => {
	assert.equal(smallestMatch(5000, (m) => m >= 1234), 1234);
	assert.equal(smallestMatch(1000, (m) => m >= 1234), null, 'never reached');
	assert.equal(smallestMatch(1000, () => true), null, 'already reached without a match');
	assert.equal(smallestMatch(0, (m) => m >= 1), null);
	const small = context({ balance: 400 });
	const zero = smallestMatch(3844, (m) => planImpact('pei', m, ratio, small).tax!.balanceAfter <= 0);
	assert.ok(zero !== null && planImpact('pei', zero, ratio, small).tax!.balanceAfter <= 0);
	assert.ok(planImpact('pei', zero! - 1, ratio, small).tax!.balanceAfter > 0);
	assert.equal(smallestMatch(3844, (m) => planImpact('pei', m, ratio, context()).tax!.balanceAfter <= 0), null, 'a balance too high to clear');
});

test('lowerProjectedMonths cuts only the months still projected', () => {
	const months: WithholdingMonth[] = [
		{ month: '2026-10', taxable: 5000, rate: 6, withheld: 300, projected: false },
		{ month: '2026-11', taxable: 5000, rate: 6, withheld: 300, projected: true },
		{ month: '2026-12', taxable: 5000, rate: 6, withheld: 300, projected: true }
	];
	const out = lowerProjectedMonths(months, new Map([['2026-10', 1000], ['2026-12', 2000]]));
	assert.deepEqual(out[0], months[0]);
	assert.deepEqual(out[1], months[1]);
	assert.deepEqual(out[2], { month: '2026-12', taxable: 3000, rate: 6, withheld: 180, projected: true, less: 2000 });
	assert.equal(lowerProjectedMonths(months, new Map([['2026-12', 9000]]))[2]!.taxable, 0);
});

test('availableFrom: five years on for the PEI, retirement for the PERECO-I', () => {
	assert.equal(availableFrom('pei', '2026-11-10'), '2031-11');
	assert.equal(availableFrom('pereco', '2026-11-10'), null);
});

test('perecoExit: the deducted payment is taxed at the bracket of the exit', () => {
	const tax = { deducted: 2000, fromDeduction: 600 };
	assert.deepEqual(perecoExit(tax, 30), { deducted: 2000, rate: 30, tax: 600, saved: 600, net: 0 });
	assert.deepEqual(perecoExit(tax, 11), { deducted: 2000, rate: 11, tax: 220, saved: 600, net: 380 });
	assert.equal(perecoExit(tax, 41)?.net, -220);
	assert.equal(perecoExit({ deducted: 0, fromDeduction: 0 }, 30), null);
	assert.equal(perecoExit(null, 30), null);
});

test('exitValue: what is left for the purchase', () => {
	assert.deepEqual(exitValue({ match: 6000, voluntary: 2000 }, 5, 0, 600), { value: 8000, gains: 0, levies: 0, net: 7400 });
	const grown = exitValue({ match: 6000, voluntary: 2000 }, 1, 10, 600);
	assert.equal(grown.value, 8800);
	assert.equal(grown.gains, 800);
	assert.equal(grown.levies, 174.4, '600 at 18,6 % and 200 at 31,4 %');
	assert.equal(grown.net, 8025.6);
	assert.equal(exitValue({ match: 6000, voluntary: 2000 }, 2, -10, 0).levies, 0, 'a loss bears no levy');
	assert.equal(exitValue({ match: 0, voluntary: 0 }, 5, 3, 0).net, 0);
});
