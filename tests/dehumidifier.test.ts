import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendLog, decide, isOffPeakAt, newRule, sanitizeLog, sanitizeRules, type DecisionInput, type DehumidifierRule } from '../src/lib/dehumidifier.ts';
import { LOG_KEY, RULES_KEY, SETTINGS_KEY, createAutomation, type PlugAddress } from '../server/maison.ts';

const MIN = 60_000;
const noon = new Date('2026-10-27T12:00:00').getTime();
const rule = (patch: Partial<DehumidifierRule> = {}): DehumidifierRule => ({ ...newRule('r1', 'S1', 'P1'), ...patch });
const input = (patch: Partial<DecisionInput> = {}): DecisionInput => ({ humidity: 55, humidityAt: noon - 2 * MIN, plugOn: false, lastSwitchAt: noon - 60 * MIN, now: noon, ...patch });

test('hysteresis: on at 60 % or more, off at 50 % or less, nothing in between', () => {
	assert.deepEqual(decide(rule(), input({ humidity: 60 })), { switchTo: true, reason: 'humid' });
	assert.deepEqual(decide(rule(), input({ humidity: 59 })), { switchTo: null, reason: 'band' });
	assert.deepEqual(decide(rule(), input({ humidity: 55, plugOn: true })), { switchTo: null, reason: 'band' });
	assert.deepEqual(decide(rule(), input({ humidity: 50, plugOn: true })), { switchTo: false, reason: 'dry' });
	assert.deepEqual(decide(rule(), input({ humidity: 72, plugOn: true })), { switchTo: null, reason: 'band' });
	assert.deepEqual(decide(rule(), input({ humidity: 40 })), { switchTo: null, reason: 'band' });
});

test('minimum durations: no switch before 20 minutes in the current state; unknown last switch counts as long ago', () => {
	assert.deepEqual(decide(rule(), input({ humidity: 65, lastSwitchAt: noon - 10 * MIN })), { switchTo: null, reason: 'min-off' });
	assert.deepEqual(decide(rule(), input({ humidity: 65, lastSwitchAt: noon - 20 * MIN })), { switchTo: true, reason: 'humid' });
	assert.deepEqual(decide(rule(), input({ humidity: 45, plugOn: true, lastSwitchAt: noon - 5 * MIN })), { switchTo: null, reason: 'min-on' });
	assert.deepEqual(decide(rule({ minOnMin: 0 }), input({ humidity: 45, plugOn: true, lastSwitchAt: noon - 1 })), { switchTo: false, reason: 'dry' });
	assert.deepEqual(decide(rule(), input({ humidity: 65, lastSwitchAt: null })), { switchTo: true, reason: 'humid' });
});

test('off-peak only: off at the first pass once the off-peak hours ended and the minimum on time is over, waits for them to start', () => {
	const night = new Date('2026-10-27T23:10:00').getTime();
	const hp = rule({ offPeakOnly: true, offPeak: [44, 12] });
	assert.deepEqual(decide(hp, input({ humidity: 70, now: noon })), { switchTo: null, reason: 'wait-off-peak' });
	assert.deepEqual(decide(hp, input({ humidity: 70, plugOn: true, lastSwitchAt: noon - 2 * MIN })), { switchTo: null, reason: 'min-on' });
	assert.deepEqual(decide(hp, input({ humidity: 70, plugOn: true, lastSwitchAt: noon - 20 * MIN })), { switchTo: false, reason: 'peak' });
	const six = new Date('2026-10-28T06:00:00').getTime();
	const edge = input({ humidity: 70, plugOn: true, now: six, humidityAt: six, lastSwitchAt: six - 10 * MIN });
	assert.deepEqual(decide(hp, edge), { switchTo: null, reason: 'min-on' });
	assert.deepEqual(decide(hp, { ...edge, now: six + 10 * MIN, humidityAt: six + 10 * MIN }), { switchTo: false, reason: 'peak' });
	assert.deepEqual(decide(hp, { ...edge, now: six - MIN, humidityAt: six - MIN }), { switchTo: null, reason: 'band' });
	assert.deepEqual(decide(hp, input({ humidity: 70, now: night, humidityAt: night, lastSwitchAt: night - 60 * MIN })), { switchTo: true, reason: 'humid' });
	assert.equal(isOffPeakAt(new Date('2026-10-27T05:59:00').getTime(), [44, 12]), true);
	assert.equal(isOffPeakAt(new Date('2026-10-27T06:00:00').getTime(), [44, 12]), false);
	assert.equal(isOffPeakAt(new Date('2026-10-27T13:30:00').getTime(), [26, 30]), true);
});

