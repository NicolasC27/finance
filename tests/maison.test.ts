import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchbotHeaders, isValidSwitchbot, nextStatus } from '../server/switchbot.ts';
import { isClimateType, isOutdoorType, parseDeviceList, parseStatus, switchbotFailure } from '../src/lib/switchbot.ts';
import { addPoints, closeHours, dailyIndoorMean, extremes, last24h, localDay, sanitizeArchive, sanitizeRecent, sensorDayMean, toPoint, type ClimateArchive } from '../src/lib/climate.ts';
import { mergeSensors, outdoorIds, sanitizeSettings } from '../src/lib/maison.ts';

const at = (iso: string) => new Date(iso).getTime();

test('SwitchBot signing: base64 HMAC-SHA256 of token + t + nonce with the secret (vector computed with Python hmac)', () => {
	const h = switchbotHeaders({ token: 'abcdef0123456789abcdef0123456789', secret: '0123456789abcdef' }, 1700000000000, '5b7f0d3e-0000-4000-8000-000000000000');
	assert.equal(h.sign, 'Yv5Gke1h221hDamt1Z5NmQ+Daj4OrKruHpgBSKqrfss=');
	assert.equal(h.authorization, 'abcdef0123456789abcdef0123456789');
	assert.equal(h.t, '1700000000000');
	assert.equal(h.nonce, '5b7f0d3e-0000-4000-8000-000000000000');
	assert.equal(isValidSwitchbot({ token: 'abcdef0123456789abcdef0123456789', secret: '0123456789abcdef' }), true);
	assert.equal(isValidSwitchbot({ token: 'short', secret: '0123456789abcdef' }), false);
	assert.equal(isValidSwitchbot({ token: 'abcdef0123456789abcdef0123456789', secret: 'with space inside' }), false);
});

test('SwitchBot bodies: climate devices only, status values bounded, failures in words', () => {
	const list = parseDeviceList({
		statusCode: 100,
		body: {
			deviceList: [
				{ deviceId: 'A1', deviceName: 'Séjour', deviceType: 'MeterPlus', enableCloudService: true, hubDeviceId: 'H' },
				{ deviceId: 'A2', deviceName: 'Balcon', deviceType: 'WoIOSensor', enableCloudService: true },
				{ deviceId: 'A3', deviceName: 'Rideau', deviceType: 'Curtain', enableCloudService: true },
				{ deviceId: 'A4', deviceName: 'Hub', deviceType: 'Hub 2' },
				{ deviceId: 'A5', deviceName: 'Cave', deviceType: 'Meter', enableCloudService: false },
				{ deviceId: 'A6', deviceName: 'Entrée', deviceType: 'Motion Sensor' }
			],
			infraredRemoteList: []
		}
	});
	assert.deepEqual(
		list.map((d) => d.id),
		['A2', 'A4', 'A1']
	);
	assert.equal(isClimateType('MeterPro(CO2)'), true);
	assert.equal(isClimateType('Hub Mini'), false);
	assert.equal(isOutdoorType('WoIOSensor'), true);
	assert.equal(isOutdoorType('Meter'), false);
	assert.deepEqual(parseStatus('A1', { statusCode: 100, body: { deviceId: 'A1', deviceType: 'Meter', temperature: 21.4, humidity: 48, battery: 87 } }, 5), { id: 'A1', temperature: 21.4, humidity: 48, battery: 87, at: 5 });
	assert.deepEqual(parseStatus('A1', { statusCode: 100, body: { temperature: 21.4, humidity: 130 } }, 5), { id: 'A1', temperature: 21.4, humidity: null, battery: null, at: 5 });
	assert.equal(parseStatus('A1', { statusCode: 100, body: { power: 'on' } }, 5), null);
	assert.equal(parseStatus('A1', { statusCode: 161, message: 'device offline' }, 5), null);
	assert.equal(switchbotFailure({ statusCode: 161 }), 'appareil hors ligne');
	assert.equal(switchbotFailure({ statusCode: 100 }), null);
});

test('recent points: one per sensor and minute, sorted, 26 hours kept', () => {
	const now = at('2026-10-27T12:00:00');
	const m = (iso: string) => Math.floor(at(iso) / 60_000);
	const a = addPoints({}, { S: [toPoint({ temperature: 20.04, humidity: 50.4, at: at('2026-10-27T11:00:00') }), [m('2026-10-26T09:00:00'), 190, 40]] }, now);
	assert.deepEqual(a.S, [[m('2026-10-27T11:00:00'), 200, 50]]);
	const b = addPoints(a, { S: [[m('2026-10-27T11:00:00'), 205, 51], [m('2026-10-27T10:00:00'), 199, 49]] }, now);
	assert.deepEqual(b.S, [
		[m('2026-10-27T10:00:00'), 199, 49],
		[m('2026-10-27T11:00:00'), 205, 51]
	]);
	assert.deepEqual(sanitizeRecent({ S: [[1, 2, 3], ['x', 1, 1], [2, null, 'h']], T: 'bad' }), { S: [[1, 2, 3], [2, null, null]] });
});

