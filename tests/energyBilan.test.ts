import { test } from 'node:test';
import assert from 'node:assert/strict';
import { elecParts, euroSplit, gasParts, nextSteps, plugNight, rangePaid, yearBridge, yearPairs } from '../src/lib/energyBilan.ts';
import { addDays, type Reading } from '../src/lib/linky.ts';
import type { HeatingSignature } from '../src/lib/gasUses.ts';

const days = (from: string, n: number, wh: (i: number, day: string) => number): Reading[] => Array.from({ length: n }, (_, i) => [addDays(from, i), wh(i, addDays(from, i))]);
const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
const night = (w: number) => [...new Array<number>(12).fill(w), ...new Array<number>(36).fill(w + 300)];
const sig: HeatingSignature = { base: 6, water: 4, cooking: 2, slope: 3, threshold: 16, r2: 0.9, days: 200, outliers: 0, persons: 2, gasWater: false };

test('paid: recurring debits of the months touched, a partial month at its share, one-offs apart', () => {
	const debits = [
		{ month: '2026-09', amount: 60, oneOff: false },
		{ month: '2026-10', amount: 62, oneOff: false },
		{ month: '2026-10', amount: 40, oneOff: true }
	];
	const full = rangePaid(debits, { from: '2026-09-01', to: '2026-10-31' })!;
	assert.equal(full.euros, 122);
	assert.equal(full.prorated, false);
	assert.equal(full.oneOffs, 40);
	const part = rangePaid(debits, { from: '2026-10-01', to: '2026-10-15' })!;
	assert.equal(round(part.euros), 30);
	assert.equal(part.prorated, true);
	const ahead = rangePaid(debits, { from: '2026-09-01', to: '2026-11-30' })!;
	assert.deepEqual([ahead.from, ahead.to, ahead.euros], ['2026-09-01', '2026-10-31', 122], 'November not debited yet: left out');
	assert.equal(rangePaid([...debits, { month: '2026-12', amount: 60, oneOff: false }], { from: '2026-09-01', to: '2026-12-31' }), null, 'a month missing inside');
	assert.equal(rangePaid(debits, { from: '2026-12-01', to: '2026-12-31' }), null);
	const settled = rangePaid([...debits, { month: '2026-11', amount: 150, oneOff: true }], { from: '2026-09-01', to: '2026-11-30' })!;
	assert.deepEqual([settled.to, settled.euros, settled.oneOffs], ['2026-11-30', 122, 190], 'a month with only a settlement counts as debited');
});

test('pairs: the read days of both years, the weather gap only with a reliable signature', () => {
	const gas = days('2025-01-01', 400, (i) => (i < 365 ? 20_000 : 25_000));
	const temps: Record<string, number> = {};
	for (let i = 0; i < 400; i++) temps[addDays('2025-01-01', i)] = i < 365 ? 10 : 8;
	const range = { from: '2026-01-01', to: '2026-01-20' };
	const plain = yearPairs(gas, range)!;
	assert.equal(plain.length, 20);
	assert.equal(plain[0]!.weather, null);
	const weather = yearPairs(gas, range, sig, temps)!;
	assert.equal(round(weather[0]!.weather!), 6, '2 °C colder × 3 kWh per degree');
	assert.equal(yearPairs(gas, range, { ...sig, r2: 0.5 }, temps)![0]!.weather, null);
	assert.equal(yearPairs(gas, { from: '2025-12-20', to: '2026-01-10' }), null, 'pairs on under 80 % of the read days');
});

test('bridge: weather, standby, plugs and absences measured, the rest what they leave', () => {
	const elec = days('2025-01-01', 400, (i) => (i < 365 ? 10_000 : 12_000));
	const range = { from: '2026-01-01', to: '2026-01-20' };
	const pairs = yearPairs(elec, range)!;
	const curve: Record<string, number[]> = {};
	for (let i = 0; i < 20; i++) {
		curve[addDays('2025-01-01', i)] = night(100);
		curve[addDays('2026-01-01', i)] = night(120);
	}
	const hh = Object.fromEntries([...Array(20).keys()].flatMap((i) => [[addDays('2025-01-01', i), night(5)], [addDays('2026-01-01', i), night(15)]]));
	const plugs = [{ name: 'Déshumidificateur', days: Object.fromEntries([...Array(20).keys()].flatMap((i) => [[addDays('2025-01-01', i), 500], [addDays('2026-01-01', i), 800]])), hh }];
	const b = yearBridge(pairs, { curve, plugs, absences: [{ label: 'Ski', start: '2025-01-19', end: '2025-01-20' }] })!;
	assert.equal(b.before, 200);
	assert.equal(b.now, 240);
	assert.deepEqual(
		b.steps.map((s) => s.id),
		['standby', 'plugs', 'absences']
	);
	assert.equal(round(b.steps[0]!.kwh), round((10 * 24 * 18) / 1000), '20 W more at night, 10 W of it the plug’s own: on the 18 days home both years');
	assert.equal(round(b.steps[1]!.kwh), round(0.3 * 18));
	assert.equal(round(b.steps[2]!.kwh), 4, 'two days away a year before: their whole gap');
	assert.equal(round(b.before + b.steps.reduce((s, x) => s + x.kwh, 0) + b.rest), b.now);
	const bare = yearBridge(pairs)!;
	assert.equal(bare.steps.length, 0);
	assert.equal(bare.rest, 40);
	const blind = yearBridge(pairs, { curve, plugs: [{ name: 'X', days: plugs[0]!.days }] })!;
	assert.deepEqual(
		blind.steps.map((s) => s.id),
		['standby'],
		'a plug whose night draw is unknown is left to the rest beside a standby step'
	);
	const thin: Record<string, number[]> = { '2026-01-01': night(120), '2025-01-01': night(100) };
	assert.equal(yearBridge(pairs, { curve: thin })!.steps.length, 0, 'nights on under 80 % of the days');
});

