import { test } from 'node:test';
import assert from 'node:assert/strict';
import { payItems, settlementItem, type SettlementSource } from '../src/lib/scheduleIncome.ts';
import { balanceForecast } from '../src/lib/balanceForecast.ts';
import { isInflow, isOutflow, monthlyCharges } from '../src/lib/schedule.ts';

/** Money expected on the account (#253): the pay and the yearly energy settlements. */

const PAY = { label: 'Salaire', href: '/portage', usual: 2000, usualNote: 'net du dernier bulletin', dates: [{ date: '2026-11-05', amount: 2150, exact: true }, { date: '2026-12-04', exact: false }, { date: '2027-01-05', exact: false }] };

test('payItems: the payslip amount first, the next months at the usual one marked « ≈ »', () => {
	const items = payItems(PAY, '2026-11-04', '2026-12-31');
	assert.deepEqual(items.map((i) => [i.date, i.amount, i.confidence, !!i.estimate]), [['2026-11-05', 2150, 'haute', false], ['2026-12-04', 2000, 'moyenne', true]]);
	assert.ok(items.every((i) => isInflow(i) && !isOutflow(i)));
	assert.equal(monthlyCharges(items).total, 0);
	assert.deepEqual(payItems(null, '2026-11-04', '2026-12-31'), []);
});

const GAS: SettlementSource = { energy: 'gas', balance: -180, due: '2026-11-10', from: '2025-11-08', to: '2026-11-07', cost: 2100, planned: 2280 };

test('settlementItem: a refund lands, a balance to pay leaves, both « ≈ »', () => {
	const refund = settlementItem(GAS, [], '2026-11-04')!;
	assert.equal(refund.kind, 'income');
	assert.equal(refund.amount, 180);
	assert.equal(refund.date, '2026-11-10');
	assert.ok(refund.estimate?.startsWith('≈ remboursement'));
	const due = settlementItem({ ...GAS, balance: 75 }, [], '2026-11-04')!;
	assert.equal(due.kind, 'debit');
	assert.ok(isOutflow(due));
});

test('settlementItem: gone once a supplier one-off shows it made, or long past, or tiny', () => {
	assert.equal(settlementItem(GAS, ['2026-11-24'], '2026-11-04'), null);
	assert.ok(settlementItem(GAS, ['2025-12-02'], '2026-11-04'));
	assert.equal(settlementItem(GAS, [], '2026-11-30'), null);
	assert.equal(settlementItem(GAS, [], '2026-11-20')!.date, '2026-11-20');
	assert.equal(settlementItem({ ...GAS, balance: 0.4 }, [], '2026-11-04'), null);
	assert.equal(settlementItem(null, [], '2026-11-04'), null);
});

test('balanceForecast: an expected refund raises the balance on its day', () => {
	const f = balanceForecast({ balance: 1000, today: '2026-11-04', to: '2026-11-12', pay: null, schedule: [{ id: 'd', date: '2026-11-06', label: 'Loyer', amount: 600, confidence: 'haute' }, { id: 'r', date: '2026-11-10', label: 'Régularisation gaz', amount: 180, confidence: 'moyenne', kind: 'income' }] });
	assert.equal(f.days.find((d) => d.date === '2026-11-10')!.balance, 580);
	assert.equal(f.low.balance, 400);
});

test('balanceForecast: each pay on its own date and amount when the schedule gives them', () => {
	const pay = { date: '2026-11-05', label: 'Salaire', amount: 2150 };
	const f = balanceForecast({ balance: 100, today: '2026-11-04', to: '2026-12-10', pay, pays: [pay, { date: '2026-11-28', label: 'Salaire', amount: 2000 }], schedule: [] });
	assert.deepEqual(f.payDates, ['2026-11-05', '2026-11-28']);
	assert.equal(f.days.at(-1)!.balance, 4250);
});
