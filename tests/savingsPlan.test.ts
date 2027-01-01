import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthTasks } from '../src/lib/monthTasks';
import { ceilingLeft, eligibleFrom, matchCeiling, passFor, paymentWindow, planQuote, salaryGivenUp, type PlanPayment, yearWindows, entryFeeOf, fixedFees, fundOf, fundsOf, fundsByRisk, holdText, FUNDS, MAX_ENTRY_FEE, deductibleNoted, payslipMonthOf, pendingPays, wireWindow } from '../src/lib/savingsPlan';

test('matchCeiling: the 2026 figures of the employer decision, a later year falls back', () => {
	assert.equal(matchCeiling('pei', 2026), 3844.8);
	assert.equal(matchCeiling('pereco', 2026), 7689.6);
	assert.deepEqual(passFor(2026), { value: 48060, year: 2026, exact: true });
	assert.deepEqual(passFor(2027), { value: 48900, year: 2027, exact: true });
	assert.deepEqual(passFor(2029), { value: 48900, year: 2027, exact: false });
});

test('planQuote: the maximum of each plan, and the example of the decision', () => {
	assert.deepEqual(planQuote('pei', 3844.8), { match: 3844.8, voluntary: 1281.6, levy: 768.96, turnover: 4613.76, social: 372.95, invested: 3471.85, placed: 4753.45 });
	const pereco = planQuote('pereco', 7689.6);
	assert.equal(pereco.voluntary, 2563.2);
	assert.equal(pereco.turnover, 8919.94);
	assert.equal(pereco.invested, 6943.71);
	const example = planQuote('pei', 1250);
	assert.equal(example.turnover, 1500, '1 250 € d’abondement et 250 € de forfait social');
	assert.equal(example.invested, 1128.75, 'épargne nette de l’exemple de la DUE');
});

test('ceilingLeft: payments of the year taken off, two payments a year at most', () => {
	const paid: PlanPayment[] = [
		{ id: 'a', date: '2026-11-12', plan: 'pei', voluntary: 500, match: 1500 },
		{ id: 'b', date: '2025-06-10', plan: 'pei', voluntary: 1000, match: 3000 },
		{ id: 'c', date: '2026-11-12', plan: 'pereco', voluntary: 100, match: 300 }
	];
	assert.deepEqual(ceilingLeft('pei', 2026, paid), { ceiling: 3844.8, used: 1500, left: 2344.8, count: 1, countLeft: 1 });
	assert.equal(ceilingLeft('pei', 2026, []).left, 3844.8);
	const twice = [...paid, { id: 'd', date: '2026-02-10', plan: 'pei' as const, voluntary: 100, match: 300 }];
	assert.deepEqual(ceilingLeft('pei', 2026, twice), { ceiling: 3844.8, used: 1800, left: 0, count: 2, countLeft: 0 }, 'deux versements faits : plus rien cette année');
});

test('eligibleFrom: three months after the entry day', () => {
	assert.equal(eligibleFrom('2026-08-03'), '2026-11-03');
	assert.equal(eligibleFrom('2026-11-30'), '2027-02-28');
	assert.equal(eligibleFrom('2026-10-15'), '2027-01-15');
});

test('paymentWindow: the 5th to the 20th, never in January nor December', () => {
	assert.deepEqual(paymentWindow('2026-11-10'), { open: true, from: '2026-11-05', to: '2026-11-20' });
	assert.deepEqual(paymentWindow('2026-11-02'), { open: false, from: '2026-11-05', to: '2026-11-20' });
	assert.deepEqual(paymentWindow('2026-11-21'), { open: false, from: '2027-02-05', to: '2027-02-20' }, 'décembre et janvier fermés');
	assert.deepEqual(paymentWindow('2026-12-10'), { open: false, from: '2027-02-05', to: '2027-02-20' });
	assert.deepEqual(paymentWindow('2027-03-20'), { open: true, from: '2027-03-05', to: '2027-03-20' });
});

test('salaryGivenUp: what the same turnover would have paid', () => {
	assert.deepEqual(salaryGivenUp(4613.76, { month: '2026-10', netBeforeTax: 0.49, taxable: 0.54, pasRate: 6.1, cost: 9000 }), { netBeforeTax: 2260.74, taxable: 2491.43 });
});

