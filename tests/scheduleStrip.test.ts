import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceForecast } from '../src/lib/balanceForecast';
import { addDays } from '../src/lib/schedule';
import { stripBalance, stripLevel } from '../src/lib/scheduleStrip';

/** Projected balance over the day strip of the schedule page (#464). */

const november = Array.from({ length: 30 }, (_, k) => addDays('2026-11-01', k));
const pay = { date: '2026-11-27', label: 'Salaire', amount: 2400 };
const debit = (id: string, date: string, amount: number) => ({ id, date, label: id, amount });

test('stripBalance: the forecast, day for day, from today to the eve of the pay', () => {
	const forecast = balanceForecast({ balance: 1000, today: '2026-11-11', schedule: [debit('a', '2026-11-12', 100), debit('b', '2026-11-20', 300), debit('c', '2026-11-28', 50)], pay });
	const line = stripBalance(november, forecast)!;
	assert.equal(line.first, 10);
	assert.equal(line.last, 25);
	assert.equal(line.values[9], null);
	assert.equal(line.values[10], 1000);
	assert.equal(line.values[11], 900);
	assert.equal(line.values[19], 600);
	assert.equal(line.values[25], forecast.beforePay!.balance);
	assert.equal(line.values[26], null);
	assert.equal(line.floor, 0);
	assert.equal(line.ceil, 1000);
	assert.equal(line.zero, null);
	assert.equal(stripLevel(line, 600), 0.6);
	assert.ok(line.path.startsWith('M10,0 H10.5 V0 H11.5 V0.1 '));
	assert.ok(line.path.endsWith(' H26'));
});

test('stripBalance: a pay landing today is counted, the line runs to the eve of the next one', () => {
	const forecast = balanceForecast({ balance: 500, today: '2026-11-11', schedule: [], pay: { ...pay, date: '2026-11-11' }, pays: [{ ...pay, date: '2026-11-11' }, { ...pay, date: '2026-11-28' }] });
	const line = stripBalance(november, forecast)!;
	assert.equal(line.values[10], 2900);
	assert.equal(line.last, 26);
	assert.equal(line.ceil, 2900);
});

test('stripBalance: without a pay inside the strip, the line runs to its last day', () => {
	const forecast = balanceForecast({ balance: 800, today: '2026-11-11', schedule: [debit('a', '2026-11-30', 200)], pay: { ...pay, date: '2026-12-04' } });
	const line = stripBalance(november, forecast)!;
	assert.equal(line.last, 29);
	assert.equal(line.values[29], 600);
});

test('stripBalance: below zero, the scale goes down to the lowest balance and gives the zero line', () => {
	const forecast = balanceForecast({ balance: 300, today: '2026-11-11', schedule: [debit('a', '2026-11-15', 400)], pay });
	const line = stripBalance(november, forecast)!;
	assert.equal(line.floor, -100);
	assert.equal(line.ceil, 300);
	assert.equal(line.zero, 0.25);
});

test('stripBalance: nothing when today is not a day of the strip', () => {
	const forecast = balanceForecast({ balance: 300, today: '2026-12-02', schedule: [], pay: null });
	assert.equal(stripBalance(november, forecast), null);
});
