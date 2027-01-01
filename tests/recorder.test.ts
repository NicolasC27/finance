import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECORD_KEYS, SLOW_MS, createRecorder, type RecorderDeps } from '../server/recorder.ts';
import { MIELE_STATUS, type MieleDevice } from '../src/lib/miele.ts';

const NOW = Date.parse('2026-10-20T10:00:00');
const plug = { uuid: '0123456789abcdef0123', name: 'Prise', type: 'mss305', ip: null, channel: 0 };

function fakeDeps(over: Partial<RecorderDeps> = {}) {
	const store = new Map<string, string>([[RECORD_KEYS.settings, JSON.stringify({ sensors: [], plugs: [plug] })]]);
	const calls = { plugs: 0, miele: 0 };
	const deps: RecorderDeps = {
		read: (k) => store.get(k) ?? null,
		write: (k, v) => void store.set(k, v),
		plugs: async (targets, now) => {
			calls.plugs++;
			return targets.map((t) => ({ uuid: t.uuid, at: now, on: true, watts: 800, volts: 230, amps: 3.5, days: [{ date: '2026-10-19', wh: 4200 }] }));
		},
		switchbot: async () => null,
		hue: async () => null,
		miele: async () => {
			calls.miele++;
			return null;
		},
		...over
	};
	return { store, calls, deps };
}

test('recorder: logs the plugs into the store and keeps their last reading', async () => {
	const { store, deps } = fakeDeps();
	const r = createRecorder(deps);
	await r.run(NOW);
	const log = JSON.parse(store.get(RECORD_KEYS.plugs)!);
	assert.equal(log['0123456789abcdef0123'].d['2026-10-19'], 4200);
	assert.equal(r.snapshot().plugs[0]!.watts, 800);
});

test('recorder: plugs every five minutes, an error kept per source', async () => {
	const { calls, deps } = fakeDeps({
		switchbot: async () => {
			throw new Error('SwitchBot injoignable');
		}
	});
	const r = createRecorder(deps);
	await r.run(NOW);
	await r.run(NOW + 60_000);
	assert.equal(calls.plugs, 1);
	await r.run(NOW + SLOW_MS);
	assert.equal(calls.plugs, 2);
	assert.equal(r.snapshot().errors.switchbot?.message, 'SwitchBot injoignable');
	assert.equal(r.snapshot().linked.hue, false);
	await r.run(NOW + SLOW_MS + 1000, true);
	assert.equal(calls.plugs, 3);
});

test('recorder: a Miele cycle that ends is logged, checked every minute while it runs', async () => {
	let phase: 'run' | 'end' = 'run';
	const device = (running: boolean): MieleDevice => ({ id: 'w1', name: 'Lave-linge', type: 'Lave-linge', status: running ? MIELE_STATUS.running : MIELE_STATUS.end, statusLabel: '', program: 'Coton', phase: '', remaining: running ? 30 : 0, elapsed: 60, kwh: 0.6, liters: 45, energyForecast: null, waterForecast: null, actions: [] });
	const { store, calls, deps } = fakeDeps({
		miele: async () => {
			calls.miele++;
			return [device(phase === 'run')];
		}
	});
	const r = createRecorder(deps);
	await r.run(NOW);
	phase = 'end';
	await r.run(NOW + 60_000);
	assert.equal(calls.miele, 2);
	const log = JSON.parse(store.get(RECORD_KEYS.miele)!);
	assert.equal(log.cycles.length, 1);
	assert.equal(log.cycles[0].kwh, 0.6);
});

test('recorder: a forced run arriving during a pass runs right after it', async () => {
	const { calls, deps } = fakeDeps();
	const r = createRecorder(deps);
	const first = r.run(NOW);
	const forced = r.run(NOW + 1000, true);
	await Promise.all([first, forced]);
	assert.equal(calls.plugs, 2);
	await r.run(NOW + 2000, 'miele');
	assert.equal(calls.plugs, 2);
});
