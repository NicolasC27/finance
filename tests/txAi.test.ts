import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commonWords, correctionHint, isTxAiOrder, merchantWords, narrowByWords, orderText, parseTxAiRequest, previewChanges, readTxAiAnswer, resolveTxAiActions, txAiPrompt, type Correction, type TxState } from '../src/lib/txAi';
import type { CategoryId } from '../src/lib/types';

/** « Demander à l'IA » on the Transactions page: request check, answer mapping, preview, order detection, « faire pareil ». */

const request = {
	consigne: 'range les deux en Loisirs et tague cadeau',
	aujourdhui: '2026-10-17',
	categories: [
		{ id: 'loisirs', label: 'Loisirs' },
		{ id: 'energie', label: 'Énergie' }
	],
	tags: ['cadeau'],
	operations: [
		{ id: 't1', label: 'PAIEMENT CB LIBRAFICTIVE', amount: -14.57, date: '2026-03-02', category: 'energie' },
		{ id: 't2', label: 'PAIEMENT CB LIBRAFICTIVE', amount: -27.41, date: '2026-03-09', category: 'loisirs', tags: ['cadeau'] }
	]
};

const ctx = { categoryIds: new Set(['loisirs', 'energie']), txKeys: new Set(['k1', 'k2']) };
const keyOf = new Map([
	['t1', 'k1'],
	['t2', 'k2']
]);

test('the request is checked: bounded order, known ids, one line per field', () => {
	const r = parseTxAiRequest(JSON.stringify({ ...request, consigne: 'range\nça', operations: [...request.operations, { id: 'x9', label: 'X', amount: 1, date: '2026-01-01', category: 'loisirs' }, request.operations[0]] }));
	assert.ok(typeof r !== 'string');
	assert.equal(r.consigne, 'range ça');
	const scrubbed = parseTxAiRequest(JSON.stringify({ ...request, operations: [{ ...request.operations[0], label: 'VIR FR7612345678901234567890123', tags: ['tel 0612345678'] }] }));
	assert.ok(typeof scrubbed !== 'string');
	assert.doesNotMatch(JSON.stringify(scrubbed.operations), /0612345678|FR7612345678901234567890123/);
	assert.deepEqual(r.operations.map((o) => o.id), ['t1', 't2']);
	assert.match(txAiPrompt(r), /"id":"t2"/);
	assert.equal(parseTxAiRequest(JSON.stringify({ ...request, consigne: '' })), 'Demande manquante ou trop longue.');
	assert.equal(parseTxAiRequest(JSON.stringify({ ...request, operations: [] })), 'Aucune opération.');
	assert.equal(parseTxAiRequest('{'), 'JSON invalide.');
});

test('answer ids map back to keys; unknown ids, other action types and bad rules are rejected', () => {
	const answer = readTxAiAnswer(
		'Voilà {"actions":[{"type":"recategorize","ids":["t1","t2"],"categoryId":"loisirs"},{"type":"tag","ids":["t1"],"add":["cadeau"]},{"type":"set_note","id":"t2","note":"pour un anniversaire"},{"type":"exclude","ids":["t7"]},{"type":"set_budget","categoryId":"loisirs","amount":5},{"type":"add_rule","keyword":"AMAZON","categoryId":"loisirs"},{"type":"recategorize","ids":["t1"],"categoryId":"inconnue"}],"resume":"Deux achats\\nde livres"}'
	);
	assert.ok(answer);
	assert.equal(answer.resume, 'Deux achats de livres');
	const parsed = resolveTxAiActions([...answer.actions, { type: 'add_rule', keyword: 'librafictive', categoryId: 'loisirs' }, { type: 'add_rule', keyword: 'LIBRAFICTIVE', categoryId: 'energie' }], keyOf, ctx, (k) => (k === 'AMAZON' ? 'règle trop large' : null));
	assert.deepEqual(parsed.actions, [
		{ type: 'recategorize', keys: ['k1', 'k2'], categoryId: 'loisirs' },
		{ type: 'tag', keys: ['k1'], add: ['cadeau'] },
		{ type: 'set_note', key: 'k2', note: 'pour un anniversaire' },
		{ type: 'add_rule', keyword: 'LIBRAFICTIVE', categoryId: 'loisirs' }
	]);
	assert.deepEqual(
		parsed.rejected.map((r) => r.reason),
		['opération inconnue', 'action « set_budget » impossible ici', 'règle trop large', 'catégorie inconnue « inconnue »', 'règle « LIBRAFICTIVE » en double']
	);
	assert.equal(readTxAiAnswer('{"actions":[],"resume":"Les deux achats (t1, t2) passent en Loisirs"}')!.resume, 'Les deux achats passent en Loisirs');
	assert.equal(readTxAiAnswer('rien'), null);
	assert.equal(readTxAiAnswer('{"resume":"x"}'), null);
});

