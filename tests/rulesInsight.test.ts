import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { CategoryId, Transaction } from '../src/lib/types';
import { txKey, type CatRule } from '../src/lib/categories';
import { subcategorize } from '../src/lib/subcategories';
import { keywordReach, ruleOverlaps, ruleSuggestions, ruleUsage } from '../src/lib/rulesInsight';

const tx = (label: string, amount: number, date: string): Transaction => ({
	transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
	booking_date: date,
	value_date: date,
	remittance_information: [label],
	credit_debit_indicator: amount >= 0 ? 'CRDT' : 'DBIT',
	account: 'cc'
});
const rule = (keyword: string, categoryId: CategoryId, subId?: string): CatRule => ({ keyword, categoryId, createdAt: 0, ...(subId ? { subId } : {}) });

test('rule usage counts what each rule categorises, its last date and the manual choices against it', () => {
	const a = tx('CB LIBRAIRIE DES QUAIS 0110', -21.9, '2026-09-01');
	const b = tx('CB LIBRAIRIE DES QUAIS 0810', -4.65, '2026-10-08');
	const c = tx('CB LIBRAIRIE DES QUAIS 1510', -47.35, '2026-10-15');
	const rules = [rule('LIBRAIRIE DES QUAIS', 'loisirs')];
	const u = ruleUsage([a, b, c], rules, { [txKey(c)]: 'alimentation' }).get('LIBRAIRIE DES QUAIS')!;
	assert.deepEqual({ count: u.count, last: u.last, contradicted: u.contradicted }, { count: 2, last: '2026-10-08', contradicted: 1 });
	assert.equal(Math.round(u.total * 100), 2655);
});

test('a more precise rule of another category is reported as overriding the broader one', () => {
	const o = ruleOverlaps([rule('AMAZON', 'loisirs'), rule('AMAZON PRIME', 'abonnements'), rule('AMAZON MUSIC', 'loisirs')]);
	assert.deepEqual(o.get('AMAZON PRIME')?.map((r) => r.keyword), ['AMAZON']);
	assert.equal(o.has('AMAZON MUSIC'), false);
	assert.equal(o.has('AMAZON'), false);
});

test('suggestions come from the same manual choice repeated, never from generic or split merchants', () => {
	const kiosk = [tx('CB CAFE LE KIOSQUE 0110', -4.65, '2026-09-01'), tx('CB CAFE LE KIOSQUE 0510', -4.65, '2026-10-05')];
	const split = [tx('CB BAZAR CENTRAL 0110', -21.9, '2026-09-01'), tx('CB BAZAR CENTRAL 0210', -21.9, '2026-09-02')];
	const paypal = [tx('PAYPAL', -47.35, '2026-09-03'), tx('PAYPAL', -47.35, '2026-09-04')];
	const overrides: Record<string, CategoryId> = {};
	for (const t of kiosk) overrides[txKey(t)] = 'alimentation';
	overrides[txKey(split[0]!)] = 'loisirs';
	overrides[txKey(split[1]!)] = 'logement';
	for (const t of paypal) overrides[txKey(t)] = 'loisirs';
	const s = ruleSuggestions([...kiosk, ...split, ...paypal], [], overrides, [], (k) => k === 'PAYPAL');
	assert.deepEqual(s.map((x) => [x.keyword, x.categoryId, x.count]), [['CAFE LE KIOSQUE', 'alimentation', 2]]);
	assert.deepEqual(ruleSuggestions(kiosk, [], overrides, ['CAFE LE KIOSQUE'], () => false), []);
	assert.deepEqual(ruleSuggestions(kiosk, [rule('KIOSQUE', 'alimentation')], overrides, [], () => false), []);
	assert.deepEqual(ruleSuggestions(kiosk, [rule('CAFE LE KIOSQUE', 'loisirs')], overrides, [], () => false), [], 'a keyword that already has a rule goes through the preview');
});

test('an edited keyword reaches the operations it would categorise', () => {
	const ops = [tx('CB CAFE LE KIOSQUE 0110', -4.65, '2026-09-01'), tx('CB CAFE DE LA GARE 0210', -4.65, '2026-09-02')];
	const rules = [rule('CAFE LE KIOSQUE', 'alimentation')];
	assert.equal(keywordReach(ops, rules, {}, 'CAFE LE KIOSQUE', 'CAFE', 'alimentation'), 2);
	assert.equal(keywordReach(ops, rules, {}, 'CAFE LE KIOSQUE', '', 'alimentation'), 0);
});

test('a rule can also set the subcategory of the operations it categorises', () => {
	const t = tx('CB BAZAR CENTRAL 0110', -21.9, '2026-09-01');
	assert.equal(subcategorize(t, {}, [rule('BAZAR CENTRAL', 'alimentation', 'petits-commercants')]), 'petits-commercants');
	assert.equal(subcategorize(t, {}, [rule('BAZAR CENTRAL', 'alimentation', 'eau')]) === 'eau', false);
});

test('rule change helpers: odd amounts, monthly averages, narrower rules for groups kept whole', async () => {
	const { outliers, monthlyAverage, categoryMonthly, narrowerRules } = await import('../src/lib/rulesInsight');
	const ops = [tx('CB A 1', -21.9, '2026-09-01'), tx('CB A 2', -21.9, '2026-09-08'), tx('CB A 3', -4.65, '2026-09-15'), tx('CB A 4', -96.4, '2026-09-20')];
	assert.deepEqual(outliers(ops).map((t) => t.booking_date), ['2026-09-20']);
	assert.equal(outliers(ops.slice(0, 3)).length, 0);
	assert.equal(Math.round(monthlyAverage(ops, '2026-10-01') * 100), Math.round(((21.9 * 2 + 4.65 + 96.4) / 12) * 100));
	assert.equal(Math.round(monthlyAverage([...ops, tx('VIR REMBOURSEMENT A', 96.4, '2026-09-25')], '2026-10-01') * 100), Math.round(((21.9 * 2 + 4.65) / 12) * 100), 'a refund lowers the shift');
	assert.equal(Math.round(categoryMonthly(ops, () => 'loisirs', 'loisirs', '2026-10-01') * 12 * 100), 14485);
	const groups = [{ key: 'AMAZON PRIME', keys: ['a', 'b'] }, { key: 'AMAZON EU SARL', keys: ['c'] }, { key: 'AMAZON', keys: ['d'] }];
	assert.deepEqual(narrowerRules(groups, new Set(['a', 'b', 'c']), 'AMAZON').map((g) => g.key), ['AMAZON PRIME', 'AMAZON EU SARL']);
	assert.deepEqual(narrowerRules(groups, new Set(['a']), 'AMAZON').map((g) => g.key), []);
});
