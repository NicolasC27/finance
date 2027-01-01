import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MerossError, cleanTarget, isUnsupported, localMessage, signInParams, signedBody, signedMessage } from '../server/meross.ts';
import { connectPacket, decodePackets, encodeLength, publishPacket, readPublish, subscribePacket } from '../server/mqtt.ts';
import { addPlugReadings, deviceBrokers, isLanAddress, localFailure, parseConsumption, parseDevList, parseElectricity, parseSystemAll, plugLoads, sanitizePlugLog, type PlugReading } from '../src/lib/meross.ts';
import { mergePlugs, sanitizeSettings } from '../src/lib/maison.ts';

test('cloud call: base64 JSON params signed md5(secret + timestamp + nonce + params) (vector computed with Python)', () => {
	const b = signedBody({ email: 'alex@example.com' }, 1700000000000, 'ABCDEF0123456789');
	assert.equal(b.params, 'eyJlbWFpbCI6ImFsZXhAZXhhbXBsZS5jb20ifQ==');
	assert.equal(b.sign, '4f65bfb2f750bbd2936555f3bf6f819b');
	assert.equal(b.timestamp, 1700000000000);
	const p = signInParams('alex@example.com', '5ebe2294ecd0e0f08eab7690d2a6ee69');
	assert.equal(p.password, '5ebe2294ecd0e0f08eab7690d2a6ee69');
	assert.equal(p.encryption, 1);
	assert.equal('mfaCode' in p, false);
	assert.equal(signInParams('a@b.c', 'x', '123456').mfaCode, '123456');
});

test('local message: header signed md5(messageId + key + timestamp in seconds)', () => {
	const m = localMessage({ method: 'SET', namespace: 'Appliance.Control.ToggleX', payload: { togglex: { channel: 0, onoff: 1 } }, key: 'userkey', ip: '192.168.1.42', uuid: 'abc', messageId: '0123456789abcdef0123456789abcdef', timestamp: 1700000000 });
	assert.equal(m.header.sign, 'aefd3bcd3349d873eedb9428a607e906');
	assert.equal(m.header.from, 'http://192.168.1.42/config');
	assert.equal(m.header.payloadVersion, 1);
	assert.equal(m.header.method, 'SET');
	assert.deepEqual(m.payload, { togglex: { channel: 0, onoff: 1 } });
});

test('answers: device list, System.All, Electricity units, ConsumptionX, errors', () => {
	assert.deepEqual(
		parseDevList({ apiStatus: 0, data: [{ uuid: '2101aa00bb11cc22dd33ee44ff550001', devName: 'Déshumidificateur', deviceType: 'mss310', onlineStatus: 1 }, { uuid: '2101aa00bb11cc22dd33ee44ff550009', devName: 'Volet', deviceType: 'mrs100', onlineStatus: 1 }, { uuid: 'nope', deviceType: 'mss210' }] }),
		[{ uuid: '2101aa00bb11cc22dd33ee44ff550001', name: 'Déshumidificateur', type: 'mss310', online: true }]
	);
	const all = { header: { method: 'GETACK' }, payload: { all: { system: { hardware: { type: 'mss310', uuid: 'U1' }, firmware: { innerIp: '192.168.1.42' } }, digest: { togglex: [{ channel: 0, onoff: 1 }] } } } };
	assert.deepEqual(parseSystemAll(all), { uuid: 'U1', type: 'mss310', on: true, ip: '192.168.1.42' });
	assert.equal(parseSystemAll(all, 1)?.on, null);
	assert.equal(parseSystemAll({ payload: {} }), null);
	assert.deepEqual(parseElectricity({ payload: { electricity: { channel: 0, current: 912, voltage: 2314, power: 211_480 } } }), { watts: 211.5, volts: 231.4, amps: 0.91 });
	assert.equal(parseElectricity({ payload: {} }), null);
	assert.deepEqual(parseConsumption({ payload: { consumptionx: [{ date: '2026-10-27', time: 1, value: 1840 }, { date: '2026-10-26', value: 2210 }, { date: 'x', value: 1 }] } }), [
		{ date: '2026-10-26', wh: 2210 },
		{ date: '2026-10-27', wh: 1840 }
	]);
	assert.equal(localFailure({ header: { method: 'ERROR' }, payload: { error: { code: 5000, detail: 'sign error' } } }), 'la prise refuse (sign error)');
	assert.equal(localFailure({ header: { method: 'SETACK' }, payload: {} }), null);
	assert.equal(localFailure('<html>'), 'réponse de la prise illisible');
});

