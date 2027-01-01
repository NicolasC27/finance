import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expensesPaidWith, instructionMail, monthBefore, monthRates, monthRoom, peiOverPay, wawashiToCharge } from '../src/lib/monthRoom';
import { planQuote } from '../src/lib/savingsPlan';

test('monthRates reads the shares of one statement month', () => {
	const rates = monthRates({ mois: '2026-10', ca: 10_000, fraisGestion: -500, chargesActivite: -50, reserve: -200 });
	assert.deepEqual(rates, { month: '2026-10', fees: 0.05, charges: 0.005, reserve: 0.02 });
	assert.equal(monthRates({ mois: '2026-10' }), null);
	assert.equal(monthRates(undefined), null);
});

test('monthRoom: turnover of the days worked, less fees, charges, reserve and vouchers', () => {
	const rates = { month: '2026-10', fees: 0.05, charges: 0.005, reserve: 0.02 };
	const room = monthRoom(20, 500, rates, 750);
	assert.equal(room.turnover, 10_000);
	assert.equal(room.fees, 500);
	assert.equal(room.charges, 50);
	assert.equal(room.reserve, 200);
	assert.equal(room.available, 8500);
	assert.equal(monthRoom(20, 500, rates).available, 9250);
	assert.equal(monthRoom(1, 500, rates, 5000).available, 0, 'never below zero');
});

test('monthRoom: the expense claims of the month before and the Wawashi claims come off too', () => {
	const rates = { month: '2026-10', fees: 0.05, charges: 0.005, reserve: 0.02 };
	const room = monthRoom(20, 500, rates, 750, { expenses: 400, wawashi: 200 });
	assert.equal(room.expenses, 400);
	assert.equal(room.wawashi, 200);
	assert.equal(room.wawashiFee, 10);
	assert.equal(room.available, 8500 - 400 - 210);
	assert.equal(monthRoom(20, 500, rates, 750, { expenses: -5 }).available, 8500, 'a negative extra is ignored');
});

test('expensesPaidWith: the reports of the month before the pay', () => {
	const reports = [
		{ mois: '2026-10', total: 120.5 },
		{ mois: '2026-10', total: 30 },
		{ mois: '2026-11', total: 999 }
	];
	assert.deepEqual(expensesPaidWith(reports, '2026-11'), { month: '2026-10', total: 150.5, count: 2 });
	assert.deepEqual(expensesPaidWith(reports, '2026-10'), { month: '2026-09', total: 0, count: 0 });
	assert.equal(monthBefore('2027-01'), '2026-12');
});

test('wawashiToCharge: claims validated or waiting, not those already sent, paid or rejected', () => {
	const claims = [
		{ step: 'accepted', amount: 100, accepted: 80 },
		{ step: 'pending', amount: 50 },
		{ step: 'sent', amount: 70 },
		{ step: 'paid', amount: 40 },
		{ step: 'rejected', amount: 30 }
	];
	assert.deepEqual(wawashiToCharge(claims), { total: 130, count: 2 });
	assert.deepEqual(wawashiToCharge([]), { total: 0, count: 0 });
});

test('peiOverPay: what goes beyond a quarter of the gross pay', () => {
	assert.equal(peiOverPay(1000, 20_000), 0);
	assert.equal(peiOverPay(1500, 4000), 500);
});

test('instructionMail lists each plan and when the payment is wired', () => {
	const money = (n: number) => `${n.toFixed(2)} €`;
	const month = (m: string) => (m === '2026-11' ? 'novembre' : 'décembre');
	const text = instructionMail(
		[
			{ plan: 'pei', quote: planQuote('pei', 3000), fund: 'Capital Monétaire 2R' },
			{ plan: 'pereco', quote: planQuote('pereco', 1500), fund: null }
		],
		'2026-11',
		{ from: '2026-12-03', to: '2026-12-07' },
		money,
		month
	);
	assert.match(text, /consignes d’abondement pour novembre/);
	assert.match(text, /- PEI : abondement de 3000\.00 €, pour un versement volontaire de 1000\.00 € \(Capital Monétaire 2R\)/);
	assert.match(text, /- PERECO-I : abondement de 1500\.00 €, pour un versement volontaire de 500\.00 €\n/);
	assert.match(text, /virement de 1500\.00 € entre le 3 et le 7 décembre/);
});
