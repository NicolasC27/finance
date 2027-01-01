import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CategoryId, Transaction } from '../src/lib/types';
import { dataFreshness, dayMonth, isAwaitingStatement, isMonthClosed, isPartialMonth, lastBankDate, meanOver, partialMonthIndexes, STALE_AFTER_DAYS } from '../src/lib/freshness';
import { expenseBudgetTotal, monthCutoffDay, monthSpend, monthTotals, wholeChangePct } from '../src/lib/totals';
import { buildRibbon, ribbonSpent } from '../src/lib/monthRibbon';
import { buildEditorialSummary } from '../src/lib/report';
import { buildInsights, budgetRemaining } from '../src/lib/insights';
import { isDoubtful, recurringItems } from '../src/lib/schedule';
import { categorize } from '../src/lib/categories';
import { monthPace } from '../src/lib/envelopePace';

/** Freshness of the bank data, partial months and the single « dépensé » (UI review of 2026-11-01). */

const tx = (label: string, date: string, amount: number, cat?: CategoryId): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	...(cat ? { virtual_category: cat } : {})
});
const catOf = (t: Transaction): CategoryId => (t.virtual_category as CategoryId | undefined) ?? categorize(t, {}, [], new Map());

test('freshness: last bank operation, its age and the stale threshold', () => {
	const txs = [tx('BOULANGERIE', '2026-10-20', -4, 'alimentation'), tx('CINEMA', '2026-10-22', -11, 'loisirs'), tx('ACHAT EN COURS', '', -9, 'loisirs')];
	assert.equal(lastBankDate(txs), '2026-10-22');
	assert.deepEqual(dataFreshness('2026-10-22', '2026-11-01'), { lastIso: '2026-10-22', ageDays: 10, stale: true });
	assert.equal(dataFreshness('2026-10-27', '2026-11-01')!.stale, false, `${STALE_AFTER_DAYS} days old is still fresh`);
	assert.equal(dataFreshness('2026-10-26', '2026-11-01')!.stale, true);
	assert.equal(dataFreshness('', '2026-11-01'), null);
	assert.equal(dayMonth('2026-10-22'), '22/10');
});

test('freshness: a calendar month that is over is closed, whatever its data', () => {
	assert.equal(isMonthClosed('2026-10', '2026-11-01'), true);
	assert.equal(isMonthClosed('2026-11', '2026-11-01'), false);
	assert.equal(isMonthClosed('', '2026-11-01'), false);
});

test('partial months: the running month and a month whose import stops early, never a complete one', () => {
	assert.equal(isPartialMonth('2026-10', '2026-10-22', '2026-11-01'), true, 'import stops on the 22nd');
	assert.equal(isPartialMonth('2026-09', '2026-10-22', '2026-11-01'), false);
	assert.equal(isPartialMonth('2026-11', '2026-11-01', '2026-11-01'), true, 'running month');
	assert.equal(isPartialMonth('2026-10', '2026-10-30', '2026-11-01'), false, 'a statement of the 30th covers the month');
	assert.deepEqual(partialMonthIndexes(['2026-08', '2026-09', '2026-10'], '2026-10-22', '2026-11-01'), [2]);
});

test('partial months: a month after the last bank operation has no data, partial everywhere', () => {
	assert.equal(isPartialMonth('2026-10', '2026-09-30', '2026-11-03'), true, 'October is over but no statement covers it');
	assert.equal(isPartialMonth('2026-09', '2026-09-30', '2026-11-03'), false);
	assert.deepEqual(partialMonthIndexes(['2026-08', '2026-09', '2026-10', '2026-11'], '2026-09-30', '2026-11-03'), [2, 3]);
	assert.equal(monthPace({ month: '2026-10', today: '2026-11-03', lastDataIso: '2026-09-30', budgets: { alimentation: 300 }, spent: new Map(), variable: new Set(['alimentation']) }), null, 'no real daily average of 0');
});

test('partial months: averages over the complete months only', () => {
	assert.equal(meanOver([100, 200, 15], [0, 1]), 150);
	assert.equal(meanOver([100, 200], []), 0);
});

test('cut-off of a running month: today, or the last operation when the data is old', () => {
	assert.equal(monthCutoffDay('2026-11', '2026-11-18', '2026-11-20'), 20, 'fresh data: today');
	assert.equal(monthCutoffDay('2026-11', '2026-11-05', '2026-11-20'), 5, 'an import of the 5th read on the 20th compares at the 5th');
	assert.equal(monthCutoffDay('2026-10', '2026-10-22', '2026-11-01'), 22);
});

test('ribbon: days after the last operation await a statement, they are not days without spending', () => {
	const days = buildRibbon({ month: '2026-10', today: '2026-11-01', txs: [tx('CARREFOUR', '2026-10-22', -40, 'alimentation')], catOf, due: [], expectedIncome: [], lastData: '2026-10-22' });
	assert.equal(days[21]!.awaiting, false);
	assert.equal(days[22]!.awaiting, true);
	assert.equal(days[30]!.awaiting, true);
	assert.equal(days[30]!.past, true);
	const fresh = buildRibbon({ month: '2026-10', today: '2026-10-14', txs: [], catOf, due: [], expectedIncome: [], lastData: '2026-10-14' });
	assert.ok(fresh.every((d) => !d.awaiting), 'no day awaits once the data reaches today');
});

