import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heatingReference, measuredLoads, splitUses, USES } from '../src/lib/energyUses';
import { sanitizeHome } from '../src/lib/linky';

const OFF_PEAK: [number, number] = [44, 12];

/** A day of 150 W standby, a 2.5 kW water heater 1 h–3 h, a 2 kW meal at 19 h–20 h, a 1.4 kW wash 14 h–16 h. */
function day(heaterW = 2500): number[] {
	const d = Array.from({ length: 48 }, () => 150);
	for (const i of [2, 3, 4, 5]) d[i] = 150 + heaterW;
	for (const i of [38, 39]) d[i] = 150 + 2000;
	for (const i of [28, 29, 30, 31]) d[i] = 150 + 1400;
	return d;
}

test('each half hour splits into uses adding up to the measured power', () => {
	const s = splitUses([day(), day()], OFF_PEAK, { cooking: 'electric' })!;
	for (let i = 0; i < 48; i++) assert.ok(Math.abs(USES.reduce((t, u) => t + s.slots[u][i]!, 0) - day()[i]!) < 1e-6);
	assert.equal(s.water, true);
	assert.equal(s.slots.base[10], 150);
	assert.equal(s.slots.water[3], 2500);
	assert.equal(s.slots.cooking[38], 1750);
	assert.equal(s.slots.washing[29], 1150);
});

test('the questionnaire turns the water heater and cooking off when they run on gas', () => {
	const s = splitUses([day()], OFF_PEAK, { hotWater: 'gas', cooking: 'gas' })!;
	assert.equal(s.water, false);
	assert.equal(s.kwh.water, 0);
	assert.equal(s.kwh.cooking, 0);
	assert.equal(s.slots.water[3], 0);
});

const curveOf = (days: [string, number[]][]) => Object.fromEntries(days);

test('electric heating is the sustained load above the warm months, appliance spikes stay apart', () => {
	const summer = Array.from({ length: 14 }, (_, k) => [`2026-07-${String(k + 1).padStart(2, '0')}`, day()] as [string, number[]]);
	const cold = day().map((w, i) => w + (i >= 12 && i < 46 ? 1500 : 800));
	const winter = Array.from({ length: 12 }, (_, k) => [`2026-01-${String(k + 1).padStart(2, '0')}`, cold] as [string, number[]]);
	const home = { heating: 'electric' as const, hotWater: 'gas' as const, cooking: 'gas' as const };
	const warm = heatingReference(curveOf([...summer, ...winter]), home)!;
	assert.equal(warm[20], 150);
	const s = splitUses([cold], OFF_PEAK, home, warm)!;
	assert.equal(s.slots.heating[20], 1500);
	assert.equal(s.slots.heating[46], 800);
	assert.equal(s.slots.base[10], 150);
	const summerDay = splitUses([day()], OFF_PEAK, home, warm)!;
	assert.equal(summerDay.kwh.heating, 0);
	const spike = day();
	spike[40] = 150 + 2500;
	assert.equal(splitUses([spike], OFF_PEAK, home, warm)!.slots.heating[40], 0);
	assert.equal(heatingReference(curveOf(summer), { heating: 'gas' }), null);
});

test('days away do not become the warm reference', () => {
	const away = Array.from({ length: 5 }, (_, k) => [`2026-03-0${k + 1}`, Array.from({ length: 48 }, () => 150)] as [string, number[]]);
	const present = Array.from({ length: 15 }, (_, k) => [`2026-03-${String(k + 10)}`, day()] as [string, number[]]);
	const warm = heatingReference(curveOf([...away, ...present]), { heating: 'electric' })!;
	assert.equal(warm[3], day()[3]);
});

test('a water heater block across midnight is found; a range lists its uses', () => {
	const d = Array.from({ length: 48 }, () => 150);
	d[47] = 2650;
	d[0] = 2650;
	const s = splitUses([d], OFF_PEAK, {})!;
	assert.equal(s.water, true);
	assert.equal(s.slots.water[47], 2500);
});

test('days with missing half hours are left out; the stored questionnaire keeps known answers', () => {
	assert.equal(splitUses([day().map((w, i) => (i === 3 ? -1 : w))], OFF_PEAK, {}), null);
	assert.deepEqual(sanitizeHome({ hotWater: 'gas', cooking: 'mixed', heating: 'coal', dryer: true, dishwasher: 'yes' }), { hotWater: 'gas', cooking: 'mixed', dryer: true });
});

