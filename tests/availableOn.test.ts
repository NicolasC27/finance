import { test } from 'node:test';
import assert from 'node:assert/strict';
import { neighbourStop, placeLabels, unlockScale, unlockStops, type LabelSpot, type LabelledPoint } from '../src/lib/availableOn.ts';

const TODAY = '2026-11-11';

test('one notch per month up to the last dated unlock, amounts cumulated', () => {
	const scale = unlockScale(
		[
			{ amount: 100, availableAt: '2027-01-15' },
			{ amount: 50, availableAt: '2027-03-01' },
			{ amount: 25, availableAt: '2027-03-20' }
		],
		TODAY
	);
	assert.deepEqual(scale.notches.slice(0, 5), ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
	assert.deepEqual(scale.reach.slice(0, 5), [0, 0, 100, 100, 175]);
	assert.equal(scale.notches.at(-1), '2028-01');
	assert.equal(scale.reach.at(-1), 175);
	assert.deepEqual(scale.marks, [
		{ index: 2, notch: '2027-01', amount: 100 },
		{ index: 4, notch: '2027-03', amount: 75 }
	]);
});

test('a day already reached counts from today, a later day of this month from the next notch', () => {
	const scale = unlockScale(
		[
			{ amount: 40, availableAt: '2025-06-01' },
			{ amount: 10, availableAt: TODAY },
			{ amount: 7, availableAt: '2026-11-25' }
		],
		TODAY
	);
	assert.deepEqual(scale.notches, ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']);
	assert.deepEqual(scale.reach, [50, 57, 57, 57, 57]);
	assert.deepEqual(scale.marks, [{ index: 1, notch: '2026-12', amount: 7 }]);
});

test('retirement money gets a last notch of its own', () => {
	const scale = unlockScale(
		[
			{ amount: 3200, availableAt: '2027-01-01' },
			{ amount: 5400, availableAt: 'retraite' }
		],
		TODAY
	);
	assert.equal(scale.notches.at(-1), 'retraite');
	assert.equal(scale.notches.at(-2), '2028-01');
	assert.deepEqual(scale.reach.slice(0, 3), [0, 0, 3200]);
	assert.equal(scale.reach.at(-2), 3200);
	assert.equal(scale.reach.at(-1), 8600);
	assert.deepEqual(scale.marks.at(-1), { index: scale.notches.length - 1, notch: 'retraite', amount: 5400 });
});

test('an unreadable date is never reachable and is reported apart', () => {
	const scale = unlockScale(
		[
			{ amount: 300, availableAt: 'inconnue' },
			{ amount: 20, availableAt: '2027-01-01' }
		],
		TODAY
	);
	assert.equal(scale.unknown, 300);
	assert.equal(scale.reach.at(-1), 20);
});

test('without any part the scale has the single notch of today', () => {
	const scale = unlockScale([], TODAY);
	assert.deepEqual(scale.notches, ['2026-11']);
	assert.deepEqual(scale.reach, [0]);
	assert.deepEqual(scale.marks, []);
});

test('empty and negative amounts are ignored', () => {
	const scale = unlockScale(
		[
			{ amount: 0, availableAt: '2030-01-01' },
			{ amount: -5, availableAt: '2031-01-01' }
		],
		TODAY
	);
	assert.deepEqual(scale.notches, ['2026-11']);
});

test('the stepper stops on today and on each unlock, and nowhere past the ends', () => {
	const scale = unlockScale(
		[
			{ amount: 100, availableAt: '2027-01-15' },
			{ amount: 50, availableAt: '2027-03-01' },
			{ amount: 9, availableAt: 'retraite' }
		],
		TODAY
	);
	const stops = unlockStops(scale.marks);
	assert.deepEqual(stops, [0, 2, 4, scale.notches.length - 1]);
	assert.equal(neighbourStop(stops, 0, 1), 2);
	assert.equal(neighbourStop(stops, 3, 1), 4);
	assert.equal(neighbourStop(stops, 3, -1), 2);
	assert.equal(neighbourStop(stops, 0, -1), null);
	assert.equal(neighbourStop(stops, scale.notches.length - 1, 1), null);
});

const boxOf = (spot: LabelSpot, width: number) => ({ left: spot.left, right: spot.left + width, top: spot.top, bottom: spot.top + 10 });
const overlap = (a: ReturnType<typeof boxOf>, b: ReturnType<typeof boxOf>) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('labels of distant steps all show, to the left of their point', () => {
	const points: LabelledPoint[] = [
		{ x: 300, y: 22, floor: 30, width: 48, weight: 3200 },
		{ x: 560, y: 8, floor: 22, width: 48, weight: 5400 }
	];
	const spots = placeLabels(points, 600);
	assert.deepEqual(spots.map((s) => s.shown), [true, true]);
	assert.ok(spots.every((s, k) => s.left + points[k]!.width < points[k]!.x));
});

test('labels of crowded steps never overlap each other nor a point, and stay inside the plot', () => {
	const points: LabelledPoint[] = [
		{ x: 20, y: 27, floor: 30, width: 48, weight: 900 },
		{ x: 46, y: 24, floor: 27, width: 48, weight: 1200 },
		{ x: 70, y: 20, floor: 24, width: 54, weight: 15000 },
		{ x: 96, y: 14, floor: 20, width: 48, weight: 2100 },
		{ x: 250, y: 8, floor: 14, width: 54, weight: 30000 }
	];
	const spots = placeLabels(points, 262);
	const shown = spots.flatMap((s, k) => (s.shown ? [{ k, box: boxOf(s, points[k]!.width) }] : []));
	assert.ok(shown.length >= 2);
	assert.ok(shown.length < points.length);
	assert.ok(spots[4]!.shown);
	for (const a of shown) {
		for (const b of shown) if (a !== b) assert.ok(!overlap(a.box, b.box));
		for (const [j, p] of points.entries()) if (j !== a.k) assert.ok(!overlap(a.box, { left: p.x - 5, right: p.x + 5, top: p.y - 5, bottom: p.y + 5 }));
	}
	for (const [k, s] of spots.entries()) assert.ok(s.left >= 0 && s.left + points[k]!.width <= 262);
	for (const [k, s] of spots.entries()) {
		if (s.shown) assert.deepEqual(s.hides, []);
		else for (const a of shown) assert.equal(s.hides.includes(a.k), overlap({ ...boxOf(s, points[k]!.width), left: s.left - 3, right: s.left + points[k]!.width + 3, top: s.top - 3, bottom: s.top + 13 }, a.box));
	}
});

test('a label with no room on the left goes to the right, above its tread', () => {
	const [spot] = placeLabels([{ x: 12, y: 20, floor: 30, width: 48, weight: 1 }], 400);
	assert.deepEqual(spot, { left: 20, top: 5, shown: true, hides: [] });
});
