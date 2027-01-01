import assert from 'node:assert/strict';
import test from 'node:test';
import { computeTax, extraBeforeNextBracket, regularisation, whatIfIncome } from '../src/lib/incomeTax.ts';
import { rulesFor } from '../src/lib/incomeTaxRules.ts';

const rules = rulesFor(2026);
const paid = { withheldSoFar: 2105, withheldToCome: 0, remainingTaxable: 0 };
const input = { salaries: [31949], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0, credits: 0 };

test('no extra income gives the figures of the page', () => {
	const base = computeTax(input, rules);
	const reg = regularisation(base.afterCredits, [], { withheld: 2105 });
	const w = whatIfIncome(input, rules, 0, paid);
	assert.equal(w.extraTax, 0);
	assert.equal(w.balance, reg.balance);
	assert.deepEqual(w.result, base);
});

test('extra income goes through the same calculation', () => {
	const w = whatIfIncome(input, rules, 5000, paid);
	const direct = computeTax({ ...input, salaries: [36949] }, rules);
	assert.equal(w.result.netTax, direct.netTax);
	assert.equal(w.extraTax, direct.netTax - computeTax(input, rules).netTax);
	assert.equal(w.kept, 5000 - w.extraTax);
	assert.equal(w.balance, direct.afterCredits - 2105);
});

test('a couple: only the first salary moves', () => {
	const couple = { ...input, salaries: [30000, 20000], household: { couple: true, children: 0 } };
	const w = whatIfIncome(couple, rules, 1000, { withheldSoFar: 0, withheldToCome: 0, remainingTaxable: 0 });
	assert.equal(w.result.netTax, computeTax({ ...couple, salaries: [31000, 20000] }, rules).netTax);
});

test('next bracket limit: one euro more reaches it, and the marginal rate is unchanged up to it', () => {
	const limit = extraBeforeNextBracket(input, rules)!;
	const next = computeTax(input, rules).brackets.find((b) => b.rate === limit.rate)!;
	const at = (extra: number) => computeTax({ ...input, salaries: [input.salaries[0]! + extra] }, rules);
	assert.ok(at(limit.extra).quotient < next.from);
	assert.ok(at(limit.extra + 2).quotient >= next.from);
	assert.equal(at(limit.extra).marginalRate, computeTax(input, rules).marginalRate);
});

test('next bracket limit: two parts count, the top bracket has none', () => {
	const couple = { ...input, salaries: [30000, 20000], household: { couple: true, children: 0 } };
	const limit = extraBeforeNextBracket(couple, rules)!;
	assert.ok(computeTax({ ...couple, salaries: [30000 + limit.extra, 20000] }, rules).quotient < computeTax(couple, rules).brackets.find((b) => b.rate === limit.rate)!.from);
	assert.equal(extraBeforeNextBracket({ ...input, salaries: [900000] }, rules), null);
});

test('rate that avoids the settlement: spread on the months left and the extra income', () => {
	const reg = { withheldSoFar: 1000, withheldToCome: 500, remainingTaxable: 8000 };
	const w = whatIfIncome(input, rules, 2000, reg);
	assert.equal(w.rateToAvoid, Math.round(((w.result.afterCredits - 1000) / 10000) * 1000) / 10);
	assert.equal(whatIfIncome(input, rules, 2000, paid).rateToAvoid, null);
	assert.equal(whatIfIncome(input, rules, 2000, { ...reg, withheldSoFar: 900000 }).rateToAvoid, 0);
});

test('with no extra income the rate is the one of the page', () => {
	const months = [{ month: '2026-12', taxable: 4000, rate: 7.5, withheld: 300, projected: true }];
	const reg = regularisation(computeTax(input, rules).afterCredits, months, { withheld: 1000 });
	assert.equal(whatIfIncome(input, rules, 0, reg).rateToAvoid, reg.rateToAvoid);
});
