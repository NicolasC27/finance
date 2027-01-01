import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anomalyKey, detectAnomalies, detectAnomaly, deviationText, mad, median } from '../src/lib/anomaly';

/** Unusual amount of a recurring debit (#239). */

const series = (amounts: number[], from = '2026-01-05') =>
	amounts.map((amount, k) => ({ date: `2026-${String(Number(from.slice(5, 7)) + k).padStart(2, '0')}-05`, amount }));

test('median and MAD', () => {
	assert.equal(median([78, 80, 77, 79]), 78.5);
	assert.equal(median([3, 1, 2]), 2);
	assert.equal(mad([78, 80, 77, 79]), 1);
	assert.equal(median([]), 0);
});

test('a stable bill that jumps is unusual, with the usual amount and the gap', () => {
	const a = detectAnomaly({ series: 'debit:EDF', label: 'EDF', occurrences: series([78, 78, 79, 78, 112]) });
	assert.ok(a);
	assert.equal(a.amount, 112);
	assert.equal(a.usual, 78);
	assert.equal(a.deviation, 0.44);
	assert.equal(a.date, '2026-05-05');
	assert.equal(a.count, 4);
	assert.equal(deviationText(a.deviation), '+44 %');
	assert.equal(deviationText(-0.18), '−18 %');
	assert.equal(anomalyKey(a), 'debit:EDF@112');
});

test('a seasonal energy bill stays inside its own range', () => {
	assert.equal(detectAnomaly({ series: 'debit:GAZ', label: 'Gaz', occurrences: series([120, 95, 60, 45, 40, 55, 90, 130, 125]) }), null);
	assert.ok(detectAnomaly({ series: 'debit:GAZ', label: 'Gaz', occurrences: series([120, 95, 60, 45, 40, 55, 90, 130, 420]) }));
});

test('too few occurrences, a small change or a new price seen twice say nothing', () => {
	assert.equal(detectAnomaly({ series: 'a', label: 'a', occurrences: series([78, 78, 112]) }), null);
	assert.equal(detectAnomaly({ series: 'b', label: 'b', occurrences: series([78, 78, 78, 78, 84]) }), null);
	assert.equal(detectAnomaly({ series: 'c', label: 'c', occurrences: series([78, 78, 78, 95, 95]) }), null);
	assert.equal(detectAnomaly({ series: 'd', label: 'd', occurrences: [] }), null);
});

test('a drop is unusual too, and the list puts the largest gaps first', () => {
	const list = detectAnomalies([
		{ series: 'debit:BOX', label: 'Box', occurrences: series([30, 30, 30, 30, 25]) },
		{ series: 'debit:EDF', label: 'EDF', occurrences: series([78, 78, 79, 78, 112]) },
		{ series: 'debit:OK', label: 'Ok', occurrences: series([10, 10, 10, 10, 10]) }
	]);
	assert.deepEqual(
		list.map((a) => [a.label, a.deviation]),
		[
			['EDF', 0.44],
			['Box', -0.17]
		]
	);
});
