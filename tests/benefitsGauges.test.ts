import { test } from 'node:test';
import assert from 'node:assert/strict';
import { claimGauge } from '../src/lib/portage';
import { frenchHolidays, isWorkingDay, mealMonthEnd } from '../src/lib/swile';
import { careCost, careLinks, certificateIsOld, type AmeliPayment } from '../src/lib/ameli';

test('claim gauge: declared against what is left to declare, month only', () => {
	const g = claimGauge([{ mois: '2026-11', total: 300 }, { mois: '2026-10', total: 999 }], [{ date: '2026-11-03', amount: 100 }, { date: '2026-10-30', amount: 50 }], '2026-11');
	assert.deepEqual(g, { declared: 300, toDeclare: 100, share: 0.75 });
});

test('claim gauge: full when everything is declared, absent when the month is empty', () => {
	assert.equal(claimGauge([{ mois: '2026-11', total: 300 }], [], '2026-11')?.share, 1);
	assert.equal(claimGauge([{ mois: '2026-10', total: 300 }], [], '2026-11'), null);
});

test('French holidays include the moving ones', () => {
	const h = frenchHolidays(2026);
	for (const d of ['2026-04-06', '2026-05-14', '2026-05-25', '2026-11-11']) assert.ok(h.has(d), d);
	assert.equal(h.size, 11);
	assert.ok(frenchHolidays(2027).has('2027-03-29'));
});

test('working days skip week-ends and holidays', () => {
	assert.equal(isWorkingDay('2026-11-09'), true);
	assert.equal(isWorkingDay('2026-11-08'), false);
	assert.equal(isWorkingDay('2026-11-11'), false);
});

test('month end: counts today while no meal was paid, without a pace falls back on the cap', () => {
	const e = mealMonthEnd([], 500, 25, '2026-11-09');
	assert.equal(e?.workdays, 15);
	assert.equal(e?.need, 375);
	assert.equal(e?.short, 0);
	assert.equal(mealMonthEnd([{ date: '2026-11-09', montant: 10 }], 500, 25, '2026-11-09')?.workdays, 14);
});

test('month end: the recent pace is used and says what is short', () => {
	const meals = ['2026-10-20', '2026-10-27', '2026-11-03', '2026-11-05'].map((date) => ({ date, montant: 19 }));
	const e = mealMonthEnd(meals, 10, 25, '2026-11-09')!;
	assert.equal(e.perDay, 3.8);
	assert.equal(e.need, 57);
	assert.equal(e.short, 47);
});

test('month end: nothing left on the last day once paid', () => {
	assert.equal(mealMonthEnd([{ date: '2026-11-30', montant: 10 }], 50, 25, '2026-11-30'), null);
});

const pay = (over: Partial<AmeliPayment>): AmeliPayment => ({ key: 'k', date: '2026-11-05', label: 'x', amount: 16.5, toInsured: true, careDate: '2026-11-01', acts: [{ nature: 'Consultation', paid: 26.5, base: 26.5, rate: 70, refunded: 18.5 }, { nature: 'Participation forfaitaire', refunded: -2 }], ...over });

test('care cost leaves the deductibles out', () => {
	assert.equal(careCost(pay({})), 26.5);
	assert.equal(careCost(pay({ acts: [] })), null);
});

test('paid back to the insured: the bank line is the full cost', () => {
	const m = careLinks([pay({})], [{ item: 'a', amount: 26.5, day: '2026-11-01' }]);
	assert.deepEqual([m.get('a')?.cost, m.get('a')?.back, m.get('a')?.kept], [26.5, 18.5, 2]);
	assert.equal(m.get('a')?.left, 8);
});

test('third-party payment: the bank line is the remainder', () => {
	const m = careLinks([pay({ toInsured: false })], [{ item: 'a', amount: 10, day: '2026-11-02' }]);
	assert.equal(m.get('a')?.left, 8);
});

test('without a usable care date, the three weeks before the payment', () => {
	const old = pay({ careDate: '1996-11-23' });
	assert.equal(careLinks([old], [{ item: 'a', amount: 26.5, day: '2026-10-20' }]).size, 1);
	assert.equal(careLinks([old], [{ item: 'a', amount: 26.5, day: '2026-10-01' }]).size, 0);
});

test('outside the week, or two candidates: nothing', () => {
	assert.equal(careLinks([pay({})], [{ item: 'a', amount: 26.5, day: '2026-11-09' }]).size, 0);
	assert.equal(careLinks([pay({})], [{ item: 'a', amount: 26.5, day: '2026-11-01' }, { item: 'b', amount: 26.5, day: '2026-11-02' }]).size, 0);
	assert.equal(careLinks([pay({ key: '1' }), pay({ key: '2' })], [{ item: 'a', amount: 26.5, day: '2026-11-01' }]).size, 0);
});

test('certificate: old strictly after 3 calendar months', () => {
	assert.equal(certificateIsOld('2026-08-09', '2026-11-09'), false);
	assert.equal(certificateIsOld('2026-08-08', '2026-11-09'), true);
});
