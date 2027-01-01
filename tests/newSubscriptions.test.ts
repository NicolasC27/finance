import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Transaction } from '../src/lib/types';
import { detectRecurring } from '../src/lib/forecast';
import { detectNewSubscriptions, newSubscriptionItems, PAIR_DOUBT } from '../src/lib/newSubscriptions';
import { dueByMonthEnd, isDoubtful, monthlyCharges, scheduleTotal, type ScheduleItem } from '../src/lib/schedule';
import { balanceForecast } from '../src/lib/balanceForecast';
import { beforePay } from '../src/lib/payday';

/** A new subscription seen twice only: one tentative deadline, muted and counted nowhere. */

const tx = (label: string, date: string, amount: number): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT'
});

const REF = '2026-11-04';
const known = (txs: Transaction[]) => new Set(detectRecurring(txs, undefined, REF).map((r) => r.key));
const detect = (txs: Transaction[]) => detectNewSubscriptions(txs, known(txs), REF);

test('new subscription: two debits at the same price a month apart give the next one', () => {
	const txs = [tx('PRLV SEPA LUMIFLIX STUDIO', '2026-09-08', -11.99), tx('PRLV SEPA LUMIFLIX STUDIO', '2026-10-08', -11.99)];
	const [s, ...rest] = detect(txs);
	assert.equal(rest.length, 0);
	assert.equal(s!.amount, 11.99);
	assert.equal(s!.firstDate, '2026-09-08');
	assert.equal(s!.lastDate, '2026-10-08');
	assert.equal(s!.nextDate, '2026-11-09', 'the 8th of November is a Sunday');
});

test('new subscription: price within 1 %, gap 26 to 35 days, last one within 40 days', () => {
	assert.equal(detect([tx('PRLV PIXELBOX', '2026-09-20', -20), tx('PRLV PIXELBOX', '2026-10-20', -20.15)]).length, 1, '0.75 % apart');
	assert.equal(detect([tx('PRLV PIXELBOX', '2026-09-20', -20), tx('PRLV PIXELBOX', '2026-10-20', -20.5)]).length, 0, '2.5 % apart');
	assert.equal(detect([tx('PRLV PIXELBOX', '2026-09-28', -20), tx('PRLV PIXELBOX', '2026-10-20', -20)]).length, 0, '22 days apart');
	assert.equal(detect([tx('PRLV PIXELBOX', '2026-09-10', -20), tx('PRLV PIXELBOX', '2026-10-20', -20)]).length, 0, '40 days apart');
	assert.equal(detect([tx('PRLV PIXELBOX', '2026-08-20', -20), tx('PRLV PIXELBOX', '2026-09-20', -20)]).length, 0, 'last one 45 days ago');
});

test('new subscription: never a credit, a cash withdrawal, a variable subcategory or an older habit', () => {
	assert.equal(detect([tx('VIR AMI DUPONT', '2026-09-10', 30), tx('VIR AMI DUPONT', '2026-10-10', 30)]).length, 0, 'credits');
	assert.equal(detect([tx('RETRAIT DAB 0910 AGENCE NORD', '2026-09-10', -50), tx('RETRAIT DAB 0910 AGENCE NORD', '2026-10-10', -50)]).length, 0, 'cash');
	assert.equal(detect([tx('CB CARREFOUR MARKET', '2026-09-10', -42), tx('CB CARREFOUR MARKET', '2026-10-10', -42)]).length, 0, 'groceries');
	const habit = [tx('CB SALON BOUCLETTE', '2026-03-02', -25), tx('CB SALON BOUCLETTE', '2026-09-10', -25), tx('CB SALON BOUCLETTE', '2026-10-10', -25)];
	assert.equal(detect(habit).length, 0, 'a third visit earlier in the year');
});

test('new subscription: the third debit hands over to the detected series, no duplicate', () => {
	const txs = [tx('PRLV SEPA LUMIFLIX STUDIO', '2026-08-10', -11.99), tx('PRLV SEPA LUMIFLIX STUDIO', '2026-09-10', -11.99), tx('PRLV SEPA LUMIFLIX STUDIO', '2026-10-12', -11.99)];
	assert.ok(known(txs).has('PRLV SEPA LUMIFLIX STUDIO'));
	assert.equal(detect(txs).length, 0);
	assert.equal(detectNewSubscriptions(txs.slice(1), new Set(['PRLV SEPA LUMIFLIX STUDIO']), REF).length, 0, 'a known key is skipped');
});

test('new subscription item: muted, its reason in the tooltip, left out of every total', () => {
	const subs = detect([tx('PRLV SEPA LUMIFLIX STUDIO', '2026-09-08', -11.99), tx('PRLV SEPA LUMIFLIX STUDIO', '2026-10-08', -11.99)]);
	const [item] = newSubscriptionItems(subs, REF, '2027-11-04');
	assert.ok(item);
	assert.equal(item.date, '2026-11-09');
	assert.equal(item.series, 'debit:PRLV SEPA LUMIFLIX STUDIO');
	assert.equal(item.doubt, PAIR_DOUBT);
	assert.deepEqual(item.seen, { amount: 11.99, date: '2026-10-08', count: 2 });
	assert.ok(isDoubtful(item) && item.tentative);
	const rent: ScheduleItem = { id: 'rent:2026-11-05', date: '2026-11-05', kind: 'debit', label: 'Loyer', amount: 600, href: '/budget', series: 'rent', cadence: 'mensuelle' };
	const items = [rent, item];
	assert.equal(scheduleTotal(items), 600);
	assert.equal(monthlyCharges(items).total, 600);
	assert.deepEqual(dueByMonthEnd(items, REF).map((i) => i.id), ['rent:2026-11-05']);
	const pay = { date: '2026-11-28', amount: 2000, label: 'Salaire' };
	const plan = beforePay(1000, items, REF, pay);
	assert.equal(plan.total, 600);
	assert.deepEqual(plan.doubtful.map((d) => d.id), [item.id]);
	const forecast = balanceForecast({ balance: 1000, today: REF, schedule: items, pay: null, to: '2026-11-30' });
	assert.equal(forecast.days.at(-1)!.balance, 400);
	assert.deepEqual(forecast.doubtful.map((d) => d.id), [item.id]);
});

test('new subscription item: one deadline only, inside the window, never twice with a precise source', () => {
	const subs = detect([tx('PRLV SEPA LUMIFLIX STUDIO', '2026-09-08', -11.99), tx('PRLV SEPA LUMIFLIX STUDIO', '2026-10-08', -11.99)]);
	assert.equal(newSubscriptionItems(subs, REF, '2027-11-04').length, 1);
	assert.equal(newSubscriptionItems(subs, '2026-11-10', '2027-11-04').length, 0, 'expected date gone by');
	const instalment: ScheduleItem = { id: 'instalment:x:2026-11-10', date: '2026-11-10', kind: 'debit', label: 'Paiement 3 fois', amount: 11.99, href: '/transactions' };
	assert.equal(newSubscriptionItems(subs, REF, '2027-11-04', [instalment]).length, 0);
	const other: ScheduleItem = { id: 'debit:PRLV AUTRE:2026-11-10', date: '2026-11-10', kind: 'debit', label: 'Autre', amount: 11.99, href: '/budget', series: 'debit:PRLV AUTRE' };
	assert.equal(newSubscriptionItems(subs, REF, '2027-11-04', [other]).length, 1, 'another direct debit at the same price is no twin');
});
