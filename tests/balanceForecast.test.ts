import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanceForecast, forecastDebitTotal, forecastHitDays, forecastHorizon, payDatesUntil, type ForecastSource } from '../src/lib/balanceForecast';
import { beforePay, type NextPay } from '../src/lib/payday';

/** Projected balance day by day (#238). */

const pay: NextPay = { date: '2026-11-27', label: 'Salaire', amount: 2400 };
const item = (id: string, date: string, amount: number, extra: Partial<ForecastSource> = {}): ForecastSource => ({ id, date, label: id, amount, ...extra });

test('forecastHorizon: a month after the pay, 30 days at least, 92 at most', () => {
	assert.equal(forecastHorizon('2026-11-02', pay), '2026-12-27');
	assert.equal(forecastHorizon('2026-11-02', null), '2026-12-02');
	assert.equal(forecastHorizon('2026-11-26', { ...pay, date: '2026-11-27' }), '2026-12-27');
	assert.equal(forecastHorizon('2026-11-02', { ...pay, date: '2027-02-20' }), '2027-02-02');
});

test('the series runs from today to the horizon with the pay landing every month', () => {
	const f = balanceForecast({ balance: 1000, today: '2026-11-02', schedule: [item('loyer', '2026-11-05', 780), item('edf', '2026-12-05', 78)], pay });
	assert.equal(f.from, '2026-11-02');
	assert.equal(f.to, '2026-12-27');
	assert.equal(f.days.length, 56);
	assert.deepEqual(f.payDates, ['2026-11-27', '2026-12-27']);
	assert.equal(f.days[0]!.balance, 1000);
	assert.equal(f.days[3]!.balance, 220);
	assert.equal(f.days[25]!.balance, 2620);
	assert.equal(f.days.at(-1)!.balance, 4942);
	assert.deepEqual(f.low, { date: '2026-11-05', balance: 220 });
	assert.deepEqual(f.beforePay, { date: '2026-11-26', balance: 220 });
	assert.deepEqual(payDatesUntil(pay, '2026-11-28', '2027-01-10'), ['2026-12-27']);
});

test('a late debit leaves today, a doubtful one is listed apart and never counted', () => {
	const f = balanceForecast({ balance: 500, today: '2026-11-02', schedule: [item('late', '2026-10-28', 100, { overdue: true }), item('maybe', '2026-11-10', 999, { confidence: 'faible' })], pay: null });
	assert.equal(f.days[0]!.balance, 400);
	assert.equal(f.days[0]!.hits[0]!.late, true);
	assert.equal(f.days[0]!.hits[0]!.date, '2026-11-02');
	assert.equal(f.doubtful.length, 1);
	assert.equal(f.days.at(-1)!.balance, 400);
});

test('instalments and an item on the 31st land on their day, the low point is the earliest minimum', () => {
	const f = balanceForecast({ balance: 300, today: '2026-01-30', schedule: [item('i1', '2026-01-31', 120), item('i2', '2026-02-28', 120), item('i3', '2026-03-31', 120)], pay: { ...pay, date: '2026-02-27' } });
	assert.equal(f.days[1]!.date, '2026-01-31');
	assert.equal(f.days[1]!.balance, 180);
	assert.equal(f.to, '2026-03-29');
	assert.deepEqual(forecastHitDays(f).map((d) => d.date), ['2026-01-31', '2026-02-27', '2026-02-28', '2026-03-27']);
	assert.deepEqual(f.low, { date: '2026-01-31', balance: 180 });
});

test('no schedule and no pay: a flat line, or a daily slope when the daily spending is asked', () => {
	const flat = balanceForecast({ balance: 250, today: '2026-11-02', schedule: [], pay: null });
	assert.ok(flat.days.every((d) => d.balance === 250));
	assert.equal(flat.beforePay, null);
	const slope = balanceForecast({ balance: 250, today: '2026-11-02', schedule: [], pay: null, dailySpend: 10 });
	assert.equal(slope.days[0]!.balance, 250);
	assert.equal(slope.days[1]!.balance, 240);
	assert.equal(slope.days.at(-1)!.balance, -50);
	assert.equal(slope.low.balance, -50);
	assert.equal(slope.low.date, '2026-12-02');
});

test('the debits until the pay reconcile with « Avant la paie »', () => {
	const schedule = [item('late', '2026-10-30', 45, { overdue: true }), item('loyer', '2026-11-05', 780), item('box', '2026-11-20', 30, { confidence: 'faible' }), item('pret', '2026-11-27', 189.4, { sensitive: true }), item('after', '2026-12-03', 50)];
	const f = balanceForecast({ balance: 1200, today: '2026-11-02', schedule, pay });
	const plan = beforePay(1200, schedule, '2026-11-02', pay);
	assert.equal(forecastDebitTotal(f, pay.date), plan.total);
	assert.equal(f.beforePay!.balance, plan.left + 189.4);
	assert.equal(f.days.find((d) => d.date === pay.date)!.balance, plan.left + pay.amount);
});
