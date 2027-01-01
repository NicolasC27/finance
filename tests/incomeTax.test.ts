import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CESU_PLUS, computeTax, deductionToLowerBracket, defaultTaxYear, effectiveRate, estimateReliability, homeHelpCredit, isUnemploymentBenefit, noticeGap, professionalDeduction, projectMonths, regularisation, settlementRange, taxParts, whatIfDeduction } from '../src/lib/incomeTax';
import { currentLawFor, rulesFor, rulesWarning, TAX_RULES } from '../src/lib/incomeTaxRules';

const R2025 = TAX_RULES[2025]!;
const R2026 = TAX_RULES[2026]!;
/** 2026 as it was before the law passed: still a bill. */
const BILL = { 2025: TAX_RULES[2025]!, 2026: { ...R2026, provisional: true } };

test('taxParts: couple, children, single parent', () => {
	assert.equal(taxParts({ couple: false, children: 0 }), 1);
	assert.equal(taxParts({ couple: true, children: 0 }), 2);
	assert.equal(taxParts({ couple: true, children: 2 }), 3);
	assert.equal(taxParts({ couple: true, children: 3 }), 4);
	assert.equal(taxParts({ couple: false, children: 1 }), 2, 'parent isolé : ½ part en plus');
});

test('professionalDeduction: 10 % between the floor and the cap', () => {
	assert.equal(professionalDeduction(30000, R2025), 3000);
	assert.equal(professionalDeduction(3000, R2025), 509);
	assert.equal(professionalDeduction(300, R2025), 300, 'jamais plus que le salaire');
	assert.equal(professionalDeduction(200000, R2025), 14555);
	assert.equal(professionalDeduction(0, R2025), 0);
});

