import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIELE_STATUS, parseDevices, readActions, sanitizeMiele, trackCycles } from '../src/lib/miele';
import { isValidClient } from '../server/miele';

const device = (status: number, eco: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({
	ident: { type: { value_raw: 1, value_localized: 'Lave-linge' }, deviceName: '' },
	state: {
		status: { value_raw: status, value_localized: status === MIELE_STATUS.running ? 'En service' : 'Arrêt' },
		ProgramID: { value_raw: 1, value_localized: 'Coton' },
		programPhase: { value_raw: 260, value_localized: 'Lavage' },
		remainingTime: [1, 5],
		elapsedTime: [0, 30],
		ecoFeedback: eco,
		...extra
	}
});

test('the device list reads state, programme, times, EcoFeedback and the accepted actions', () => {
	const body = { '000123456789': device(MIELE_STATUS.running, { currentEnergyConsumption: { unit: 'kWh', value: 0.4 }, currentWaterConsumption: { unit: 'l', value: 21 }, energyForecast: 60, waterForecast: 0.5 }) };
	const [d] = parseDevices(body, { '000123456789': { processAction: [2, 3] } });
	assert.deepEqual(
		{ id: d!.id, name: d!.name, status: d!.status, program: d!.program, phase: d!.phase, remaining: d!.remaining, elapsed: d!.elapsed, kwh: d!.kwh, liters: d!.liters, ef: d!.energyForecast, wf: d!.waterForecast, actions: d!.actions },
		{ id: '000123456789', name: 'Lave-linge', status: 5, program: 'Coton', phase: 'Lavage', remaining: 65, elapsed: 30, kwh: 0.4, liters: 21, ef: 0.6, wf: 0.5, actions: ['stop', 'pause'] }
	);
	const [idle] = parseDevices({ x1: device(MIELE_STATUS.off, { currentEnergyConsumption: { value: -32768 } }) });
	assert.equal(idle!.kwh, null);
	assert.deepEqual(readActions(null), []);
	assert.deepEqual(parseDevices(null), []);
});

test('a run opens a cycle that keeps its highest values and closes when the appliance stops', () => {
	const t0 = new Date('2030-03-02T10:00:00Z');
	const run = (kwh: number, liters: number) => parseDevices({ m1: device(MIELE_STATUS.running, { currentEnergyConsumption: { value: kwh }, currentWaterConsumption: { value: liters } }) });
	const a = trackCycles({}, run(0.2, 10), t0);
	assert.equal(a.done.length, 0);
	assert.equal(a.open.m1!.start, '2030-03-02T09:30:00.000Z');
	const b = trackCycles(a.open, run(0.7, 38), new Date('2030-03-02T10:30:00Z'));
	const c = trackCycles(b.open, parseDevices({ m1: device(MIELE_STATUS.end) }), new Date('2030-03-02T11:05:00Z'));
	assert.deepEqual(c.open, {});
	assert.deepEqual(c.done, [{ device: 'm1', name: 'Lave-linge', program: 'Coton', start: '2030-03-02T09:30:00.000Z', end: '2030-03-02T11:05:00.000Z', kwh: 0.7, liters: 38 }]);
	const away = trackCycles(b.open, [], new Date('2030-03-02T11:05:00Z'));
	assert.equal(away.done.length, 0);
	assert.ok(away.open.m1);
});

test('the stored log and the developer client are checked', () => {
	const log = sanitizeMiele({ cycles: [{ device: 'm1', start: '2030-03-02T09:30:00Z', end: 'x', kwh: -1, liters: 30 }, { start: 'nope' }], open: { m2: { device: 'm2', start: '2030-03-02T09:30:00Z', kwh: 0.1 } } });
	assert.equal(log.cycles.length, 1);
	assert.deepEqual([log.cycles[0]!.end, log.cycles[0]!.kwh, log.cycles[0]!.liters], ['2030-03-02T09:30:00Z', null, 30]);
	assert.equal(log.open.m2!.kwh, 0.1);
	assert.equal(isValidClient({ clientId: '00000000-1111-2222-3333-444444444444', clientSecret: 'abcdefgh12345678' }), true);
	assert.equal(isValidClient({ clientId: 'x', clientSecret: 'abcdefgh' }), false);
	assert.equal(isValidClient({ clientId: '00000000-1111', clientSecret: 'has space inside' }), false);
});

test('an appliance off the network keeps its cycle; a cycle seen ending late ends at its expected time with its final values', () => {
	const run = parseDevices({ m1: device(MIELE_STATUS.running, { currentEnergyConsumption: { value: 0.3 } }) });
	const a = trackCycles({}, run, new Date('2030-03-02T10:00:00Z'));
	const lost = trackCycles(a.open, parseDevices({ m1: device(MIELE_STATUS.notConnected) }), new Date('2030-03-02T10:20:00Z'));
	assert.equal(lost.done.length, 0);
	assert.ok(lost.open.m1);
	const late = trackCycles(lost.open, parseDevices({ m1: device(MIELE_STATUS.end, { currentEnergyConsumption: { value: 0.9 } }) }), new Date('2030-03-02T20:00:00Z'));
	assert.equal(late.done[0]!.end, '2030-03-02T11:05:00.000Z');
	assert.equal(late.done[0]!.kwh, 0.9);
	assert.equal('eta' in late.done[0]!, false);
});

test('a cycle found already finished is logged once, as approximate', () => {
	const ended = parseDevices({ d1: device(MIELE_STATUS.end, { currentEnergyConsumption: { value: 0.4 } }, { elapsedTime: [1, 11] }) });
	const now = new Date('2030-03-02T18:00:00Z');
	const first = trackCycles({}, ended, now);
	assert.equal(first.done.length, 1);
	assert.deepEqual([first.done[0]!.start, first.done[0]!.kwh, first.done[0]!.approximate], ['2030-03-02T16:49:00.000Z', 0.4, true]);
	assert.equal(trackCycles({}, ended, new Date('2030-03-02T18:01:00Z'), first.done).done.length, 0);
	assert.equal(sanitizeMiele({ cycles: first.done }).cycles[0]!.approximate, true);
});
