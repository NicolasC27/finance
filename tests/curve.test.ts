import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curveSyncStart, dayProfile, isOffPeak, mergeCurve, offPeakCheck, OFF_PEAK_BREAK_EVEN, parseCurve, TRV_OFF_PEAK, curveHistoryWindow, sanitizeCurve } from '../src/lib/linky';
import { loadCurve } from '../server/linky';

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64url({ alg: 'HS256' })}.${b64url({ sub: ['00000000000001'] })}.c2lnbmF0dXJl`;
const flat = (w: number) => Array.from({ length: 48 }, () => w);

test('half-hour points land in their slot; the one ending at midnight closes the day before', () => {
	const body = { grandeur: [{ unite: 'W', points: [{ d: '2026-10-25 00:30:00', v: '120' }, { d: '2026-10-25 19:30:00', v: '2400' }, { d: '2026-10-26 00:00:00', v: '150' }, { d: 'x', v: '1' }] }] };
	const days = parseCurve(body);
	assert.deepEqual(Object.keys(days), ['2026-10-25']);
	assert.equal(days['2026-10-25']![0], 120);
	assert.equal(days['2026-10-25']![38], 2400);
	assert.equal(days['2026-10-25']![47], 150);
	assert.equal(days['2026-10-25']![1], -1);
	assert.deepEqual(Object.keys(mergeCurve({ '2026-10-24': flat(1) }, days)), ['2026-10-24', '2026-10-25']);
});

test('day profile: average of complete days, standby as the median of daily lows, the peak half hour', () => {
	const a = flat(200);
	a[38] = 3000;
	const b = flat(100);
	b[38] = 1000;
	const p = dayProfile({ '2026-10-01': a, '2026-10-02': b, '2026-10-03': [...flat(50).slice(1), -1] }, '2026-10-01', '2026-10-31')!;
	assert.equal(p.days, 2);
	assert.equal(p.slots[0], 150);
	assert.deepEqual(p.peak, { slot: 38, watts: 2000 });
	assert.equal(p.standby, 200);
	assert.equal(dayProfile({}, '2026-10-01', '2026-10-31'), null);
});

test('off-peak share and the regulated HP/HC cost against Base', () => {
	assert.equal(isOffPeak(44, [44, 12]), true);
	assert.equal(isOffPeak(11, [44, 12]), true);
	assert.equal(isOffPeak(12, [44, 12]), false);
	assert.equal(isOffPeak(5, [2, 10]), true);
	const day = flat(1000);
	const c = offPeakCheck({ '2026-10-01': day }, '2026-10-01', '2026-10-01', [44, 12])!;
	assert.equal(c.kwh, 24);
	assert.equal(c.offPeakKwh, 8);
	assert.equal(Math.round(c.share * 1000), 333);
	assert.equal(Math.round(c.base * 100), Math.round(24 * 0.2001 * 100));
	assert.equal(Math.round(c.peakOffPeak * 100), Math.round((16 * TRV_OFF_PEAK.peak + 8 * TRV_OFF_PEAK.offPeak) * 100));
});

test('the server reads the curve 7 days at a time, newest first; a 404 is an empty window', async () => {
	const calls: string[] = [];
	const real = globalThis.fetch;
	globalThis.fetch = (async (url: string | URL) => {
		const u = new URL(String(url));
		const start = u.searchParams.get('dateDebut')!;
		calls.push(start);
		if (start < '2026-10-10') return new Response('{"message":"no data"}', { status: 404 });
		return new Response(JSON.stringify({ grandeur: [{ unite: 'W', points: [{ d: `${start} 01:00:00`, v: '300' }] }] }), { status: 200 });
	}) as typeof fetch;
	try {
		const r = await loadCurve(token, '2026-10-01', '2026-10-22');
		assert.deepEqual(calls, ['2026-10-15', '2026-10-08', '2026-10-01']);
		assert.deepEqual(Object.keys(r.days), ['2026-10-15']);
		assert.equal(r.days['2026-10-15']![1], 300);
	} finally {
		globalThis.fetch = real;
	}
});

test('the Enedis v5 shape, half-hour merge, sync start and the off-peak break-even', () => {
	const v5 = parseCurve({ reading_type: { unit: 'W' }, interval_reading: [{ date: '2026-10-25 00:30:00', value: '416' }] });
	assert.equal(v5['2026-10-25']![0], 416);
	const holes = flat(100);
	holes[47] = -1;
	assert.equal(mergeCurve({ '2026-10-25': flat(100) }, { '2026-10-25': holes })['2026-10-25']![47], 100);
	assert.equal(curveSyncStart({}, '2026-10-27', 60), '2026-08-28');
	assert.equal(curveSyncStart({ '2026-10-24': flat(1), '2026-10-25': holes, '2026-10-26': flat(1) }, '2026-10-27', 60), '2026-10-25');
	assert.equal(curveSyncStart({ '2026-10-26': flat(1) }, '2026-10-27', 60), '2026-10-27');
	assert.equal(curveSyncStart({ '2024-01-01': flat(1) }, '2026-10-27', 60), '2024-10-27');
	assert.equal(Math.round(OFF_PEAK_BREAK_EVEN * 100), Math.round(((TRV_OFF_PEAK.peak - TRV_OFF_PEAK.base) / (TRV_OFF_PEAK.peak - TRV_OFF_PEAK.offPeak)) * 100));
});

test('the curve history walks back by chunks from the oldest day to the kept window, then stops', () => {
	const flat = Array.from({ length: 48 }, () => 300);
	const days = { '2030-08-28': flat, '2030-08-29': flat };
	assert.deepEqual(curveHistoryWindow({ days }, '2030-10-27'), ['2030-07-31', '2030-08-28']);
	assert.deepEqual(curveHistoryWindow({ days, historyFrom: '2030-07-31' }, '2030-10-27'), ['2030-07-03', '2030-07-31']);
	assert.deepEqual(curveHistoryWindow({ days, historyFrom: '2028-11-04' }, '2030-10-27'), ['2028-10-27', '2028-11-04']);
	assert.equal(curveHistoryWindow({ days, historyFrom: '2028-10-27' }, '2030-10-27'), null);
	assert.equal(curveHistoryWindow({ days, historyDone: true }, '2030-10-27'), null);
	assert.equal(curveHistoryWindow({ days: {} }, '2030-10-27'), null);
	assert.deepEqual(sanitizeCurve({ days, historyFrom: '2030-07-31', historyDone: true }).historyFrom, '2030-07-31');
	assert.equal(sanitizeCurve({ days, historyFrom: 'x', historyDone: 'yes' }).historyDone, undefined);
	assert.equal(sanitizeCurve({ days, historyMisses: 2 }).historyMisses, 2);
	assert.equal(sanitizeCurve({ days, historyMisses: -1 }).historyMisses, undefined);
});