test('computeTax: single 30 000 € of salary (income 2025), décote applied', () => {
	const r = computeTax({ salaries: [30000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 }, R2025);
	assert.equal(r.netIncome, 27000);
	assert.equal(r.grossTax, 1694);
	assert.equal(r.decote, 130);
	assert.equal(r.netTax, 1564);
	assert.equal(r.marginalRate, 11);
});

test('computeTax: published example, couple with two children (income 2025)', () => {
	const r = computeTax({ salaries: [30000, 25000], otherIncome: 0, household: { couple: true, children: 2 }, reductions: 0 }, R2025);
	assert.equal(r.netIncome, 49500);
	assert.equal(r.parts, 3);
	assert.equal(r.grossTax, 1617);
	assert.equal(r.capped, false);
	assert.equal(r.decote, 751);
	assert.equal(r.netTax, 866);
});

test('computeTax: family quotient cap for a high-income single parent', () => {
	const r = computeTax({ salaries: [120000], otherIncome: 0, household: { couple: false, children: 1 }, reductions: 0 }, R2025);
	assert.equal(r.netIncome, 108000);
	assert.equal(r.capped, true);
	assert.equal(r.grossTax, 23819);
	assert.equal(r.decote, 0);
	assert.equal(r.marginalRate, 41, 'plafonné : tranche calculée sans la part de l’enfant');
});

test('computeTax: actual expenses, reductions, collection threshold', () => {
	const real = computeTax({ salaries: [40000], actualExpenses: [6000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 }, R2026);
	assert.equal(real.deduction, 6000);
	const small = computeTax({ salaries: [14000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 }, R2026);
	assert.equal(small.netTax, 0, 'sous 61 € : non recouvré');
	const withCredit = computeTax({ salaries: [40000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 500 }, R2026);
	const without = computeTax({ salaries: [40000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 }, R2026);
	assert.equal(without.netTax - withCredit.netTax, 500);
});

test('rulesFor: known year exact, later year falls back to the last known one', () => {
	assert.equal(rulesFor(2026).exact, true);
	assert.equal(rulesFor(2026).provisional, false, 'loi de finances pour 2027 publiée');
	assert.equal(rulesFor(2028).exact, false);
	assert.equal(rulesFor(2028).incomeYear, 2026);
});

test('projectMonths and regularisation: payslips read, months projected to December', () => {
	const slips = [
		{ month: '2026-08', taxable: 4000, rate: 6.1, withheld: 244 },
		{ month: '2026-09', taxable: 4000, rate: 6.1, withheld: 244 },
		{ month: '2025-12', taxable: 9999, rate: 1, withheld: 99 }
	];
	const months = projectMonths(slips, 2026);
	assert.deepEqual(months.map((m) => m.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12']);
	assert.deepEqual(months.map((m) => m.projected), [false, false, true, true, true]);
	assert.equal(months[4]!.withheld, 244);
	const reg = regularisation(6000, months, { withheld: 1500 });
	assert.equal(reg.withheldSoFar, 1988);
	assert.equal(reg.withheldToCome, 732);
	assert.equal(reg.balance, 3280);
	assert.equal(reg.instalments, 4);
	assert.equal(reg.remainingTaxable, 12000);
	assert.equal(reg.rateToAvoid, 33.4);
	assert.equal(regularisation(200, months, { withheld: 0 }).balance < 0, true, 'trop prélevé : remboursement');
	assert.equal(regularisation(1500, months, { withheld: 0 }).instalments, 1, '280 € : un seul prélèvement');
	assert.equal(regularisation(2000, months, { withheld: 0 }).instalments, 4);
	assert.equal(projectMonths(slips, 2024).length, 0);
});

test('currentLawFor: the voted scale while the year is still a bill', () => {
	assert.equal(currentLawFor(2026, BILL)?.incomeYear, 2025, 'revenus 2026 : loi de finances 2026 en vigueur');
	assert.equal(currentLawFor(2026), null, 'loi publiée : plus de comparaison');
	assert.equal(currentLawFor(2025), null, 'année déjà votée : pas de comparaison');
	const input = { salaries: [44254], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 };
	const bill = computeTax(input, rulesFor(2026)).netTax;
	const current = computeTax(input, currentLawFor(2026, BILL)!).netTax;
	assert.ok(current > bill, `sans indexation l’impôt est plus élevé (${current} > ${bill})`);
});

test('rulesWarning: provisional scale after 1 January, missing year', () => {
	assert.equal(rulesWarning(2026, '2026-10-06', BILL), null, 'projet en cours de vote : normal');
	assert.match(rulesWarning(2026, '2027-01-02', BILL)!, /mettre à jour/);
	assert.match(rulesWarning(2027, '2027-03-01', BILL)!, /pas encore dans l’app.*revenus 2026.*vient aussi encore du projet/);
	assert.equal(rulesWarning(2025, '2027-05-01'), null, 'année votée : rien à signaler');
	assert.equal(rulesWarning(2026, '2027-05-01'), null);
});

test('defaultTaxYear: last year until October unless its notice is there', () => {
	assert.equal(defaultTaxYear('2027-03-10', false), 2026);
	assert.equal(defaultTaxYear('2027-08-20', true), 2027, 'avis reçu : année en cours');
	assert.equal(defaultTaxYear('2026-10-06', false), 2026);
	assert.equal(defaultTaxYear('2027-12-01', false), 2027);
});

test('isUnemploymentBenefit: France Travail and Pôle emploi credits', () => {
	assert.equal(isUnemploymentBenefit('VIR FRANCE TRAVAIL ARE 202603'), true);
	assert.equal(isUnemploymentBenefit('Pôle Emploi'), true);
	assert.equal(isUnemploymentBenefit('POLEEMPLOI'), true);
	assert.equal(isUnemploymentBenefit('VIREMENT SALAIRE ACME'), false);
	assert.equal(isUnemploymentBenefit('Travail Temporaire Interim'), false);
});

test('projectMonths with today: a missing month is past, months to come are projected, nothing after an old last payslip', () => {
	const slips = [
		{ month: '2026-03', taxable: 4000, rate: 6, withheld: 240 },
		{ month: '2026-05', taxable: 4000, rate: 6, withheld: 240 }
	];
	const months = projectMonths(slips, 2026, '2026-06-10');
	assert.deepEqual(
		months.map((m) => [m.month.slice(5), m.projected, m.missing ?? false]),
		[
			['03', false, false],
			['04', false, true],
			['05', false, false],
			['06', true, false],
			['07', true, false],
			['08', true, false],
			['09', true, false],
			['10', true, false],
			['11', true, false],
			['12', true, false]
		]
	);
	const reg = regularisation(3000, months, { withheld: 0 });
	assert.equal(reg.withheldSoFar, 720, 'the missing April counts as withheld');
	assert.equal(reg.remainingTaxable, 28000, 'only the months to come can change rate');
	assert.deepEqual(
		projectMonths(slips, 2026, '2026-08-01').map((m) => m.month.slice(5)),
		['03', '04', '05'],
		'no payslip for three months: the estimate stops'
	);
	const late = projectMonths([{ month: '2025-11', taxable: 4000, rate: 6, withheld: 240 }], 2025, '2026-01-10');
	assert.deepEqual(
		late.map((m) => [m.month.slice(5), m.projected, m.missing ?? false]),
		[
			['11', false, false],
			['12', false, true]
		],
		'a year over projects nothing'
	);
	assert.deepEqual(
		projectMonths(slips, 2026).map((m) => m.missing ?? false),
		[false, true, false, false, false, false, false, false, false, false],
		'without today, a gap is still a missing month'
	);
});

test('home help: half the spending within a cap raised by the children, refundable beyond the tax', () => {
	assert.deepEqual(homeHelpCredit(3217.4, 0), { spent: 3217, cost: 3217, advance: 0, cap: 12000, total: 1609, credit: 1609 });
	assert.equal(homeHelpCredit(20000, 0).credit, 6000);
	assert.equal(homeHelpCredit(20000, 1).cap, 13500);
	assert.equal(homeHelpCredit(20000, 3).cap, 15000);
	assert.equal(homeHelpCredit(-50, 0).credit, 0);
	assert.deepEqual(homeHelpCredit(700, 0, 700), { spent: 700, cost: 1400, advance: 700, cap: 12000, total: 700, credit: 0 });
	const mixed = homeHelpCredit(1400, 0, 300);
	assert.equal(mixed.cost, 1700);
	assert.equal(mixed.total, 850);
	assert.equal(mixed.credit, 550);
	assert.equal(homeHelpCredit(9000, 0, 9000).credit, -3000);
	assert.ok(CESU_PLUS.test('PRLV URSSAF CESU+ 09/2026'));
	assert.ok(CESU_PLUS.test('URSSAF AVANCE IMMEDIATE'));
	assert.ok(!CESU_PLUS.test('PRLV URSSAF CESU 09/2026'));
	const base = { salaries: [30000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 };
	const without = computeTax(base, R2025);
	const withCredit = computeTax({ ...base, credits: 1609 }, R2025);
	assert.equal(withCredit.netTax, without.netTax);
	assert.equal(withCredit.credits, 1609);
	assert.equal(withCredit.afterCredits, without.netTax - 1609);
	const low = computeTax({ ...base, salaries: [9000], credits: 700 }, R2025);
	assert.equal(low.netTax, 0);
	assert.equal(low.afterCredits, -700);
});

test('effectiveRate: withheld over taxable, the fallback without a taxable amount', () => {
	assert.equal(effectiveRate(48, 1600, 7.5), 3);
	assert.equal(effectiveRate(0, 1600, 7.5), 0, 'relevés sans prélèvement : 0 %, pas le taux saisi');
	assert.equal(effectiveRate(0, 0, 7.5), 7.5);
});

test('settlementRange: months without a payslip at the lowest and the highest payslip of the year', () => {
	const slips = [
		{ month: '2026-06', taxable: 4000, rate: 7.5, withheld: 300 },
		{ month: '2026-07', taxable: 4400, rate: 7.5, withheld: 330 },
		{ month: '2026-08', taxable: 3400, rate: 7.5, withheld: 255 },
		{ month: '2026-09', taxable: 4200, rate: 7.5, withheld: 315 }
	];
	const months = projectMonths(slips, 2026, '2026-11-10');
	const total = months.reduce((s, m) => s + m.taxable, 0);
	const input = { salaries: [15000 + total], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 };
	const result = computeTax(input, R2026);
	const reg = regularisation(result.afterCredits, months, { withheld: 1125 });
	const range = settlementRange(input, R2026, months, reg)!;
	assert.equal(range.months, 3, 'octobre manquant, novembre et décembre projetés');
	assert.equal(range.lowestMonth, '2026-08');
	assert.equal(range.highestMonth, '2026-07');
	assert.ok(range.low < reg.balance && reg.balance < range.high, 'l’estimation est dans la fourchette');
	const lowIncome = { ...input, salaries: [input.salaries[0]! - 3 * 800] };
	assert.equal(range.low, Math.round(computeTax(lowIncome, R2026).afterCredits - reg.withheldSoFar - reg.withheldToCome + (3 * 800 * 7.5) / 100));
	assert.equal(settlementRange(input, R2026, projectMonths(slips.slice(0, 2), 2026, '2026-08-10'), reg), null, 'deux fiches lues : pas de fourchette');
	const full = Array.from({ length: 12 }, (_, i) => ({ month: `2025-${String(i + 1).padStart(2, '0')}`, taxable: 4000 + i * 10, rate: 7.5, withheld: 300 }));
	assert.equal(settlementRange(input, R2025, projectMonths(full, 2025, '2026-11-10'), reg), null, 'année lue en entier : rien à estimer');
});

test('noticeGap: estimate against the notice, in euros and as a share', () => {
	assert.deepEqual(noticeGap(4045, 4000), { gap: 45, share: 1.1 });
	assert.deepEqual(noticeGap(3800.4, 4000), { gap: -200, share: 5 });
	assert.deepEqual(noticeGap(120, 0), { gap: 120, share: null });
});

test('deductible payments: taken off the income, what they save, the payment that leaves a bracket', () => {
	const input = { salaries: [50000], otherIncome: 0, household: { couple: false, children: 0 }, reductions: 0 };
	const base = computeTax(input, R2025);
	assert.equal(base.deductible, 0);
	const paid = computeTax({ ...input, deductible: 4000 }, R2025);
	assert.equal(paid.deductible, 4000);
	assert.equal(paid.netIncome, base.netIncome - 4000);
	const reg = { withheldSoFar: 3000, withheldToCome: 500 };
	const w = whatIfDeduction(input, R2025, 4000, reg);
	assert.equal(w.saved, base.netTax - paid.netTax);
	assert.equal(w.saved, 1200, 'tranche à 30 % : 30 % du versement');
	assert.equal(w.effort, 2800);
	assert.equal(w.balance, paid.netTax - 3500);
	const drop = deductionToLowerBracket(input, R2025)!;
	const bracket = base.brackets.find((b) => b.rate === 30)!;
	assert.deepEqual(drop, { amount: base.netIncome - bracket.from, rate: 11, from: 30 });
	assert.equal(computeTax({ ...input, deductible: drop.amount }, R2025).marginalRate, 11);
	assert.equal(computeTax({ ...input, deductible: drop.amount - 1 }, R2025).marginalRate, 30);
	assert.equal(computeTax({ ...input, deductible: 999999 }, R2025).netIncome, 0, 'jamais plus que le revenu');
	assert.equal(deductionToLowerBracket({ ...input, salaries: [9000] }, R2025), null, 'première tranche');
});

test('estimateReliability: share read, what the rest comes from, the input that raises it most', () => {
	const r = estimateReliability({ read: 16107, before: 15441, missing: { amount: 4235, months: 1 }, benefits: 0, projected: { amount: 8471, months: 2 } })!;
	assert.equal(r.read, 36);
	assert.deepEqual(r.gaps.map((g) => g.id), ['before', 'missing', 'projected']);
	assert.deepEqual(r.best, { id: 'before', read: 71 });
	const waiting = estimateReliability({ read: 30000, before: 0, missing: { amount: 0, months: 0 }, benefits: 0, projected: { amount: 10000, months: 3 } })!;
	assert.equal(waiting.read, 75);
	assert.equal(waiting.best, null, 'mois à venir : rien à saisir aujourd’hui');
	const done = estimateReliability({ read: 40000, before: 0, missing: { amount: 0, months: 0 }, benefits: 0, projected: { amount: 0, months: 0 } })!;
	assert.deepEqual(done, { read: 100, gaps: [], best: null });
	const benefits = estimateReliability({ read: 10000, before: 2000, missing: { amount: 0, months: 0 }, benefits: 8000, projected: { amount: 0, months: 0 } })!;
	assert.deepEqual(benefits.best, { id: 'benefits', read: 90 });
	assert.equal(estimateReliability({ read: 0, before: 0, missing: { amount: 0, months: 0 }, benefits: 0, projected: { amount: 0, months: 0 } }), null);
});
