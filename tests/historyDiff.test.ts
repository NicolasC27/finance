import { test } from 'node:test';
import assert from 'node:assert/strict';
import { historyDetail, isEmptyDetail, nextPointId, traceOperations } from '../src/lib/historyDiff';
import { txKey } from '../src/lib/categories';
import type { Transaction } from '../src/lib/types';

/** History detail: operations, categories, other data and quiet keys between two snapshots. */

const op = (day: number, amount: string, label: string, extra: Partial<Transaction> = {}): Transaction => ({
	booking_date: `2026-09-${String(day).padStart(2, '0')}`,
	value_date: '',
	transaction_amount: { amount, currency: 'EUR' },
	credit_debit_indicator: 'DBIT',
	remittance_information: [label],
	...extra
});

const a = op(3, '12.37', 'CB BOULANGERIE');
const b = op(5, '43.10', 'CB EPICERIE');
const c = op(9, '8.93', 'CB KIOSQUE');

test('operations: added, deleted and modified, with the fields that changed', () => {
	const older = { 'budget:imported-txs': JSON.stringify([a, b]) };
	const newer = { 'budget:imported-txs': JSON.stringify([{ ...a, note: 'pain', tags: ['maison'] }, c]), 'budget:deleted-txkeys': JSON.stringify([txKey(b)]) };
	const d = historyDetail(older, newer);
	assert.deepEqual(d.added.map((o) => [o.label, o.amount]), [['CB KIOSQUE', -8.93]]);
	assert.deepEqual(d.removed.map((o) => o.key), [txKey(b)]);
	assert.deepEqual(d.changed[0]!.fields, [
		{ field: 'note', before: '—', after: 'pain' },
		{ field: 'tags', before: '—', after: 'maison' }
	]);
	assert.ok(!isEmptyDetail(d));
});

test('categories: before and after, automatic as null, the operation found by its key', () => {
	const ops = JSON.stringify([a, b]);
	const d = historyDetail(
		{ 'budget:imported-txs': ops, 'budget:overrides': JSON.stringify({ [txKey(a)]: 'alimentation' }) },
		{ 'budget:imported-txs': ops, 'budget:overrides': JSON.stringify({ [txKey(a)]: 'loisirs', [txKey(b)]: 'autre' }) }
	);
	assert.deepEqual(
		d.categories.map((x) => [x.op?.label, x.before, x.after]),
		[
			['CB EPICERIE', null, 'autre'],
			['CB BOULANGERIE', 'alimentation', 'loisirs']
		]
	);
});

test('other data: entries counted, preferences and caches folded, nothing else when equal', () => {
	const d = historyDetail(
		{ 'budget:budgets': '{"alimentation":117.5,"loisirs":41.5}', 'budget:goals': '[{"id":"g1","n":1}]', 'budget:theme': 'nuit', 'budget:notes': '"x"' },
		{ 'budget:budgets': '{"alimentation":133.5,"transport":28.93}', 'budget:goals': '[{"id":"g1","n":2},{"id":"g2"}]', 'budget:theme': 'aube', 'budget:notes': '"x"', 'budget:scroll-positions': '{"/":40}' }
	);
	assert.deepEqual(
		d.data.map((x) => [x.name, x.added, x.removed, x.changed]),
		[
			['budgets', 1, 1, 1],
			['objectifs', 1, 0, 1]
		]
	);
	assert.deepEqual(d.quiet, ['positions de défilement', 'thème']);
	assert.ok(isEmptyDetail(historyDetail({ 'budget:theme': 'nuit' }, { 'budget:theme': 'aube' })));
});

test('step: the next point in time, none for the newest', () => {
	const pts = [
		{ id: 3, cree_le: '2026-10-02T09:00:00Z' },
		{ id: 1, cree_le: '2026-10-01T09:00:00Z' },
		{ id: 2, cree_le: '2026-10-01T18:00:00Z' }
	];
	assert.equal(nextPointId(pts, 1), 2);
	assert.equal(nextPointId(pts, 2), 3);
	assert.equal(nextPointId(pts, 3), null);
});

test('an operation gone without a deletion (replaced by the app) is counted, never offered back', () => {
	const d = historyDetail({ 'budget:imported-txs': JSON.stringify([a, b]) }, { 'budget:imported-txs': JSON.stringify([a]) });
	assert.deepEqual(d.removed, []);
	assert.equal(d.replaced, 1);
	assert.ok(!isEmptyDetail(d));
});

test('trace: an operation followed from point to point', () => {
	const snap = (id: number | null, at: string, data: Record<string, string>) => ({ id, at, data });
	const { traces, unchanged } = traceOperations(
		[
			snap(1, '2026-09-01T10:00:00Z', { 'budget:imported-txs': JSON.stringify([a]) }),
			snap(2, '2026-09-02T10:00:00Z', { 'budget:imported-txs': JSON.stringify([a, c]) }),
			snap(3, '2026-09-03T10:00:00Z', { 'budget:imported-txs': JSON.stringify([{ ...a, note: 'pain' }, c]), 'budget:overrides': JSON.stringify({ [txKey(a)]: 'loisirs' }) }),
			snap(null, '2026-09-04T10:00:00Z', { 'budget:imported-txs': JSON.stringify([c]), 'budget:deleted-txkeys': JSON.stringify([txKey(a)]) })
		],
		'boulangérie'
	);
	assert.equal(traces.length, 1);
	assert.equal(unchanged, 0);
	assert.deepEqual(
		traces[0]!.events.map((e) => [e.pointId, e.fromId, e.kind, e.detail]),
		[
			[3, 2, 'changed', 'note : — → pain'],
			[3, 2, 'category', 'automatique → loisirs'],
			[null, 3, 'deleted', 'supprimée']
		]
	);
	const kiosk = traceOperations([snap(1, 'x', { 'budget:imported-txs': '[]' }), snap(2, 'y', { 'budget:imported-txs': JSON.stringify([c]) })], 'kiosque');
	assert.deepEqual(kiosk.traces[0]!.events.map((e) => e.kind), ['appeared']);
	assert.deepEqual(traceOperations([], ' '), { traces: [], unchanged: 0 });
	assert.equal(traceOperations([snap(1, 'x', { 'budget:imported-txs': JSON.stringify([a]) }), snap(null, 'y', { 'budget:imported-txs': JSON.stringify([a]) })], 'boulangerie').unchanged, 1);
});
