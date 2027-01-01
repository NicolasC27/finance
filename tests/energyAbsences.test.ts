import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TRIP_SHOWN_DAYS, absenceInsights, absenceReports, abnormalElecDays, abnormalGasDays, abnormalInsight, isAway, type Absence } from '../src/lib/energyAbsences';
import { expectedGas } from '../src/lib/gasUses';
import type { HeatingSignature } from '../src/lib/gasUses';
import { addDays, type Reading } from '../src/lib/linky';

const SIG: HeatingSignature = { base: 6, water: 6, cooking: 0, slope: 3, threshold: 16, r2: 0.95, days: 365, outliers: 0, persons: 2, gasWater: false };
const FMT = { money: (e: number) => `${Math.round(e)} €`, day: (d: string) => d.slice(5) };

/** A winter of days at 4 °C: gas as the signature says (6 + 3 × 12 = 42 kWh) with a small wobble, electricity 8 kWh. */
function winter(start = '2026-01-01', days = 90) {
	const temps: Record<string, number> = {};
	const gas: Reading[] = [];
	const elec: Reading[] = [];
	for (let k = 0; k < days; k++) {
		const day = addDays(start, k);
		temps[day] = 4;
		gas.push([day, (42 + (k % 3) - 1) * 1000]);
		elec.push([day, (8 + ((k % 5) - 2) * 0.2) * 1000]);
	}
	return { temps, gas, elec };
}

test('the expected gas follows the signature', () => {
	assert.equal(expectedGas(SIG, 4), 42);
	assert.equal(expectedGas(SIG, 20), 6);
	assert.ok(isAway('2026-02-15', [{ label: 'x', start: '2026-02-14', end: '2026-02-21' }]));
});

test('heating left on during a trip is a warning with the frost-protection saving', () => {
	const { temps, gas, elec } = winter();
	const trip: Absence = { label: 'Ski', start: '2026-02-14', end: '2026-02-20' };
	const [r] = absenceReports([trip], elec, gas, temps, SIG, '2026-04-01');
	assert.equal(r!.gasDays, 7);
	assert.ok(Math.abs(r!.expectedHeating - 7 * 36) < 1e-9);
	assert.ok(Math.abs(r!.frostHeating - 7 * 3) < 1e-9);
	assert.ok(r!.heating > 0.9 * r!.expectedHeating);
	const [it] = absenceInsights([r!], null, 0.1, 0.2, FMT);
	assert.equal(it!.tone, 'warn');
	assert.match(it!.text, /« Ski » \(février\).*hors-gel/);
	assert.ok(Math.abs(it!.euros! - (r!.heating - r!.frostHeating) * 0.1) < 1e-9);
});

test('heating turned down during a trip is a saving; a summer trip says nothing of the heating', () => {
	const { temps, gas, elec } = winter();
	const trip: Absence = { label: 'Vacances', start: '2026-02-14', end: '2026-02-20' };
	const low = gas.map(([d, wh]): Reading => [d, isAway(d, [trip]) ? 5000 : wh]);
	const [r] = absenceReports([trip], elec, low, temps, SIG, '2026-04-01');
	const [it] = absenceInsights([r!], null, 0.1, 0.2, FMT);
	assert.equal(it!.tone, 'good');
	assert.match(it!.text, /tes vacances de février/);
	const warm = Object.fromEntries(Object.keys(temps).map((d) => [d, 22]));
	const [s] = absenceReports([trip], elec, low, warm, SIG, '2026-04-01');
	assert.deepEqual(absenceInsights([s!], null, 0.1, 0.2, FMT), []);
});

test('trips older than a year or not started are left out', () => {
	const { temps, gas, elec } = winter();
	const trips: Absence[] = [{ label: 'a', start: '2026-01-05', end: '2026-01-10' }, { label: 'b', start: '2026-05-01', end: '2026-05-08' }];
	assert.equal(absenceReports(trips, elec, gas, temps, SIG, '2027-02-01').length, 0);
	assert.equal(absenceReports(trips, elec, gas, temps, SIG, '2026-03-01').length, 1);
	assert.equal(absenceReports(trips, elec, gas, temps, SIG, '2026-02-09', TRIP_SHOWN_DAYS).length, 1);
	assert.equal(absenceReports(trips, elec, gas, temps, SIG, '2026-02-10', TRIP_SHOWN_DAYS).length, 0);
});

test('trip and abnormal-day stakes are one-off amounts', () => {
	const { temps, gas, elec } = winter();
	const trip: Absence = { label: 'Mer', start: '2026-02-14', end: '2026-02-20' };
	const [r] = absenceReports([trip], elec, gas, temps, null, '2026-04-01');
	assert.ok(absenceInsights([r!], 2, null, 0.2, FMT).every((i) => i.once === true));
	assert.equal(abnormalInsight([], [{ day: '2026-02-01', energy: 'elec', kwh: 20, expected: 8, excess: 12 }], null, 0.2, FMT)[0]!.once, true);
});

test('electricity well above the standby while away is a warning', () => {
	const { temps, gas, elec } = winter();
	const trip: Absence = { label: 'Mer', start: '2026-02-14', end: '2026-02-20' };
	const [r] = absenceReports([trip], elec, gas, temps, null, '2026-04-01');
	assert.equal(r!.gasDays, 0);
	assert.ok(Math.abs(r!.homePerDay! - 8) < 0.5);
	const list = absenceInsights([r!], 2, null, 0.2, FMT);
	assert.equal(list.length, 1);
	assert.equal(list[0]!.id, 'trip-elec-2026-02-14');
	assert.ok(list[0]!.euros! > 0);
	assert.deepEqual(absenceInsights([r!], 7, null, 0.2, FMT), []);
});

test('abnormal days: a gas spike and an electricity spike, trips left out', () => {
	const { temps, gas, elec } = winter();
	const trip: Absence = { label: 'x', start: '2026-03-01', end: '2026-03-05' };
	const g = gas.map(([d, wh]): Reading => [d, d === '2026-02-10' ? wh + 30000 : d === '2026-03-02' ? wh + 40000 : wh]);
	const e = elec.map(([d, wh]): Reading => [d, d === '2026-02-12' ? wh + 9000 : wh]);
	const gd = abnormalGasDays(g, temps, SIG, [trip], '2026-01-01', '2026-03-31');
	assert.deepEqual(gd.map((d) => d.day), ['2026-02-10']);
	assert.ok(Math.abs(gd[0]!.excess - 30) < 1.5);
	const ed = abnormalElecDays(e, [trip], '2026-01-01', '2026-03-31');
	assert.deepEqual(ed.map((d) => d.day), ['2026-02-12']);
	assert.deepEqual(abnormalGasDays(g, temps, SIG, [trip], '2026-02-11', '2026-03-31'), []);
	const [it] = abnormalInsight(gd, ed, 0.1, 0.2, FMT);
	assert.equal(it!.tone, 'warn');
	assert.match(it!.text, /^Jours anormaux : 02-10 gaz \+30 kWh, 02-12 élec\. \+9 kWh$/);
	assert.ok(it!.euros! > 4 && it!.euros! < 6);
	assert.deepEqual(abnormalInsight([], [], 0.1, 0.2, FMT), []);
});