test('override: wins over everything (thresholds, minimum times, off-peak, a paused rule) until it ends', () => {
	const forcedOn = rule({ override: { on: true, until: noon + 30 * MIN }, offPeakOnly: true });
	assert.deepEqual(decide(forcedOn, input({ humidity: 40, lastSwitchAt: noon - MIN })), { switchTo: true, reason: 'override' });
	assert.deepEqual(decide(forcedOn, input({ humidity: 40, plugOn: true })), { switchTo: null, reason: 'override' });
	assert.deepEqual(decide(rule({ enabled: false, override: { on: false, until: noon + MIN } }), input({ plugOn: true })), { switchTo: false, reason: 'override' });
	assert.deepEqual(decide(rule({ override: { on: true, until: noon - 1 } }), input({ humidity: 40 })), { switchTo: null, reason: 'band' });
});

test('paused rule and silent sensor: nothing, but a plug left on stops once its minimum time is over', () => {
	assert.deepEqual(decide(rule({ enabled: false }), input({ humidity: 90 })), { switchTo: null, reason: 'disabled' });
	assert.deepEqual(decide(rule(), input({ humidity: 90, humidityAt: noon - 25 * MIN })), { switchTo: null, reason: 'no-reading' });
	assert.deepEqual(decide(rule(), input({ humidity: null, humidityAt: null, plugOn: true })), { switchTo: false, reason: 'stale' });
	assert.deepEqual(decide(rule(), input({ humidity: null, humidityAt: null, plugOn: true, lastSwitchAt: noon - 5 * MIN })), { switchTo: null, reason: 'no-reading' });
});

test('stored rules and log: thresholds kept apart and bounded, invalid entries dropped, 500 entries kept', () => {
	const [r] = sanitizeRules([{ id: 'r1', sensorId: 'S1', plugUuid: 'P1', onAt: 55, offAt: 70, minOnMin: -5, offPeak: [44, 99], override: { on: 'yes' } }, { id: 'bad id', sensorId: 'S', plugUuid: 'P' }]);
	assert.equal(r!.onAt, 55);
	assert.equal(r!.offAt, 53);
	assert.equal(r!.minOnMin, 0);
	assert.deepEqual(r!.offPeak, [44, 12]);
	assert.equal(r!.override, null);
	assert.equal(sanitizeRules('x').length, 0);
	let log = sanitizeLog({ entries: [{ at: 1, plug: 'P1', on: true, reason: 'humid', humidity: 61 }, { at: 2, plug: 'P1', on: false, reason: 'whatever' }], last: { P1: { on: true, at: 1 } } });
	assert.equal(log.entries.length, 1);
	for (let i = 0; i < 600; i++) log = appendLog(log, { at: 10 + i, plug: 'P1', rule: 'r1', on: i % 2 === 0, humidity: null, reason: 'manual' });
	assert.equal(log.entries.length, 500);
	assert.deepEqual(log.last.P1, { on: false, at: 609 });
});

/** Fake store, sensor and plug for the server loop. */
function rig(humidity: number | null, plugOn: boolean) {
	const store = new Map<string, string>([
		[SETTINGS_KEY, JSON.stringify({ plugs: [{ uuid: 'aaaabbbbccccdddd0001', name: 'Déshumidificateur', ip: '192.168.1.42' }] })]
	]);
	store.set(RULES_KEY, JSON.stringify([{ ...newRule('r1', 'S1', 'aaaabbbbccccdddd0001') }]));
	const plug = { on: plugOn, switches: [] as boolean[] };
	const h = { value: humidity };
	const automation = createAutomation({
		read: (k) => store.get(k) ?? null,
		write: (k, v) => void store.set(k, v),
		humidity: async (_id, now) => (h.value === null ? null : { humidity: h.value, at: now }),
		plugOn: async (_p: PlugAddress) => plug.on,
		setPlug: async (_p: PlugAddress, on: boolean) => {
			plug.on = on;
			plug.switches.push(on);
		}
	});
	return { store, plug, h, automation, log: () => sanitizeLog(JSON.parse(store.get(LOG_KEY) ?? 'null')) };
}

test('server loop: switches the plug, logs it, respects the minimum time, notices a change made outside the app', async () => {
	const r = rig(63, false);
	await r.automation.run(noon);
	assert.deepEqual(r.plug.switches, [true]);
	assert.deepEqual(r.log().entries.map((e) => [e.on, e.reason, e.humidity]), [[true, 'humid', 63]]);
	r.h.value = 48;
	await r.automation.run(noon + 5 * MIN);
	assert.deepEqual(r.plug.switches, [true], 'still within the 20 minutes');
	assert.equal(r.automation.snapshot().status[0]!.reason, 'min-on');
	await r.automation.run(noon + 21 * MIN);
	assert.deepEqual(r.plug.switches, [true, false]);
	r.plug.on = true;
	r.h.value = 55;
	await r.automation.run(noon + 50 * MIN);
	assert.deepEqual(r.log().entries.map((e) => e.reason), ['humid', 'dry', 'outside']);
	await r.automation.switchByHand({ uuid: 'aaaabbbbccccdddd0001', ip: '192.168.1.42', channel: 0 }, false, noon + 51 * MIN);
	assert.equal(r.plug.on, false);
	assert.deepEqual(r.log().entries.at(-1), { at: noon + 51 * MIN, plug: 'aaaabbbbccccdddd0001', rule: null, on: false, humidity: null, reason: 'manual' });
	await r.automation.run(noon + 52 * MIN);
	assert.equal(r.log().entries.at(-1)!.reason, 'manual', 'the next pass does not read it as outside');
});