test('monthTasks: savings plan window and gift vouchers form', () => {
	const base = { today: '2026-11-10', portage: true, imports: [], confirm: [], luccaCreated: [], telework: null, pro: 0, ameli: { active: false }, cloud: null, luccaUrl: '', ameliUrl: '' };
	const format = (n: number) => `${Math.round(n)} €`;
	const both = monthTasks({ ...base, savingsPlan: { windowTo: '2026-11-20', left: [{ label: 'PEI', amount: 3844.8 }, { label: 'PERECO-I', amount: 7689.6 }], format }, giftVouchers: true });
	assert.deepEqual(both.map((t) => [t.id, t.label, t.detail, t.auto]), [
		['savings-2026-11', 'Plan d’épargne : consignes d’abondement à donner avant le 20 novembre', 'abondement 2026 restant : PEI 3845 €, PERECO-I 7690 €', false],
		['gift-2026', 'Chèques cadeaux : formulaire à renvoyer avant le 15 novembre', 'crédités sur Swile début décembre', false]
	]);
	const used = monthTasks({ ...base, savingsPlan: { windowTo: '2026-11-20', left: [{ label: 'PEI', amount: 0 }, { label: 'PERECO-I', amount: 0 }], format } });
	assert.deepEqual(used, [], 'plafonds utilisés : plus de tâche');
	assert.deepEqual(monthTasks({ ...base, today: '2026-11-16', giftVouchers: true }), [], 'après le 15 novembre');
	assert.deepEqual(monthTasks({ ...base, today: '2026-10-10', giftVouchers: true, savingsPlan: null }), [], 'hors novembre, fenêtre fermée');
	const wire = monthTasks({ ...base, today: '2026-12-01', savingsWire: { amount: 1281.6, from: '2026-12-03', to: '2026-12-07', format } });
	assert.deepEqual(wire.map((t) => [t.id, t.label, t.auto]), [['savings-wire-2026-12', 'Plan d’épargne : virer 1282 € entre le 3 et le 7 décembre', false]]);
	assert.deepEqual(monthTasks({ ...base, today: '2026-12-08', savingsWire: { amount: 1281.6, from: '2026-12-03', to: '2026-12-07', format } }), [], 'après le 7');
});

test('yearWindows: closed in January and December, early before the seniority, then past, open and ahead', () => {
	const w = yearWindows(2026, '2026-11-10', '2026-11-03');
	assert.equal(w.length, 12);
	assert.deepEqual(w.map((m) => m.state), ['closed', 'early', 'early', 'early', 'early', 'early', 'early', 'early', 'early', 'early', 'open', 'closed']);
	assert.equal(w[10]!.from, '2026-11-05');
	assert.equal(w[10]!.to, '2026-11-20');
	const next = yearWindows(2027, '2027-03-25', '2026-11-03').map((m) => m.state);
	assert.deepEqual(next.slice(0, 5), ['closed', 'past', 'past', 'ahead', 'ahead']);
	assert.equal(yearWindows(2026, '2026-11-10', '2026-11-12')[10]!.state, 'ahead');
});

test('paymentWindow with a last day confirmed by the employer', () => {
	assert.deepEqual(paymentWindow('2026-11-10', '2026-12-05'), { open: true, from: '2026-11-05', to: '2026-12-05' });
	assert.deepEqual(paymentWindow('2026-11-25', '2026-12-05'), { open: true, from: '2026-11-25', to: '2026-12-05' });
	assert.deepEqual(paymentWindow('2026-12-03', '2026-12-05'), { open: true, from: '2026-12-03', to: '2026-12-05' });
	assert.deepEqual(paymentWindow('2026-12-06', '2026-12-05'), paymentWindow('2026-12-06'));
	assert.equal(paymentWindow('2026-12-06', '2026-12-05').from, '2027-02-05');
	assert.deepEqual(paymentWindow('2026-11-02', '2026-12-05'), { open: false, from: '2026-11-05', to: '2026-12-05' });
	assert.deepEqual(paymentWindow('2026-11-10', null), paymentWindow('2026-11-10'));
});

test('payslipMonthOf and wireWindow: the pay of the month of the instructions, the wire early the next month', () => {
	assert.equal(payslipMonthOf('2026-11-12'), '2026-11');
	assert.deepEqual(wireWindow('2026-11-12'), { from: '2026-12-03', to: '2026-12-07' });
	assert.deepEqual(wireWindow('2026-12-02'), { from: '2027-01-03', to: '2027-01-07' });
});