test('measured appliance cycles replace the washing guess on their days', () => {
	const at = (h: number, m = 0) => new Date(`2030-03-02T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`).toISOString();
	const loads = measuredLoads([{ start: at(14), end: at(15), kwh: 1 }, { start: at(9), end: at(9, 30), kwh: null }], '2030-03-02')!;
	assert.equal(loads[28], 1000);
	assert.equal(loads[29], 1000);
	assert.equal(loads.reduce((s, w) => s + w, 0) / 2000, 1);
	assert.equal(measuredLoads([{ start: at(14), end: at(15), kwh: 1 }], '2030-03-03'), null);
	const day = Array.from({ length: 48 }, (_, i) => (i === 28 || i === 29 ? 2400 : i >= 32 && i < 36 ? 1500 : 200));
	const guess = splitUses([day], [44, 12], { hotWater: 'gas', cooking: 'gas' })!;
	const real = splitUses([day], [44, 12], { hotWater: 'gas', cooking: 'gas' }, null, [loads])!;
	assert.equal(real.measuredDays, 1);
	assert.equal(guess.measuredDays, 0);
	assert.ok(Math.abs(real.kwh.washing - 1) < 1e-9, `washing ${real.kwh.washing}`);
	assert.equal(real.slots.washing[33], 0);
	const sum = (s: typeof real) => Object.values(s.kwh).reduce((t, k) => t + k, 0);
	assert.ok(Math.abs(sum(real) - sum(guess)) < 1e-9);
});

test('splitUses: metered plug loads are taken first as their own use', () => {
	const day = Array.from({ length: 48 }, (_, i) => (i >= 28 && i < 32 ? 1300 : 300));
	const plug = Array.from({ length: 48 }, (_, i) => (i >= 28 && i < 32 ? 1050 : 50));
	const s = splitUses([day], [0, 0], {}, null, [null], false, [{ slots: plug, kwh: 4.4 }])!;
	assert.equal(Math.round(s.kwh.plugs * 10) / 10, 3.2);
	assert.equal(s.slots.plugs[29], 1050);
	assert.equal(s.slots.base[29], 250);
	assert.equal(s.slots.base[0], 250);
	assert.equal(splitUses([day], [0, 0], {}, null, [null], false)!.kwh.plugs, 0);
});

test('splitUses: plug energy known without its hours comes off the rest, totals only', () => {
	const day = Array.from({ length: 48 }, (_, i) => (i >= 28 && i < 32 ? 1300 : 300));
	const s = splitUses([day], [0, 0], {}, null, [null], false, [{ slots: null, kwh: 1.5 }])!;
	assert.equal(Math.round(s.kwh.plugs * 10) / 10, 1.5);
	assert.equal(Math.round(s.kwh.misc * 10) / 10, 0.5);
	assert.equal(Math.round(s.kwh.base * 10) / 10, 7.2);
	assert.equal(s.slots.plugs[29], 0);
	const capped = splitUses([day], [0, 0], {}, null, [null], false, [{ slots: null, kwh: 20 }])!;
	assert.equal(Math.round(capped.kwh.plugs * 10) / 10, 2);
});

test('splitUses: a plug logged above the curve cannot empty the standby', () => {
	const day = Array.from({ length: 48 }, () => 300);
	const plug = Array.from({ length: 48 }, (_, i) => (i < 4 ? 320 : 20));
	const s = splitUses([day], [0, 0], {}, null, [null], false, [{ slots: plug, kwh: 1 }])!;
	assert.equal(s.slots.base[10], 280);
	assert.equal(s.slots.plugs[2], 20);
});

test('splitUses: the plugs use appliance by appliance', () => {
	const day = Array.from({ length: 48 }, (_, i) => (i >= 28 && i < 32 ? 1300 : 300));
	const ac = { id: 'ac', name: 'Climatiseur', slots: Array.from({ length: 48 }, (_, i) => (i >= 28 && i < 32 ? 800 : 0)), kwh: 1.6 };
	const dehum = { id: 'dh', name: 'Déshumidificateur', slots: null, kwh: 0.3 };
	const s = splitUses([day], [0, 0], {}, null, [null], false, [{ slots: ac.slots, kwh: 1.9, by: [ac, dehum] }])!;
	assert.deepEqual(s.plugs.map((p) => [p.name, Math.round(p.kwh * 10) / 10]), [['Climatiseur', 1.6], ['Déshumidificateur', 0.3]]);
	assert.equal(s.plugs[0]!.slots[29], 800);
	assert.equal(Math.round(s.kwh.plugs * 10) / 10, 1.9);
});
