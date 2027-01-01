import assert from 'node:assert/strict';
import test from 'node:test';
import { balanceBars, bracketRuler, fiscalTimeline, monthBars } from '../src/lib/taxVisual.ts';

const scale = [
	{ from: 0, to: 11844, rate: 0, tax: 0 },
	{ from: 11844, to: 30200, rate: 11, tax: 1860 },
	{ from: 30200, to: 86000, rate: 30, tax: 0 },
	{ from: 86000, to: null, rate: 41, tax: 0 }
];

test('refund: the tax bar is the shorter one, the gap ends at the full width', () => {
	const b = balanceBars(1787, 1489, 616);
	assert.equal(b.shorter, 'tax');
	assert.ok(Math.abs(b.paid + b.coming - 100) < 1e-9);
	assert.ok(Math.abs(b.gapFrom + b.gapWidth - 100) < 1e-9);
	assert.ok(Math.abs(b.tax - b.gapFrom) < 1e-9);
});

test('amount due: the withholding bar is the shorter one', () => {
	const b = balanceBars(2000, 1000, 500);
	assert.equal(b.shorter, 'withheld');
	assert.equal(b.tax, 100);
	assert.equal(b.gapFrom, 75);
});

test('a tax below zero or no figures draw nothing broken', () => {
	assert.equal(balanceBars(-100, 0, 0).shorter, null);
	assert.equal(balanceBars(-100, 50, 0).tax, 0);
	assert.equal(balanceBars(0, 0, 0).gapWidth, 0);
});

test('ruler: the income sits inside its bracket, the next one is named', () => {
	const r = bracketRuler(scale, 28754);
	assert.deepEqual(r.steps.map((s) => s.fill > 0), [true, true, false, false]);
	assert.equal(r.steps[0]!.fill, 1);
	assert.ok(r.marker > 25 && r.marker < 50);
	assert.deepEqual(r.next, { rate: 30, gap: 1446 });
});

test('ruler: exactly on a boundary belongs to the upper bracket, the top one has no next', () => {
	assert.equal(bracketRuler(scale, 30200).next?.rate, 41);
	assert.equal(bracketRuler(scale, 200000).next, null);
	assert.equal(bracketRuler(scale, 0).marker, 0);
});

test('fiscalTimeline: steps of the income year and the year after, today placed on them', () => {
	const t = fiscalTimeline(2026, '2026-11-10', 4);
	assert.deepEqual(t.steps.map((s) => [s.id, s.state]), [['income', 'now'], ['return', 'next'], ['notice', 'later'], ['settlement', 'later']]);
	assert.equal(t.steps[0]!.from, 0);
	assert.equal(t.steps[0]!.to, 50);
	assert.ok(t.today! > 42 && t.today! < 44, 'le 10 novembre est aux 43 % des deux années');
	assert.ok(t.steps.every((s, i, all) => i === 0 || s.from >= all[i - 1]!.to), 'les étapes se suivent sans se chevaucher');
	const summer = fiscalTimeline(2025, '2026-08-02', 0);
	assert.deepEqual(summer.steps.map((s) => [s.id, s.state]), [['income', 'done'], ['return', 'done'], ['notice', 'now']], 'rien à payer : pas d’étape de solde');
	const one = fiscalTimeline(2025, '2026-05-01', 1);
	assert.deepEqual(one.steps.map((s) => s.state), ['done', 'now', 'next', 'later']);
	assert.ok(one.steps[3]!.to - one.steps[3]!.from < 1, 'un seul prélèvement : septembre seulement');
	assert.equal(fiscalTimeline(2024, '2026-11-10', 0).today, null);
});

test('monthBars: payslips read and estimated, the income before them as one flat block, extremes marked', () => {
	const months = [
		{ month: '2026-06', taxable: 4000, projected: false },
		{ month: '2026-07', taxable: 5000, projected: false },
		{ month: '2026-08', taxable: 3000, projected: false },
		{ month: '2026-09', taxable: 3000, projected: false, missing: true },
		{ month: '2026-10', taxable: 3000, projected: true }
	];
	const b = monthBars(months, { taxable: 12500, estimated: true }, { lowestMonth: '2026-08', highestMonth: '2026-07' });
	assert.equal(b.bars.length, 12);
	assert.deepEqual(b.before, { span: 5, height: 50, estimated: true });
	assert.deepEqual(b.bars.slice(0, 5).map((x) => x.kind), ['empty', 'empty', 'empty', 'empty', 'empty']);
	assert.deepEqual(b.bars.slice(5, 10).map((x) => [x.kind, x.height, x.mark]), [['read', 80, undefined], ['read', 100, 'high'], ['read', 60, 'low'], ['estimated', 60, undefined], ['estimated', 60, undefined]]);
	assert.deepEqual(b.bars.slice(10).map((x) => x.kind), ['empty', 'empty']);
	const january = monthBars([{ month: '2026-01', taxable: 4000, projected: false }], { taxable: 900, estimated: false }, null);
	assert.equal(january.before, null, 'première fiche en janvier : aucun mois avant');
	assert.equal(january.bars[0]!.height, 100);
	assert.equal(monthBars([], { taxable: 20000, estimated: true }, null).before, null);
});