test('entry fees per fund, the plan\'s default fund while none is picked', () => {
	assert.equal(MAX_ENTRY_FEE, 2.5);
	assert.equal(entryFeeOf('pei'), 0.5, 'PEI by default: the money market fund');
	assert.equal(entryFeeOf('pereco'), 2.5, 'PERECO-I by default: the horizon grid, no rate given');
	assert.equal(entryFeeOf('pei', 'euro-obligations'), 1);
	assert.equal(entryFeeOf('pei', 'tempere-solidaire'), 2.5, 'no rate written: the highest');
	assert.equal(entryFeeOf('pei', 'horizon-equilibre'), 0.5, 'the grid is not open to the PEI');
	assert.equal(fundOf('pereco').id, 'horizon-equilibre');
	assert.equal(fundsOf('pei').length, 11);
	assert.equal(fundsOf('pereco').length, 12);
	assert.equal(new Set(FUNDS.map((f) => f.id)).size, 12);
});

test('fixedFees: 20 € per plan, and 12 € of account fee for one plan or 18 € for both', () => {
	assert.equal(fixedFees(['pei'], []), 32);
	assert.equal(fixedFees(['pei', 'pereco'], []), 58);
	assert.equal(fixedFees(['pereco'], ['pei']), 26);
	assert.equal(fixedFees(['pei'], ['pei']), 0);
	assert.equal(fixedFees([], []), 0);
});

test('pendingPays: a noted payment cuts the pay of its month until that payslip is read', () => {
	const ratio = { month: '2026-10', netBeforeTax: 0.5, taxable: 0.55, pasRate: 6, cost: 9000 };
	const payments = [
		{ id: 'a', date: '2026-11-12', plan: 'pei' as const, voluntary: 1000, match: 3000 },
		{ id: 'b', date: '2026-11-12', plan: 'pereco' as const, voluntary: 500, match: 1500 }
	];
	const [dec, ...rest] = pendingPays(payments, new Set(['2026-09', '2026-10']), ratio);
	assert.equal(rest.length, 0);
	assert.equal(dec!.month, '2026-11');
	const turnover = 3000 * 1.2 + 1500 * 1.16 + 58;
	assert.ok(Math.abs(dec!.turnover - turnover) < 0.01);
	assert.ok(Math.abs(dec!.taxable - turnover * 0.55) < 0.01);
	assert.ok(Math.abs(dec!.payLess - (turnover * 0.5 - turnover * 0.55 * 0.06)) < 0.02);
	assert.deepEqual(pendingPays(payments, new Set(['2026-11']), ratio), []);
	assert.deepEqual(pendingPays(payments, new Set(), null), []);
	const capped = pendingPays(payments, new Set(), { ...ratio, cost: 2000 })[0]!;
	assert.equal(capped.netBeforeTax, 1000, 'no more than the month can give');
	assert.equal(deductibleNoted(payments, 2026), 500, 'the PERECO-I payment wired in December');
	assert.equal(deductibleNoted(payments, 2027), 0);
	assert.equal(deductibleNoted([{ ...payments[1]!, date: '2026-12-02' }], 2027), 500, 'wired in January: next year');
});

test('funds: risk, holding period and yearly fees of the AXA sheet', () => {
	for (const f of FUNDS.filter((x) => x.kind !== 'Grille')) {
		assert.ok(f.risk !== undefined && f.risk >= 1 && f.risk <= 7, `${f.id}: risk level`);
		assert.ok((f.holdMonths ?? 0) > 0, `${f.id}: holding period`);
	}
	assert.equal(fundOf('pei').risk, 1, 'the PEI default is the safest fund');
	assert.equal(fundOf('pereco').risk, undefined, 'the age-based grid has no level');
	assert.deepEqual(fundsByRisk('pei').slice(0, 3).map((f) => f.id), ['monetaire', 'euro-obligations', 'tempere-solidaire']);
	assert.equal(fundsByRisk('pereco').at(-1)?.id, 'horizon-equilibre');
	assert.equal(fundsByRisk('pei').length, fundsOf('pei').length);
	assert.equal(holdText(3), 'plus de 3 mois');
	assert.equal(holdText(12), 'plus de 1 an');
	assert.equal(holdText(48), 'plus de 4 ans');
});