test('only home-network addresses are called', () => {
	for (const ip of ['192.168.1.42', '10.0.0.7', '172.16.4.2', '172.31.255.254']) assert.equal(isLanAddress(ip), true, ip);
	for (const ip of ['8.8.8.8', '127.0.0.1', '172.32.0.1', '192.168.1.0', '192.168.1.255', '192.168.1.300', 'localhost', '192.168.1.42:80']) assert.equal(isLanAddress(ip), false, ip);
	assert.deepEqual(cleanTarget({ uuid: '2101aa00bb11cc22dd33ee44ff550001', ip: '192.168.1.42', channel: 9 }), { uuid: '2101aa00bb11cc22dd33ee44ff550001', ip: '192.168.1.42', channel: 0 });
	assert.equal(cleanTarget({ uuid: '2101aa00bb11cc22dd33ee44ff550001', ip: '1.1.1.1' }), null);
	assert.deepEqual(cleanTarget({ uuid: '2101aa00bb11cc22dd33ee44ff550001', ip: '' }), { uuid: '2101aa00bb11cc22dd33ee44ff550001', ip: null, channel: 0 });
	assert.deepEqual(cleanTarget({ uuid: '2101aa00bb11cc22dd33ee44ff550001' }), { uuid: '2101aa00bb11cc22dd33ee44ff550001', ip: null, channel: 0 });
});

test('cloud message: answer topic in header.from, same signature as on the LAN', () => {
	const m = signedMessage({ from: '/app/42-abc/subscribe', method: 'GET', namespace: 'Appliance.System.All', payload: {}, key: 'userkey', uuid: 'abc', messageId: '0123456789abcdef0123456789abcdef', timestamp: 1700000000 });
	const l = localMessage({ method: 'GET', namespace: 'Appliance.System.All', payload: {}, key: 'userkey', ip: '192.168.1.42', uuid: 'abc', messageId: '0123456789abcdef0123456789abcdef', timestamp: 1700000000 });
	assert.equal(m.header.from, '/app/42-abc/subscribe');
	assert.equal(m.header.sign, l.header.sign);
});

test('device brokers: the plug\'s MQTT host, Meross hosts only', () => {
	const b = deviceBrokers({ data: [{ uuid: 'aa01', domain: 'mqtt-eu-3.meross.com' }, { uuid: 'aa02', domain: '', reservedDomain: 'MQTT-US.meross.com' }, { uuid: 'aa03', domain: 'evil.example.com' }, { domain: 'mqtt.meross.com' }] });
	assert.deepEqual(b, { aa01: 'mqtt-eu-3.meross.com', aa02: 'mqtt-us.meross.com' });
	assert.deepEqual(deviceBrokers(null), {});
});

test('mqtt: remaining length, packets split across chunks, publish read back', () => {
	assert.deepEqual([...encodeLength(0)], [0]);
	assert.deepEqual([...encodeLength(127)], [127]);
	assert.deepEqual([...encodeLength(128)], [0x80, 1]);
	assert.deepEqual([...encodeLength(16383)], [0xff, 0x7f]);
	assert.deepEqual([...encodeLength(321)], [0xc1, 0x02]);
	const c = connectPacket({ clientId: 'app:x', username: 'u', password: 'p', keepAlive: 30 });
	assert.equal(c[0], 0x10);
	assert.equal(c.subarray(2, 8).toString('latin1'), '\u0000\u0004MQTT');
	assert.deepEqual([...c.subarray(8, 12)], [4, 0xc2, 0, 30]);
	assert.deepEqual([...subscribePacket(7, 't')], [0x82, 6, 0, 7, 0, 1, 0x74, 1]);
	const big = 'x'.repeat(300);
	const both = Buffer.concat([publishPacket('/a', big), Buffer.from([0x90, 3, 0, 7, 1])]);
	const first = decodePackets(both.subarray(0, 100));
	assert.equal(first.packets.length, 0);
	const all = decodePackets(Buffer.concat([first.rest, both.subarray(100)]));
	assert.deepEqual(all.packets.map((p) => p.type), [3, 9]);
	assert.equal(all.rest.length, 0);
	const m = readPublish(all.packets[0]!);
	assert.equal(m.topic, '/a');
	assert.equal(m.payload.toString(), big);
	assert.equal(m.id, null);
	const qos1 = readPublish({ type: 3, flags: 2, body: Buffer.from([0, 1, 0x62, 0, 9, 0x7b, 0x7d]) });
	assert.deepEqual([qos1.topic, qos1.id, qos1.payload.toString()], ['b', 9, '{}']);
});

