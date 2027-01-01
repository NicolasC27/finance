import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { NextInvoice, Reading, StoredInvoice } from '../src/lib/linky.ts';
import { dayOfMonth, instalmentDebits, invoiceDebit, meteredBill, nextMeteredBill, scheduleChecks, scheduleDebits, upcoming, usualDebitDay } from '../src/lib/nextDebits.ts';

const TODAY = '2026-10-29';

test('usualDebitDay: the most frequent day of the last four debits, refunds left out', () => {
	assert.equal(usualDebitDay([]), null);
	const debits = [
		{ date: '2026-06-03', amount: 50 },
		{ date: '2026-07-05', amount: 50 },
		{ date: '2026-08-05', amount: 50 },
		{ date: '2026-09-06', amount: 50 },
		{ date: '2026-09-20', amount: -30 },
		{ date: '2026-10-05', amount: 50 }
	];
	assert.equal(usualDebitDay(debits), 5);
	assert.equal(usualDebitDay([{ date: '2026-09-04', amount: 10 }, { date: '2026-10-06', amount: 10 }]), 6);
});

test('dayOfMonth clamps to the month end', () => {
	assert.equal(dayOfMonth('2026-11', 31), '2026-11-30');
	assert.equal(dayOfMonth('2027-02', 30), '2027-02-28');
	assert.equal(dayOfMonth('2026-11', 5), '2026-11-05');
});

test('instalmentDebits: the next usual days within 30 days, a month already paid skipped', () => {
	const list = instalmentDebits('elec', 61.5, 5, [{ date: '2026-10-05', amount: 61.5 }], TODAY);
	assert.deepEqual(list, [{ energy: 'elec', kind: 'instalment', date: '2026-11-05', amount: 61.5, estimate: false }]);
	const late = instalmentDebits('elec', 61.5, 30, [], TODAY);
	assert.deepEqual(late.map((d) => d.date), ['2026-10-30']);
	assert.deepEqual(instalmentDebits('elec', 61.5, 30, [{ date: '2026-10-28', amount: 61 }], TODAY), []);
	assert.deepEqual(instalmentDebits('elec', 61.5, 27, [], TODAY).map((d) => d.date), ['2026-11-27']);
});

test('scheduleDebits: printed months on the usual day, inside the horizon only', () => {
	const schedule = [
		{ month: '2026-10', amount: 48.35 },
		{ month: '2026-11', amount: 48.35 },
		{ month: '2026-12', amount: 52 }
	];
	const list = scheduleDebits('gas', schedule, 10, [{ date: '2026-10-10', amount: 48.35 }], TODAY);
	assert.deepEqual(list, [{ energy: 'gas', kind: 'instalment', date: '2026-11-10', amount: 48.35, estimate: false }]);
});

const LAST: StoredInvoice = { supplier: 'Fournisseur', number: 'F1', date: '2026-10-08', debitDate: '2026-10-13', total: 40, from: '2026-09-01', to: '2026-09-30', kwh: 200, kwhPrice: 0.2, monthly: 15, nextInvoice: '2026-11-08' };

test('invoiceDebit: the period carried at its pace, debited as long after the invoice as the last one', () => {
	const next: NextInvoice = { from: '2026-10-01', through: '2026-10-28', periodEnd: '2026-10-30', days: 28, kwh: 168, amount: 0, issued: false, due: '2026-11-08' };
	const d = invoiceDebit(next, LAST)!;
	assert.equal(d.date, '2026-11-13');
	assert.equal(d.estimate, true);
	assert.equal(d.amount, Math.round((6 * 30 * 0.2 + (15 * 12 * 30) / 365) * 100) / 100);
	assert.equal(invoiceDebit({ ...next, days: 5, kwh: 30 }, LAST), null);
	const issued = invoiceDebit({ ...next, issued: true, amount: 52.4, due: undefined }, { ...LAST, nextInvoice: undefined })!;
	assert.equal(issued.amount, 52.4);
	assert.equal(issued.date, '2026-11-12');
});

test('upcoming: inside the window, soonest first, tiny amounts left out', () => {
	const list = upcoming(
		[
			{ energy: 'gas', kind: 'settlement', date: '2026-11-10', amount: 210, estimate: true },
			{ energy: 'elec', kind: 'instalment', date: '2026-11-05', amount: 61.5, estimate: false },
			{ energy: 'gas', kind: 'instalment', date: '2026-11-05', amount: 48, estimate: false },
			{ energy: 'elec', kind: 'settlement', date: '2026-12-15', amount: 75, estimate: true },
			{ energy: 'elec', kind: 'invoice', date: '2026-11-01', amount: 0.2, estimate: true }
		],
		TODAY
	);
	assert.deepEqual(list.map((d) => `${d.energy}-${d.date}`), ['elec-2026-11-05', 'gas-2026-11-05', 'gas-2026-11-10']);
});

