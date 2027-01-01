import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isHueId, isHueSensor, pairingAnswer, parseHome } from '../src/lib/hue.ts';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

test('hue home: rooms with their lights, home switch, sensor temperatures', () => {
	const home = parseHome({
		room: [
			{ id: id(1), metadata: { name: 'Salon' }, children: [{ rid: id(10), rtype: 'device' }, { rid: id(11), rtype: 'device' }], services: [{ rid: id(20), rtype: 'grouped_light' }] },
			{ id: id(2), metadata: { name: 'Bureau' }, children: [{ rid: id(12), rtype: 'device' }], services: [{ rid: id(21), rtype: 'grouped_light' }] },
			{ id: id(3), metadata: { name: 'Cave' }, children: [], services: [{ rid: id(22), rtype: 'grouped_light' }] }
		],
		grouped_light: [
			{ id: id(20), owner: { rid: id(1), rtype: 'room' }, on: { on: true }, dimming: { brightness: 62.4 } },
			{ id: id(21), owner: { rid: id(2), rtype: 'room' }, on: { on: false } },
			{ id: id(29), owner: { rid: id(99), rtype: 'bridge_home' }, on: { on: true } }
		],
		light: [
			{ id: id(30), owner: { rid: id(10) }, on: { on: true } },
			{ id: id(31), owner: { rid: id(11) }, on: { on: false } },
			{ id: id(32), owner: { rid: id(12) }, on: { on: false } }
		],
		device: [{ id: id(40), metadata: { name: 'Entrée' }, product_data: { product_name: 'Hue motion sensor' } }, { id: id(41), metadata: { name: 'Jardin' }, product_data: { product_name: 'Hue outdoor motion sensor' } }],
		temperature: [
			{ id: id(50), owner: { rid: id(40) }, enabled: true, temperature: { temperature_report: { temperature: 19.84, changed: '2026-10-28T08:00:00.000Z' } } },
			{ id: id(51), owner: { rid: id(41) }, enabled: true, temperature: { temperature_report: { temperature: 7.2, changed: '2026-10-28T07:55:00.000Z' } } },
			{ id: id(52), owner: { rid: id(40) }, enabled: false, temperature: { temperature_report: { temperature: 20, changed: '2026-10-28T08:00:00.000Z' } } }
		],
		device_power: [{ owner: { rid: id(40) }, power_state: { battery_level: 87 } }]
	});
	assert.deepEqual(home.rooms.map((r) => [r.name, r.on, r.lightsOn, r.lights, r.brightness, r.groupId !== null]), [
		['Bureau', false, 0, 1, null, true],
		['Cave', false, 0, 0, null, false],
		['Salon', true, 1, 2, 62, true]
	]);
	assert.equal(home.homeGroupId, id(29));
	assert.deepEqual(home.sensors.map((s) => [s.id, s.name, s.temperature, s.humidity, s.battery, s.outdoor]), [
		[`hue:${id(50)}`, 'Entrée', 19.8, null, 87, false],
		[`hue:${id(51)}`, 'Jardin', 7.2, null, null, true]
	]);
	assert.equal(home.sensors[0]!.at, Date.parse('2026-10-28T08:00:00.000Z'));
	assert.ok(isHueSensor(home.sensors[0]!.id));
	assert.deepEqual(parseHome({}), { rooms: [], homeGroupId: null, sensors: [] });
});

test('hue pairing: key, link button, other refusal; ids checked', () => {
	assert.deepEqual(pairingAnswer([{ success: { username: 'abc', clientkey: 'x' } }]), { key: 'abc' });
	assert.equal((pairingAnswer([{ error: { type: 101, description: 'link button not pressed' } }]) as { error: string }).error, 'link');
	assert.equal((pairingAnswer([{ error: { type: 7, description: 'invalid value' } }]) as { message: string }).message, 'Pont Hue : invalid value.');
	assert.equal((pairingAnswer('nope') as { error: string }).error, 'refused');
	assert.equal(isHueId(id(1)), true);
	assert.equal(isHueId('../config'), false);
});