test('hours close into the archive once over, means rounded, written only on change', () => {
	const now = at('2026-10-27T12:10:00');
	const m = (iso: string) => Math.floor(at(iso) / 60_000);
	const recent = { S: [[m('2026-10-27T10:00:00'), 200, 50], [m('2026-10-27T10:30:00'), 203, 52], [m('2026-10-27T11:05:00'), 210, 55], [m('2026-10-27T12:05:00'), 220, 60]] as [number, number, number][] };
	const first = closeHours({}, recent, now);
	assert.equal(first.changed, true);
	const row = first.archive.S!['2026-10-27']!;
	assert.deepEqual([row[20], row[21], row[22], row[23], row[24], row[25]], [202, 51, 210, 55, null, null]);
	assert.equal(closeHours(first.archive, recent, now).changed, false);
	const old: ClimateArchive = { S: { '2025-01-01': Array.from({ length: 48 }, () => 1) } };
	assert.equal(closeHours(old, {}, now).archive.S!['2025-01-01'], undefined);
	assert.deepEqual(sanitizeArchive({ S: { '2026-10-27': [1, 2], '2026-10-26': Array.from({ length: 48 }, () => 3), bad: [] } }), { S: { '2026-10-26': Array.from({ length: 48 }, () => 3) } });
});

test('today’s extremes and the last 24 hours', () => {
	const m = (iso: string) => Math.floor(at(iso) / 60_000);
	const points: [number, number | null, number | null][] = [
		[m('2026-10-26T23:00:00'), 150, 70],
		[m('2026-10-27T06:00:00'), 185, 55],
		[m('2026-10-27T14:00:00'), 214, null],
		[m('2026-10-27T15:00:00'), null, 48]
	];
	assert.deepEqual(extremes(points, at('2026-10-27T00:00:00'), at('2026-10-28T00:00:00')), { tMin: 18.5, tMax: 21.4, hMin: 48, hMax: 55 });
	assert.equal(extremes(points, at('2026-10-29T00:00:00'), at('2026-10-30T00:00:00')), null);
	assert.equal(last24h(points, at('2026-10-27T23:30:00')).length, 3);
});

test('daily mean indoor temperature: indoor sensors with 12 hours or more, outdoor left out', () => {
	const day = '2026-10-20';
	const full = (t: number) => Array.from({ length: 48 }, (_, i) => (i % 2 === 0 ? t : 50));
	const half = Array.from({ length: 48 }, (_, i) => (i < 20 && i % 2 === 0 ? 300 : null));
	const archive: ClimateArchive = { A: { [day]: full(200) }, B: { [day]: full(190) }, C: { [day]: half }, OUT: { [day]: full(80) } };
	assert.equal(sensorDayMean(archive, 'A', day), 20);
	assert.equal(sensorDayMean(archive, 'C', day), null);
	assert.equal(dailyIndoorMean(archive, day, new Set(['OUT'])), 19.5);
	assert.equal(dailyIndoorMean(archive, day), 15.7);
	assert.equal(dailyIndoorMean(archive, '2026-10-21'), null);
	assert.equal(localDay(at('2026-10-27T23:59:00')), '2026-10-27');
});

test('Maison settings: sensors kept from the poll, outdoor choice kept, invalid entries dropped', () => {
	assert.deepEqual(sanitizeSettings({ sensors: [{ id: 'A', name: 'Balcon', type: 'WoIOSensor' }, { id: 'A' }, { name: 'x' }, { id: 'B', type: 'Meter', outdoor: true, battery: 140 }] }), {
		sensors: [
			{ id: 'A', name: 'Balcon', type: 'WoIOSensor', outdoor: true, battery: null },
			{ id: 'B', name: 'B', type: 'Meter', outdoor: true, battery: null }
		],
		plugs: []
	});
	const known = sanitizeSettings({ sensors: [{ id: 'A', name: 'Séjour', type: 'Meter', outdoor: true, battery: 50 }, { id: 'GONE', name: 'Cave', type: 'Meter' }] }).sensors;
	const merged = mergeSensors(known, [
		{ id: 'A', name: 'Salon', type: 'Meter', outdoor: false, temperature: 20, humidity: 50, battery: null, at: 1 },
		{ id: 'N', name: 'Balcon', type: 'WoIOSensor', outdoor: true, temperature: 9, humidity: 80, battery: 90, at: 1 }
	]);
	assert.deepEqual(merged, [
		{ id: 'A', name: 'Salon', type: 'Meter', outdoor: true, battery: 50 },
		{ id: 'N', name: 'Balcon', type: 'WoIOSensor', outdoor: true, battery: 90 }
	]);
	assert.deepEqual([...outdoorIds(merged)], ['A', 'N']);
});

test('SwitchBot freshness: a reading dates from the last change of its values; offline answers are cached as such', () => {
	const r = (t: number, h: number, at: number) => ({ id: 'S', temperature: t, humidity: h, battery: null, at });
	const first = nextStatus(undefined, undefined, r(20.1, 55, 0), 0);
	assert.equal(first.changedAt, 0);
	const same = nextStatus(first, r(20.1, 55, 0), r(20.1, 55, 300_000), 300_000);
	assert.deepEqual([same.polledAt, same.changedAt], [300_000, 0], 'cloud serving the same values: still dated 0');
	const moved = nextStatus(same, r(20.1, 55, 300_000), r(20.1, 54, 600_000), 600_000);
	assert.equal(moved.changedAt, 600_000);
	const offline = nextStatus(moved, r(20.1, 54, 600_000), null, 900_000);
	assert.deepEqual(offline, { reading: null, polledAt: 900_000, changedAt: 600_000 });
	const back = nextStatus(offline, r(20.1, 54, 600_000), r(20.1, 54, 1_200_000), 1_200_000);
	assert.equal(back.changedAt, 600_000);
});