/** Rig whose humidity read waits for `release`: a pass stays in progress until then. */
function gated(humidity: number) {
	const r = rig(humidity, false);
	let release!: () => void;
	const gate = new Promise<void>((ok) => (release = ok));
	const automation = createAutomation({
		read: (k) => r.store.get(k) ?? null,
		write: (k, v) => void r.store.set(k, v),
		humidity: async (_id, now) => {
			await gate;
			return { humidity, at: now };
		},
		plugOn: async () => r.plug.on,
		setPlug: async (_p, on) => {
			r.plug.on = on;
			r.plug.switches.push(on);
		}
	});
	return { store: r.store, plug: r.plug, automation, release };
}

test('server loop: a switch by hand waits for the pass in progress, so the pass cannot undo it', async () => {
	const { store, plug, automation, release } = gated(63);
	const pass = automation.run(noon);
	const byHand = automation.switchByHand({ uuid: 'aaaabbbbccccdddd0001', ip: '192.168.1.42', channel: 0 }, false, noon + 1);
	release();
	await Promise.all([pass, byHand]);
	assert.deepEqual(plug.switches, [true, false], 'the pass switched first, the hand last');
	assert.equal(plug.on, false);
	assert.deepEqual(sanitizeLog(JSON.parse(store.get(LOG_KEY)!)).entries.map((e) => e.reason), ['humid', 'manual']);
});

test('server loop: a pass asked while one runs comes after it and reads the rules saved meanwhile', async () => {
	const { store, automation, release } = gated(63);
	const first = automation.run(noon);
	await new Promise((ok) => setImmediate(ok));
	store.set(RULES_KEY, JSON.stringify([{ ...newRule('r1', 'S1', 'aaaabbbbccccdddd0001'), enabled: false }]));
	const second = automation.run(noon + MIN);
	assert.notEqual(first, second);
	assert.equal(automation.run(noon + MIN), second, 'a third call shares the waiting pass');
	release();
	await second;
	assert.equal(automation.snapshot().status[0]!.reason, 'disabled');
});

test('server loop: an override ending on a paused rule puts the plug back as before, once', async () => {
	const r = rig(40, false);
	const paused = (override: unknown) => r.store.set(RULES_KEY, JSON.stringify([{ ...newRule('r1', 'S1', 'aaaabbbbccccdddd0001'), enabled: false, override }]));
	paused({ on: true, until: noon + 120 * MIN });
	await r.automation.run(noon);
	assert.deepEqual(r.plug.switches, [true]);
	await r.automation.run(noon + 60 * MIN);
	assert.deepEqual(r.plug.switches, [true]);
	await r.automation.run(noon + 121 * MIN);
	assert.deepEqual(r.plug.switches, [true, false]);
	assert.equal(r.log().entries.at(-1)!.reason, 'override-end');
	assert.deepEqual(r.log().held, {});
	r.plug.on = true;
	await r.automation.run(noon + 130 * MIN);
	assert.deepEqual(r.plug.switches, [true, false], 'only once: a later change by hand stays');
	paused(null);
	r.plug.on = false;
	r.store.set(RULES_KEY, JSON.stringify([{ ...newRule('r1', 'S1', 'aaaabbbbccccdddd0001'), enabled: true, override: { on: true, until: noon + 300 * MIN } }]));
	await r.automation.run(noon + 200 * MIN);
	r.store.set(RULES_KEY, JSON.stringify([{ ...newRule('r1', 'S1', 'aaaabbbbccccdddd0001'), enabled: true, override: null }]));
	await r.automation.run(noon + 260 * MIN);
	assert.equal(r.plug.on, false, 'on an active rule the rule takes over (40 % is dry)');
	assert.equal(r.log().entries.at(-1)!.reason, 'dry');
});

test('server loop: nothing written when nothing moves; a removed plug is reported, a plug without IP still switched', async () => {
	const r = rig(55, false);
	await r.automation.run(noon);
	assert.equal(r.store.has(LOG_KEY), false);
	r.store.set(SETTINGS_KEY, JSON.stringify({ plugs: [] }));
	r.h.value = 80;
	await r.automation.run(noon + MIN);
	assert.deepEqual(r.plug.switches, []);
	assert.match(r.automation.snapshot().status[0]!.error, /retirée/);
	r.store.set(SETTINGS_KEY, JSON.stringify({ plugs: [{ uuid: 'aaaabbbbccccdddd0001', name: 'Déshumidificateur' }] }));
	await r.automation.run(noon + 2 * MIN);
	assert.deepEqual(r.plug.switches, [true]);
});
