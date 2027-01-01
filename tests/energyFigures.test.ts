import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, contractMix, contractTariff, contractYearAdjustment, isAutumnClockChange, sameDaysYearBefore, yearBeforeDay, type Reading, type StoredContract } from '../src/lib/linky.ts';
import { currentStandby, nightLows, standbyYear } from '../src/lib/standby.ts';
import { applianceCosts, appliancesShare } from '../src/lib/applianceCosts.ts';
import { baselines, regulTone } from '../src/lib/energyGlance.ts';

const run = (from: string, n: number, wh: number | ((i: number) => number)): Reading[] => Array.from({ length: n }, (_, i) => [addDays(from, i), typeof wh === 'number' ? wh : wh(i)]);
const contract = (kwh: StoredContract['kwh']): StoredContract => ({ supplier: 'x', number: 'C1', since: '2026-03-15', monthlyHT: 10, monthlyTTC: 15, kwh });
/** A day drawing 1 000 W in the off-peak half hours (22 h–6 h) and 3 000 W otherwise: 1/7 of its kWh off-peak. */
const day = () => Array.from({ length: 48 }, (_, i) => (i >= 44 || i < 12 ? 1000 : 3000));
const curve = (from: string, n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [addDays(from, i), day()]));

test('contractTariff: HP/HC weighted by the off-peak share of the load curve, plain mean without it', () => {
	const c = contract({ hp: { ht: 0.2, ttc: 0.25 }, hc: { ht: 0.15, ttc: 0.18 } });
	const mix = contractMix(curve('2026-10-01', 10), '2026-10-01', '2026-10-10', [44, 12])!;
	assert.equal(Math.round(mix.offPeak * 1000) / 1000, 0.143);
	assert.equal(mix.days, 10);
	const t = contractTariff(c, mix);
	assert.equal(t.kwh, 0.24);
	assert.equal(t.approx, undefined);
	assert.equal(contractTariff(c).kwh, 0.215);
	assert.equal(contractTariff(c).approx, true);
	assert.equal(contractMix(curve('2026-10-01', 5), '2026-10-01', '2026-10-10', [44, 12]), null);
	assert.equal(contractTariff(contract({ base: { ht: 0.15, ttc: 0.2 }, hp: { ht: 1, ttc: 1 } }), mix).kwh, 0.2);
});

test('contractTariff: Tempo by the day colours when known, else a usual season (approx)', () => {
	const tempo = Object.fromEntries(['bleu', 'blanc', 'rouge'].flatMap((n, k) => [[`${n}-hp`, { ht: 0, ttc: [0.16, 0.19, 0.73][k]! }], [`${n}-hc`, { ht: 0, ttc: [0.13, 0.15, 0.16][k]! }]]));
	const c = contract(tempo);
	const days = curve('2026-10-01', 10);
	const blue = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [addDays('2026-09-30', i), 1]));
	const mix = contractMix(days, '2026-10-01', '2026-10-10', [44, 12], blue)!;
	assert.equal(mix.coloured, 10);
	assert.equal(contractTariff(c, mix).kwh, 0.1557);
	const red = { ...blue, '2026-10-05': 3 };
	const withRed = contractTariff(c, contractMix(days, '2026-10-01', '2026-10-10', [44, 12], red));
	assert.ok(withRed.kwh > 0.1557);
	const guess = contractTariff(c, contractMix(days, '2026-10-01', '2026-10-10', [44, 12]));
	assert.equal(guess.approx, true);
	assert.ok(guess.detail?.startsWith('≈'));
});

test('sameDaysYearBefore: only the read days paired with the same dates a year before', () => {
	const r = [...run('2025-10-01', 31, 10_000), ...run('2026-10-01', 28, 8_000)];
	assert.deepEqual(sameDaysYearBefore(r, '2026-10-01', '2026-10-31'), { now: 224, before: 280, days: 28, read: 28 });
	const holes = r.filter(([d]) => d !== '2025-10-03');
	assert.deepEqual(sameDaysYearBefore(holes, '2026-10-01', '2026-10-31'), { now: 216, before: 270, days: 27, read: 28 });
});

test('contractYearAdjustment: the contract year read, the rest a year before, against the instalments paid and left', () => {
	const r = run('2025-03-15', 600, 10_000);
	const paid = Array.from({ length: 7 }, (_, i) => ({ date: `2026-${String(i + 4).padStart(2, '0')}-05`, amount: 60 }));
	const a = contractYearAdjustment(r, { kwh: 0.2, monthly: 15, label: 'x' }, 60, '2026-03-15', paid, '2026-10-29')!;
	assert.equal(a.year!.to, '2027-03-14');
	assert.equal(a.year!.readDays + a.year!.estimatedDays, 365);
	assert.equal(Math.round(a.kwhYear), 3650);
	assert.equal(a.year!.debits, 7);
	assert.equal(a.year!.remaining, 5);
	assert.equal(Math.round(a.gap!), 3650 * 0.2 + 180 - 720);
	assert.equal(contractYearAdjustment(r, { kwh: 0.2, monthly: 15, label: 'x' }, null, '2026-03-15', paid, '2026-10-29'), null);
	assert.equal(contractYearAdjustment(r.filter(([d]) => d >= '2026-04-01'), { kwh: 0.2, monthly: 15, label: 'x' }, 60, '2026-03-15', paid, '2026-10-29'), null);
});