test('ribbon: the day lines add up to its total, refunds listed; the month total is monthSpend', () => {
	const txs = [tx('CARREFOUR', '2026-10-03', -60, 'alimentation'), tx('REMBOURSEMENT CARREFOUR', '2026-10-03', 15, 'alimentation'), tx('RETOUR COLIS', '2026-10-04', 30, 'autre')];
	const days = buildRibbon({ month: '2026-10', today: '2026-10-14', txs, catOf, due: [], expectedIncome: [] });
	const d3 = days[2]!;
	assert.equal(d3.spent, 45);
	assert.equal(d3.spends.reduce((s, e) => s + e.amount, 0) - d3.refunds.reduce((s, e) => s + e.amount, 0), d3.spent);
	assert.deepEqual([days[3]!.spent, days[3]!.refunded], [0, 30], 'a refund-only day reads « remboursé »');
	assert.equal(ribbonSpent(days), monthSpend(txs, '2026-10', catOf).total);
});

test('monthSpend: expense categories only, net of refunds, refunds above a category summed apart', () => {
	const txs = [
		tx('CARREFOUR', '2026-10-03', -200, 'alimentation'),
		tx('SALAIRE', '2026-10-01', 2000, 'revenus'),
		tx('LIVRET', '2026-10-02', -500, 'epargne'),
		tx('REMBOURSEMENT', '2026-10-05', 80, 'autre'),
		tx('ACHAT', '2026-10-06', -30, 'autre')
	];
	const s = monthSpend(txs, '2026-10', catOf);
	assert.equal(s.total, 150);
	assert.equal(s.total, monthTotals(txs, '2026-10', catOf).expenses);
	assert.equal(s.byCategory.get('autre'), -50);
	assert.equal(s.refunded, 50);
	assert.equal(s.byCategory.has('revenus'), false);
	assert.equal(s.byCategory.has('epargne'), false);
});

test('budget denominator: expense envelopes only', () => {
	assert.equal(expenseBudgetTotal({ alimentation: 400, loisirs: 100, revenus: 3000, epargne: 500 }), 500);
	const r = budgetRemaining([tx('CARREFOUR', '2026-10-03', -120, 'alimentation')], { alimentation: 400, epargne: 500 }, '2026-10', catOf);
	assert.deepEqual(r, { remaining: 280, total: 400 });
});

test('hero and KPI round the same comparison to the same whole percent', () => {
	assert.equal(wholeChangePct(150, 180), 20);
	assert.equal(wholeChangePct(300, 263), -12);
	assert.equal(wholeChangePct(0, 50), null);
	const txs: Transaction[] = [];
	for (let d = 1; d <= 30; d++) txs.push(tx(`COMMERCE ${d}`, `2026-09-${String(d).padStart(2, '0')}`, -30, 'alimentation'));
	for (let d = 1; d <= 10; d++) txs.push(tx(`COMMERCE B${d}`, `2026-10-${String(d).padStart(2, '0')}`, -26.3, 'alimentation'));
	const s = buildEditorialSummary(txs, '2026-10', catOf, '2026-10-10');
	assert.equal(s!.variation!.pct, Math.abs(wholeChangePct(300, 263)!));
});

test('summary of a closed month with a partial import: named as the month, not « au N »', () => {
	const txs: Transaction[] = [];
	for (let d = 1; d <= 30; d++) txs.push(tx(`COMMERCE ${d}`, `2026-09-${String(d).padStart(2, '0')}`, -10, 'alimentation'));
	for (let d = 1; d <= 22; d++) txs.push(tx(`COMMERCE B${d}`, `2026-10-${String(d).padStart(2, '0')}`, -10, 'alimentation'));
	const s = buildEditorialSummary(txs, '2026-10', catOf, '2026-11-01');
	assert.equal(s!.closed, true);
	assert.equal(s!.monthName, 'octobre');
	assert.equal(s!.cutoffDay, 22, 'still compared with the 22nd of the previous month');
	assert.equal(s!.savings, null);
});

test('insights: no balance projection among the sentences', () => {
	const txs = [tx('CARREFOUR', '2026-10-03', -120, 'alimentation')];
	const ids = buildInsights(txs, {}, { alimentation: 400 }, '2026-10').map((i) => i.id);
	assert.ok(!ids.includes('projection'));
	assert.ok(ids.includes('budget'));
});

test('schedule: low-confidence deadlines carry their reason and read as doubtful', () => {
	const [gym] = recurringItems([{ key: 'GYM', label: 'Salle', amount: 30, cadence: 'mensuelle', nextDate: '2026-11-06', confidence: 'faible', sigma: 6.4 }], '2026-11-01', '2026-11-30');
	assert.equal(isDoubtful(gym!), true);
	assert.match(gym!.doubt!, /±6 j/);
	const [tv] = recurringItems([{ key: 'TV', label: 'TV', amount: 9, cadence: 'mensuelle', nextDate: '2026-11-06', confidence: 'haute' }], '2026-11-01', '2026-11-30');
	assert.equal(isDoubtful(tv!), false);
	assert.equal(tv!.doubt, undefined);
});
