import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLexicon, correctQuery, typoDistance, wordsOf } from '../src/lib/searchLexicon';
import { parseSearch, SEARCH_WORDS } from '../src/lib/searchQuery';
import { parseSearchAiRequest, readSearchAnswer, searchAiPrompt } from '../src/lib/searchAi';

/** Typo fixing: keyboard-aware distance, label words kept, learned fixes first. */

const labels = new Map<string, number>([
	['boulangerie', 12],
	['carrefour', 9],
	['lidl', 20],
	['coyote', 2]
]);
const lexicon = buildLexicon(SEARCH_WORDS, labels);

test('distance: neighbouring keys, swaps and doubled letters cost half', () => {
	assert.equal(typoDistance('coyrse', 'course'), 0.5);
	assert.equal(typoDistance('cuorse', 'course'), 0.5);
	assert.equal(typoDistance('coursse', 'courses'), 0.5);
	assert.equal(typoDistance('cpurse', 'course'), 0.5);
	assert.equal(typoDistance('cmurse', 'course'), 1);
	assert.equal(typoDistance('abc', 'xyzuvw', 2), 3);
});

test('a typo goes to the closest word the reader knows', () => {
	assert.deepEqual(correctQuery('évolution coyrse septembre', lexicon), { text: 'évolution course septembre', fixes: [{ from: 'coyrse', to: 'course' }] });
	assert.equal(correctQuery('comparaison alimantation mois derneir', lexicon).text, 'comparaison alimentation mois dernier');
	assert.equal(correctQuery('evolutoin courses septmebre', lexicon).text, 'evolution courses septembre');
	assert.equal(correctQuery('boulengerie', lexicon).text, 'boulangerie');
});

test('label words, short words, numbers and the reader\'s own words stay as typed', () => {
	assert.deepEqual(correctQuery("dépenses de l'année en cours", lexicon).fixes, []);
	assert.deepEqual(correctQuery("l'an dernier", lexicon).fixes, []);
	assert.deepEqual(correctQuery('coyote 2025', lexicon).fixes, []);
	assert.deepEqual(correctQuery('lidl > 30', lexicon).fixes, []);
	assert.deepEqual(correctQuery('zut', lexicon).fixes, []);
	assert.deepEqual(correctQuery('xqzwkv', lexicon).fixes, []);
});

test('a kept fix wins over the closest candidate', () => {
	assert.equal(correctQuery('bouffe septembre', lexicon, { bouffe: 'courses' }).text, 'courses septembre');
});

test('label words are folded and split on anything but letters and digits', () => {
	assert.deepEqual(wordsOf('CB Boulangerie-Pâtisserie 12/10'), ['cb', 'boulangerie', 'patisserie', '12', '10']);
});

test('AI answer: a short rewrite, words naming known categories only', () => {
	const ids = ['alimentation', 'loisirs'];
	assert.deepEqual(readSearchAnswer('{"requete":"#alimentation mois dernier","mots":{"bouffe":"alimentation","x":"loisirs","resto":"inconnue"}}', ids), {
		requete: '#alimentation mois dernier',
		mots: { bouffe: 'alimentation' }
	});
	assert.equal(readSearchAnswer('pas de JSON', ids), null);
	assert.equal(readSearchAnswer(`{"requete":"${'a'.repeat(201)}"}`, ids), null);
	const req = parseSearchAiRequest(JSON.stringify({ texte: 'combien en bouffe\nle mois passé', aujourdhui: '2026-10-15', categories: [{ id: 'alimentation', label: 'Alimentation' }], marchands: ['Lidl'] }));
	assert.ok(typeof req !== 'string');
	assert.equal(req.texte, 'combien en bouffe le mois passé');
	assert.match(searchAiPrompt(req), /#alimentation \(Alimentation\)/);
	assert.equal(parseSearchAiRequest('{"texte":"","aujourdhui":"2026-10-15"}'), 'Recherche manquante ou trop longue.');
});

test('a word the AI taught names its category in the reader', () => {
	assert.equal(parseSearch('bouffe mois dernier', '2026-10-15', (id) => id, { bouffe: 'alimentation' })?.categoryId, 'alimentation');
	assert.equal(parseSearch('#alimentation mois dernier', '2026-10-15')?.categoryId, 'alimentation');
});
