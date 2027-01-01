import { test } from 'node:test';
import assert from 'node:assert/strict';
import { barPath, changePct, dayNumbers, interpolateArrays, nearestSeries, smoothPieces, tempScale } from '../src/lib/chartGeometry';

test('barres : extrémité arrondie côté valeur, rayon borné, barre vide sans tracé', () => {
	const up = barPath(10, 20, 100, 40, 4);
	assert.match(up, /^M10,100 L10,44 Q10,40 14,40 L26,40 Q30,40 30,44 L30,100 Z$/);
	const down = barPath(10, 20, 100, 130, 4);
	assert.match(down, /L10,126 Q10,130 14,130/);
	assert.match(barPath(0, 6, 50, 48, 4), /Q0,48 2,48/, 'rayon ≤ longueur et ≤ demi-largeur');
	assert.equal(barPath(0, 10, 50, 50), '');
});

test('variation, courbe la plus proche, interpolation de tableaux', () => {
	assert.equal(changePct(200, 250), 25);
	assert.equal(changePct(-100, -50), 50);
	assert.equal(changePct(0, 10), null);
	assert.equal(changePct(-100, 50), null, 'no % across a sign change');
	assert.equal(nearestSeries([[10, 20], [50, 60]], 1, 57), 1);
	assert.equal(nearestSeries([[10, 20], [50, 60]], 1, 40), null);
	assert.deepEqual(interpolateArrays([0, 10], [10, 30])(0.5), [5, 20]);
	assert.deepEqual(interpolateArrays([0], [10, 30])(0.2), [10, 30], 'longueurs différentes : saut direct');
});

test('transitions de page : sens selon l’ordre de la barre latérale', async () => {
	const { navDirection } = await import('../src/lib/navOrder');
	assert.equal(navDirection('/', '/budget'), 'down');
	assert.equal(navDirection('/patrimoine', '/analyse'), 'up');
	assert.equal(navDirection('/inconnu', '/'), 'down');
});

test('dayNumbers: every day numbered in wide slots, the 1st with its month', () => {
	const days = ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'];
	assert.deepEqual(dayNumbers(days, 40, 4), ['30', '31', '1 nov.', '2', '3']);
	assert.deepEqual(dayNumbers(days, 24, 4), ['30', null, '1 nov.', null, '3']);
});

test('dayNumbers: every other day in narrow slots, counted from the 1st or the latest day', () => {
	const days = ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'];
	assert.deepEqual(dayNumbers(days, 16, 4), ['30', null, '1 nov.', null, '3']);
	assert.deepEqual(dayNumbers(['2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13'], 16, 2), ['10', null, '12', null]);
});

test('dayNumbers: a window slid back names its first day\'s month, unless a 1st is close', () => {
	const days = ['2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16'];
	assert.deepEqual(dayNumbers(days, 40, 3, true), ['13 oct.', '14', '15', '16']);
	assert.deepEqual(dayNumbers(days, 24, 3, true), ['13 oct.', null, '15', '16']);
	assert.deepEqual(dayNumbers(['2026-09-30', '2026-10-01', '2026-10-02'], 40, 2, true), ['30', '1 oct.', '2']);
	assert.deepEqual(dayNumbers(days, 40, 3), ['13', '14', '15', '16']);
});

test('tempScale: round 5 °C ticks around the week, gaps kept', () => {
	const r = tempScale([8, 14, null, 11], 0, 100);
	assert.deepEqual(r?.ys, [70, 10, null, 40]);
	assert.deepEqual(r?.ticks, [{ y: 100, label: '5°' }, { y: 50, label: '10°' }, { y: 0, label: '15°' }]);
	assert.deepEqual(tempScale([-3, 4], 0, 100)?.ticks.map((t) => t.label), ['-5°', '0°', '5°']);
	assert.equal(tempScale([12, null], 0, 100), null);
});

test('tempScale: a calm week still spans ten degrees, a wide one steps by ten', () => {
	assert.deepEqual(tempScale([11, 12], 0, 100)?.ticks.map((t) => t.label), ['5°', '10°', '15°']);
	assert.deepEqual(tempScale([-2, 24], 0, 100)?.ticks.map((t) => t.label), ['-10°', '0°', '10°', '20°', '30°']);
});

test('smoothPieces: one piece per gap, never past its two ends', () => {
	const pieces = smoothPieces([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 10 }, { x: 30, y: 0 }]);
	assert.equal(pieces.length, 3);
	for (const piece of pieces) {
		const ys = piece.match(/-?[\d.]+/g)!.map(Number).filter((_, k) => k % 2 === 1);
		assert.ok(Math.min(...ys) >= Math.min(ys[0]!, ys.at(-1)!) - 1e-9 && Math.max(...ys) <= Math.max(ys[0]!, ys.at(-1)!) + 1e-9, piece);
	}
	assert.deepEqual(smoothPieces([{ x: 0, y: 5 }]), []);
});