test('scheduleChecks: paid as printed, another amount or missing once the month is over', () => {
	const schedule = [
		{ month: '2026-07', amount: 48 },
		{ month: '2026-08', amount: 48 },
		{ month: '2026-09', amount: 48 },
		{ month: '2026-10', amount: 48 },
		{ month: '2026-11', amount: 48 }
	];
	const debits = [
		{ date: '2026-07-10', amount: 48 },
		{ date: '2026-08-10', amount: 50 },
		{ date: '2026-10-10', amount: 48 }
	];
	assert.deepEqual(scheduleChecks(schedule, debits, TODAY), { ok: 2, off: 2 });
	assert.deepEqual(scheduleChecks(schedule, debits, TODAY, undefined, (m) => m >= '2026-10'), { ok: 1, off: 0 });
	assert.deepEqual(scheduleChecks(schedule, [], '2026-07-02'), { ok: 0, off: 0 });
});

test('paid months follow the billing month: a debit slipped into the next month counts for the one before', () => {
	const slipped = (d: { date: string }) => (d.date === '2026-10-02' ? '2026-09' : d.date.slice(0, 7));
	const paid = [{ date: '2026-10-02', amount: 50 }];
	assert.deepEqual(instalmentDebits('elec', 50, 30, paid, '2026-10-05').map((d) => d.date), []);
	assert.deepEqual(instalmentDebits('elec', 50, 30, paid, '2026-10-05', 30, slipped).map((d) => d.date), ['2026-10-30']);
	const late = [{ date: '2026-11-02', amount: 50 }];
	const own = (d: { date: string }) => (d.date === '2026-11-02' ? '2026-10' : d.date.slice(0, 7));
	assert.deepEqual(scheduleDebits('gas', [{ month: '2026-10', amount: 50 }, { month: '2026-11', amount: 50 }], 30, late, '2026-10-29', 35).map((d) => d.date), ['2026-10-30']);
	assert.deepEqual(scheduleDebits('gas', [{ month: '2026-10', amount: 50 }, { month: '2026-11', amount: 50 }], 30, late, '2026-10-29', 35, own).map((d) => d.date), ['2026-11-30']);
});

test('meteredBill: the period behind a debit, carried to its end at the read pace', () => {
	const readings: Reading[] = Array.from({ length: 20 }, (_, i) => [`2026-10-${String(i + 1).padStart(2, '0')}`, 6000]);
	const bill = meteredBill(readings, LAST, '2026-11-13')!;
	assert.equal(bill.from, '2026-10-01');
	assert.equal(bill.to, '2026-10-30');
	assert.equal(bill.readDays, 20);
	assert.equal(bill.kwh, 120);
	assert.equal(bill.amount, Math.round((6 * 30 * 0.2 + (15 * 12 * 30) / 365) * 100) / 100);
	assert.equal(meteredBill(readings, LAST, '2026-11-24')?.to, '2026-10-30');
	assert.equal(meteredBill(readings, LAST, '2026-10-10'), null);
	assert.equal(meteredBill(readings, LAST, '2026-12-13'), null);
	assert.equal(meteredBill(readings.slice(0, 5), LAST, '2026-11-13'), null);
});

test('nextMeteredBill: one period per debit taken since the last invoice, late debits included', () => {
	const readings: Reading[] = Array.from({ length: 45 }, (_, i) => {
		const d = new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10);
		return [d, 5000];
	});
	const none = nextMeteredBill(readings, LAST, [])!;
	assert.equal(none.unimported, 0);
	assert.equal(none.bill.from, '2026-10-01');
	assert.equal(none.debit.date, '2026-11-12');
	const late = nextMeteredBill(readings, LAST, [{ date: '2026-11-16', amount: 35 }, { date: '2026-10-02', amount: 40 }, { date: '2026-11-20', amount: -12 }])!;
	assert.equal(late.unimported, 1);
	assert.equal(late.bill.from, '2026-10-31');
	assert.equal(late.bill.to, '2026-11-30');
	assert.equal(late.bill.readDays, 15);
	assert.equal(late.debit.date, '2026-12-13');
	assert.equal(nextMeteredBill(readings, LAST, [{ date: '2026-11-16', amount: 35 }, { date: '2026-12-14', amount: 30 }]), null);
});