test('contractYearAdjustment: instalments left are the months before the year end, a past month without debit hides it', () => {
	const r = run('2025-03-15', 600, 10_000);
	const t = { kwh: 0.2, monthly: 15, label: 'x' };
	const paid = Array.from({ length: 6 }, (_, i) => ({ date: `2026-${String(i + 4).padStart(2, '0')}-05`, amount: 60 }));
	const early = contractYearAdjustment(r, t, 60, '2026-03-15', paid, '2026-10-03')!;
	assert.equal(early.year!.debits, 6);
	assert.equal(early.year!.remaining, 6);
	const holed = paid.filter((p) => !p.date.startsWith('2026-06'));
	assert.equal(contractYearAdjustment(r, t, 60, '2026-03-15', holed, '2026-10-29'), null);
	const since = contractYearAdjustment(r, t, 60, '2026-03-15', holed.filter((p) => p.date > '2026-06-20'), '2026-10-03', '2026-06-20')!;
	assert.equal(since.year!.debits, 3);
	assert.equal(since.year!.remaining, 6);
	const slipped = [...paid.slice(0, 5), { date: '2026-10-02', amount: 60 }];
	const moved = contractYearAdjustment(r, t, 60, '2026-03-15', slipped, '2026-10-29', '2026-03-15', (d) => (d.date === '2026-10-02' ? '2026-09' : d.date.slice(0, 7)))!;
	assert.equal(moved.year!.remaining, 6);
});

test('currentStandby: the last week once it has risen, else the 30-night mean', () => {
	const night = (w: number) => Array.from({ length: 48 }, (_, i) => (i < 12 ? (i === 5 ? w : w + 100) : 800));
	const values = [...Array(30).fill(120), 121, 119, 160, 162, 158, 161, 160];
	const c = Object.fromEntries(values.map((w, i) => [addDays('2026-10-26', i - values.length + 1), night(w)]));
	const s = currentStandby(nightLows(c))!;
	assert.ok(s.drift);
	assert.equal(Math.round(s.watts), 149);
	assert.equal(s.nights, 7);
	const flat = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [addDays('2026-10-26', -i), night(100)]));
	assert.deepEqual(currentStandby(nightLows(flat)), { watts: 100, nights: 30, drift: null });
});

test('appliances: the last 30 calendar days, the share over the days every plug counted', () => {
	const home = run('2026-02-01', 45, 10_000);
	const days = (from: string, n: number, wh: number) => Object.fromEntries(run(from, n, wh));
	const [a] = applianceCosts([{ uuid: 'a', name: 'A' }], { a: { ...days('2026-02-01', 10, 1000), ...days('2026-03-01', 10, 1000) } }, home, 0.2, '2026-03-17');
	assert.equal(a!.days, 10);
	const plugs = [{ uuid: 'a' }, { uuid: 'b' }];
	const share = appliancesShare(plugs, { a: days('2026-02-20', 25, 1000), b: days('2026-03-05', 10, 2000) }, home, '2026-03-17')!;
	assert.equal(share.days, 10);
	assert.equal(Math.round(share.share * 100), 30);
	assert.equal(appliancesShare(plugs, { a: days('2026-02-20', 25, 1000), b: days('2026-03-12', 3, 2000) }, home, '2026-03-17'), null);
});

test('baselines: each value against the 7 before it; regulTone: fair, refund, big or close', () => {
	assert.deepEqual(baselines([1, 2, 3, 4, null, 6]), [null, null, null, 2, 2.5, 2.5]);
	assert.equal(baselines([...Array(10).fill(1), 9]).at(-1), 1);
	assert.equal(regulTone(15, null, '2026-10-29'), 'fair');
	assert.equal(regulTone(-60, null, '2026-10-29'), 'refund');
	assert.equal(regulTone(120, null, '2026-10-29'), 'alert');
	assert.equal(regulTone(60, '2026-11-05', '2026-10-29'), 'alert');
	assert.equal(regulTone(60, '2027-02-05', '2026-10-29'), 'plain');
});

test('yearBeforeDay and isAutumnClockChange', () => {
	assert.equal(yearBeforeDay('2026-10-29'), '2025-10-29');
	assert.equal(yearBeforeDay('2028-02-29'), null);
	assert.equal(isAutumnClockChange('2026-10-25'), true);
	assert.equal(isAutumnClockChange('2027-10-31'), true);
	assert.equal(isAutumnClockChange('2026-10-18'), false);
	assert.equal(isAutumnClockChange('2026-03-29'), false);
});

test('standbyYear: the risen standby only when it is above the period mean', () => {
	const now = { watts: 200, since: '2026-10-20' };
	assert.deepEqual(standbyYear(72, 20, now, '2026-10-28'), { kwh: 200 * 8.76, risen: true });
	assert.deepEqual(standbyYear(120, 20, now, '2026-10-28'), { kwh: 120 / 20 * 365, risen: false });
	assert.deepEqual(standbyYear(72, 20, now, '2026-10-10'), { kwh: 72 / 20 * 365, risen: false });
	assert.deepEqual(standbyYear(72, 20, null, '2026-10-28'), { kwh: 72 / 20 * 365, risen: false });
});