test('plug log: samples 26 h, half-hour means once over, the plug’s daily Wh, loads like measuredLoads', () => {
	const t = (hm: string) => new Date(`2026-10-27T${hm}:00`).getTime();
	const r = (hm: string, watts: number | null, days: PlugReading['days'] = []): PlugReading => ({ uuid: 'P', at: t(hm), on: true, watts, volts: null, amps: null, days });
	const log = addPlugReadings({}, [r('10:00', 200), r('10:05', 210), r('10:25', 220), r('10:30', 0), r('10:40', null, [{ date: '2026-10-27', wh: 640 }])], t('10:41'));
	assert.deepEqual(log.P!.r.length, 4);
	const row = log.P!.hh['2026-10-27']!;
	assert.equal(row[20], 210);
	assert.equal(row[21], -1);
	assert.equal(log.P!.d['2026-10-27'], 640);
	const loads = plugLoads(log, '2026-10-27')!;
	assert.equal(loads[20], 210);
	assert.equal(loads[21], 0);
	assert.equal(plugLoads(log, '2026-10-26'), null);
	assert.equal(plugLoads(log, '2026-10-27', ['OTHER']), null);
	assert.deepEqual(sanitizePlugLog({ P: { r: [[1, 2], ['x', 3], [2, -1]], hh: { '2026-10-27': [1] }, d: { '2026-10-27': 5, bad: 1 } } }), { P: { r: [[1, 2]], hh: {}, d: { '2026-10-27': 5 } } });
});

test('only a refusal from the plug marks a function unsupported; a timeout is asked again', () => {
	assert.equal(isUnsupported(new MerossError('refused', 'La prise refuse (namespace not support).')), true);
	assert.equal(isUnsupported(new MerossError('plug', 'Prise injoignable à 192.168.1.42.')), false);
	assert.equal(isUnsupported(new Error('timeout')), false);
});

test('settings: plugs with a home-network IP kept across cloud lists', () => {
	const s = sanitizeSettings({ plugs: [{ uuid: '2101aa00bb11cc22dd33ee44ff550001', name: 'Déshumidificateur', type: 'mss310', ip: '192.168.1.42' }, { uuid: '2101aa00bb11cc22dd33ee44ff550002', ip: '8.8.8.8' }] });
	assert.equal(s.plugs[0]!.ip, '192.168.1.42');
	assert.equal(s.plugs[1]!.ip, null);
	const known = [{ ...s.plugs[0]!, channel: 1 }, s.plugs[1]!];
	assert.deepEqual(mergePlugs(known, [{ uuid: '2101aa00bb11cc22dd33ee44ff550001', name: 'Déshu', type: 'mss310', online: true }, { uuid: '2101aa00bb11cc22dd33ee44ff550003', name: 'Neuve', type: 'mss210', online: true }]), [
		{ uuid: '2101aa00bb11cc22dd33ee44ff550001', name: 'Déshu', type: 'mss310', online: true, ip: '192.168.1.42', channel: 1 },
		{ ...s.plugs[1]!, online: false },
		{ uuid: '2101aa00bb11cc22dd33ee44ff550003', name: 'Neuve', type: 'mss210', online: true, ip: null, channel: 0 }
	]);
	assert.deepEqual(
		mergePlugs(known, []).map((p) => [p.uuid, p.ip, p.channel, p.online]),
		[
			['2101aa00bb11cc22dd33ee44ff550001', '192.168.1.42', 1, false],
			['2101aa00bb11cc22dd33ee44ff550002', null, 0, false]
		],
		'an empty answer drops nothing'
	);
});