test('euros: volume at last year’s price, price gap on this year’s kWh; null without a price a year before', () => {
	const elec = days('2025-01-01', 375, (i) => (i < 365 ? 10_000 : 12_000));
	const pairs = yearPairs(elec, { from: '2026-01-01', to: '2026-01-10' })!;
	const prices = { periods: [{ from: '2024-12-01', to: '2025-12-31', kwh: 0.2, monthly: 10 }], current: { kwh: 0.25, monthly: 12 } };
	const s = euroSplit(pairs, prices)!;
	assert.equal(round(s.volume), 4, '20 kWh more × 0.20');
	assert.equal(round(s.price), 6, '120 kWh × 0.05');
	assert.equal(round(s.delta), 10);
	assert.equal(euroSplit(pairs, { periods: [], current: { kwh: 0.25, monthly: 12 } }), null);
});

test('electricity parts: standby, top plugs then the others, exact Miele cycles, the rest', () => {
	const elec = days('2026-01-01', 10, () => 10_000);
	const curve: Record<string, number[]> = {};
	for (let i = 0; i < 10; i++) curve[addDays('2026-01-01', i)] = night(100);
	const plug = (name: string, wh: number) => ({ name, days: Object.fromEntries(elec.map(([d]) => [d, wh])), floor: 1 });
	const cycles = [
		{ device: 'a', name: 'Lave-linge', program: 'Coton', start: '2026-01-03T10:00', end: '2026-01-03T12:00', kwh: 1, liters: 50 },
		{ device: 'a', name: 'Lave-linge', program: 'Coton', start: '2026-01-04T10:00', end: '2026-01-04T12:00', kwh: 1.2, liters: 50, approximate: true }
	];
	const p = elecParts(elec, { from: '2026-01-01', to: '2026-01-10' }, { curve, plugs: [plug('A', 400), plug('B', 300), plug('C', 200), plug('D', 100), plug('E', 50)], cycles })!;
	assert.equal(p.total, 100);
	assert.deepEqual(
		p.parts.map((x) => [x.id, round(x.kwh)]),
		[
			['standby', 22.8],
			['plug:A', 4],
			['plug:B', 3],
			['plug:C', 2],
			['plugs-other', 1.5],
			['miele', 1]
		]
	);
	assert.equal(round(p.rest), 65.7);
	const bare = elecParts(elec, { from: '2026-01-01', to: '2026-01-10' }, { curve, plugs: [{ name: 'Y', days: plug('Y', 400).days }] })!;
	assert.deepEqual(
		bare.parts.map((x) => x.id),
		['standby'],
		'a plug without night draw is left to the rest beside the standby'
	);
	assert.equal(plugNight({ name: 'Z', days: {}, hh: { '2026-01-01': night(7) }, floor: 2 }, '2026-01-01'), 7);
	assert.equal(plugNight({ name: 'Z', days: {}, floor: 2 }, '2026-01-01'), 2);
	assert.equal(plugNight({ name: 'Z', days: {} }, '2026-01-01'), null);
	assert.equal(elecParts(elec, { from: '2026-01-01', to: '2026-01-10' }, { plugs: [plug('X', 10_500)] }), null, 'parts beyond the meter');
	assert.equal(elecParts(elec, { from: '2026-01-01', to: '2026-01-10' }), null);
	const short = { name: 'F', days: { '2026-01-01': 5000 } };
	assert.equal(elecParts(elec, { from: '2026-01-01', to: '2026-01-10' }, { plugs: [short] }), null, 'a plug counted on under 80 % of the days');
});

test('gas parts: heating against hot water and cooking only with a reliable signature', () => {
	const gas = days('2026-01-01', 10, () => 30_000);
	const temps: Record<string, number> = {};
	for (let i = 0; i < 10; i++) temps[addDays('2026-01-01', i)] = 6;
	const p = gasParts(gas, { from: '2026-01-01', to: '2026-01-10' }, temps, sig)!;
	assert.equal(round(p.parts[0]!.kwh), 240);
	assert.equal(round(p.parts[1]!.kwh), 60);
	assert.equal(p.rest, 0);
	assert.ok(p.parts.every((x) => x.estimate));
	assert.equal(gasParts(gas, { from: '2026-01-01', to: '2026-01-10' }, temps, { ...sig, r2: 0.4 }), null);
	assert.equal(gasParts(gas, { from: '2026-01-01', to: '2026-01-10' }, { '2026-01-01': 6 }, sig), null);
});

test('next steps: the three of the energy worth the most a year, under a euro left out', () => {
	const step = (id: string, euros: number, energy: 'elec' | 'gas' = 'elec') => ({ id, energy, text: id, euros, title: '' });
	const list = [step('a', 10), step('b', 80), step('c', 0.4), step('d', 30), step('e', 20), step('g', 500, 'gas')];
	assert.deepEqual(
		nextSteps(list, 'elec').map((s) => s.id),
		['b', 'd', 'e']
	);
	assert.deepEqual(
		nextSteps(list, 'gas').map((s) => s.id),
		['g']
	);
});