test('the preview keeps only what really changes', () => {
	const cats: Record<string, CategoryId> = { k1: 'energie', k2: 'loisirs', k3: 'energie' };
	const s: TxState = {
		category: (k) => cats[k]!,
		tags: (k) => (k === 'k2' ? ['Cadeau'] : []),
		note: () => '',
		hidden: (k) => k === 'k3',
		ruleTargets: () => ['k1', 'k3']
	};
	const preview = previewChanges(
		[
			{ type: 'recategorize', keys: ['k1', 'k2'], categoryId: 'loisirs' },
			{ type: 'tag', keys: ['k1', 'k2'], add: ['cadeau'] },
			{ type: 'exclude', keys: ['k3'] },
			{ type: 'add_rule', keyword: 'LIBRAFICTIVE', categoryId: 'energie' },
			{ type: 'set_note', key: 'k2', note: '' }
		],
		s
	);
	assert.deepEqual(Object.fromEntries(preview), {
		k1: { category: { from: 'energie', to: 'loisirs' }, addTags: ['cadeau'] }
	});
	const rule = previewChanges([{ type: 'add_rule', keyword: 'LIBRAFICTIVE', categoryId: 'loisirs' }], s);
	assert.deepEqual([...rule.keys()], ['k1', 'k3']);
});

test('orders are told apart from searches', () => {
	assert.ok(isTxAiOrder('range les Amazon de mars en Loisirs'));
	assert.ok(isTxAiOrder('Crée une règle pour la boulangerie'));
	assert.ok(isTxAiOrder('✨ les cadeaux de noël'));
	assert.ok(isTxAiOrder('ia: tout en loisirs'));
	assert.ok(!isTxAiOrder('lidl > 30 septembre'));
	assert.ok(!isTxAiOrder('rangement'));
	assert.ok(!isTxAiOrder('range'));
	for (const search of ['passe navigo', 'note de frais', 'range rover', 'change euro', 'marque repère', 'cache-cache']) assert.ok(!isTxAiOrder(search), search);
	assert.ok(isTxAiOrder("masque tous les virements vers le livret"));
	assert.ok(isTxAiOrder("tague l'achat de la fnac cadeau"));
	assert.equal(orderText('✨ les cadeaux'), 'les cadeaux');
});

test('a long list is narrowed to the operations named by a word of the order', () => {
	const items = ['PAIEMENT CB AMAZON PAYMENTS', 'PAIEMENT CB LIBRAFICTIVE', 'PRLV FOURNIFICTIF'];
	assert.deepEqual(narrowByWords(items, 'range toutes les Amazon en loisirs', (s) => s), ['PAIEMENT CB AMAZON PAYMENTS']);
	assert.deepEqual(narrowByWords(items, 'range tout en loisirs', (s) => s), items);
});

test('« faire pareil » after two identical corrections on one merchant, or on a word both share', () => {
	const items = [
		{ k: 'a', m: 'LUXEMBOURG AMAZON EU', c: 'loisirs' as CategoryId },
		{ k: 'b', m: 'PARIS AMAZON EU SARL', c: 'loisirs' as CategoryId },
		{ k: 'c', m: 'LUXEMBOURG AMAZON EU', c: 'loisirs' as CategoryId },
		{ k: 'd', m: 'LUXEMBOURG AMAZON EU', c: 'sante' as CategoryId },
		{ k: 'e', m: 'LUXEMBOURG PAYPAL LIBRAFICTIVE', c: 'loisirs' as CategoryId },
		{ k: 'f', m: 'LUXEMBOURG AMAZON EU', c: 'loisirs' as CategoryId },
		{ k: 'g', m: 'LUXEMBOURG AMAZON EU', c: 'loisirs' as CategoryId }
	];
	type I = (typeof items)[0];
	const input = { items, keyOf: (i: I) => i.k, merchantOf: (i: I) => i.m, catOf: (i: I) => i.c, settled: (k: string) => k === 'f', common: new Set(['LUXEMBOURG']), dismissed: new Set<string>() };
	const one: Correction[] = [{ key: 'a', merchant: 'LUXEMBOURG AMAZON EU', from: 'loisirs', to: 'sante' }];
	assert.equal(correctionHint(one, input), null);
	const two: Correction[] = [...one, { key: 'b', merchant: 'PARIS AMAZON EU SARL', from: 'loisirs', to: 'sante' }];
	const hint = correctionHint(two, input);
	assert.deepEqual(hint, { id: 'AMAZON>loisirs>sante', match: { kind: 'word', value: 'AMAZON' }, from: 'loisirs', to: 'sante', examples: ['a', 'b'], keys: ['c', 'g'] });
	assert.equal(correctionHint(two, { ...input, dismissed: new Set([hint!.id]) }), null);
	assert.equal(correctionHint(two, { ...input, common: new Set(['LUXEMBOURG', 'AMAZON']) }), null);
	assert.equal(correctionHint([...two, { key: 'b', merchant: 'PARIS AMAZON EU SARL', from: 'loisirs', to: 'energie' }], input), null);
	const exact = correctionHint([one[0]!, { key: 'c', merchant: 'LUXEMBOURG AMAZON EU', from: 'loisirs', to: 'sante' }], input);
	assert.deepEqual(exact?.match, { kind: 'merchant', value: 'LUXEMBOURG AMAZON EU' });
	assert.deepEqual(exact?.keys, ['g']);
});

test('merchant words leave out legal forms and payment words; common words are those of many merchants', () => {
	assert.deepEqual(merchantWords('PARIS AMAZON EU SARL'), ['PARIS', 'AMAZON']);
	assert.deepEqual([...commonWords(['LYON A', 'LYON B', 'LYON C', 'PARIS D'], 2)], ['LYON']);
});
