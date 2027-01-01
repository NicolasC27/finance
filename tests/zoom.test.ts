import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampZoom, rescaleScroll, scaleBox, stepZoom } from '../src/lib/zoomModel';

test('zoom: steps of 10 % between 80 and 150 %, junk falls back to 100 %', () => {
	assert.equal(clampZoom(123), 120);
	assert.equal(clampZoom(40), 80);
	assert.equal(clampZoom(400), 150);
	assert.equal(clampZoom(Number.NaN), 100);
	assert.equal(stepZoom(100, 1), 110);
	assert.equal(stepZoom(150, 1), 150);
	assert.equal(stepZoom(80, -1), 80);
});

test('zoom: a screen box becomes zoomed CSS pixels', () => {
	assert.deepEqual(scaleBox({ left: 150, top: 30, right: 300, bottom: 60, width: 150, height: 30 }, 1.5), { left: 100, top: 20, right: 200, bottom: 40, width: 100, height: 20 });
});

test('zoom: changing the zoom keeps the same content in place', () => {
	assert.equal(rescaleScroll(1000, 100, 130), 1300);
	assert.equal(rescaleScroll(1300, 130, 80), 800);
	assert.equal(rescaleScroll(1000, 100, 150, 400), 1700);
	assert.equal(rescaleScroll(100, 100, 80, 400), 0);
	assert.equal(rescaleScroll(500, 0, 100), 500);
});
