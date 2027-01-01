import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closestName, fold, highlightParts, parseComparison, parseRecategorise, parseSearch } from '../src/lib/searchQuery';

/** Search in everyday words: amounts, periods, category and direction read out of the query. */

const today = '2026-10-15';

test('fold: case and accents ignored', () => {
	assert.equal(fold('Échéancier Épargne'), 'echeancier epargne');
});

test('plain text is not a structured search', () => {
	assert.equal(parseSearch('boulangerie du coin', today), null);
	assert.equal(parseSearch('', today), null);
});

test('amounts: above, below, a range, an exact sum', () => {
	assert.deepEqual(parseSearch('lidl > 31.4', today), { text: 'lidl', min: 31.4, chips: ['« lidl »', '≥ 31,4 €'] });
	assert.deepEqual(parseSearch('moins de 17,63 €', today), { text: '', max: 17.63, chips: ['≤ 17,63 €'] });
	assert.deepEqual(parseSearch('23.7-61.3', today), { text: '', min: 23.7, max: 61.3, chips: ['23,7 € à 61,3 €'] });
	assert.deepEqual(parseSearch('kiosque 9.17€', today), { text: 'kiosque', min: 9.17, max: 9.17, chips: ['« kiosque »', '9,17 €'] });
});

test('periods: month names take their latest occurrence, words for relative periods', () => {
	assert.deepEqual(parseSearch('septembre', today), { text: '', from: '2026-09-01', to: '2026-09-30', chips: ['septembre 2026'] });
	assert.equal(parseSearch('novembre', today)?.from, '2025-11-01');
	assert.equal(parseSearch('fevrier 2024', today)?.to, '2024-02-29');
	assert.deepEqual(parseSearch('mois dernier', today), { text: '', from: '2026-09-01', to: '2026-09-30', chips: ['mois dernier'] });
	assert.equal(parseSearch('ce mois', today)?.to, '2026-10-31');
	assert.equal(parseSearch('hier', today)?.from, '2026-10-14');
	assert.equal(parseSearch('2025', today)?.to, '2025-12-31');
});

test('category and direction, accents and plurals ignored; original words kept', () => {
	const q = parseSearch('Café Épargne débits', today, (id) => `[${id}]`);
	assert.deepEqual(q, { text: 'Café', categoryId: 'epargne', type: 'DBIT', chips: ['« Café »', '[epargne]', 'sorties'] });
	assert.equal(parseSearch('courses mois dernier', today)?.categoryId, 'alimentation');
	assert.equal(parseSearch('autre', today), null);
	assert.equal(parseSearch('#autre', today)?.categoryId, 'autre');
});

test('closest name: a typo or a swap, the most frequent on a tie, nothing when it already matches', () => {
	const names = new Map([
		['Lidl', 12],
		['Boulangerie du Parc', 7],
		['Lido Club', 1]
	]);
	assert.equal(closestName('lidle', names), 'Lidl');
	assert.equal(closestName('boulangeire', names), 'Boulangerie du Parc');
	assert.equal(closestName('lidl', names), null);
	assert.equal(closestName('pharmacie', names), null);
	assert.equal(closestName('li', names), null);
});

test('highlight: every match, case and accents ignored', () => {
	assert.deepEqual(highlightParts('Café du Cafe', 'cafe'), [
		{ text: 'Café', hit: true },
		{ text: ' du ', hit: false },
		{ text: 'Cafe', hit: true }
	]);
	assert.deepEqual(highlightParts('Lidl', ''), [{ text: 'Lidl', hit: false }]);
});

test('label words stay text; last year before this year; typographic apostrophes', () => {
	assert.equal(parseSearch('loyer', today), null);
	assert.equal(parseSearch('credit agricole', today), null);
	assert.deepEqual(parseSearch("l'année dernière", today), { text: '', from: '2025-01-01', to: '2025-12-31', chips: ['2025'] });
	assert.equal(parseSearch('l’année dernière', today)?.from, '2025-01-01');
	assert.equal(parseSearch('aujourd’hui', today)?.from, today);
});

test('comparison: the right side keeps what it does not set', () => {
	const c = parseComparison('courses ce mois vs mois dernier', today)!;
	assert.equal(c.left.categoryId, 'alimentation');
	assert.equal(c.right.categoryId, 'alimentation');
	assert.equal(c.right.from, '2026-09-01');
	assert.equal(c.left.to, today);
	assert.equal(c.right.to, '2026-09-15');
	assert.deepEqual(c.rightChips, ['mois dernier au 15']);
	const m = parseComparison('lidl contre auchan', today)!;
	assert.equal(m.right.text, 'auchan');
	assert.equal(parseComparison('resto 2026 vs 2025', today)!.right.from, '2025-01-01');
	assert.equal(parseComparison('resto 2026 vs 2025', today)!.right.to, '2025-10-15');
	assert.equal(parseComparison('septembre vs aout', today)!.right.to, '2026-08-31');
	assert.equal(parseComparison('lidl vs lidl', today), null);
	assert.equal(parseComparison('lidl', today), null);
});

test('recategorise: arrow or « en », a category word on the right', () => {
	assert.deepEqual(parseRecategorise('lidl → alimentation'), { text: 'lidl', categoryId: 'alimentation' });
	assert.deepEqual(parseRecategorise('Boulangerie du parc -> Loisirs'), { text: 'Boulangerie du parc', categoryId: 'loisirs' });
	assert.deepEqual(parseRecategorise('classer kiosque en #autre'), { text: 'kiosque', categoryId: 'autre' });
	assert.deepEqual(parseRecategorise('Déplacer la cave dans loisirs'), { text: 'la cave', categoryId: 'loisirs' });
	assert.equal(parseRecategorise('resto en vacances'), null);
	assert.equal(parseRecategorise('dépenses en transport ce mois'), null);
	assert.equal(parseRecategorise('courses en septembre'), null);
	assert.equal(parseRecategorise('→ loisirs'), null);
});

test('comparison in plain words: a comparison word instead of « vs »', () => {
	const c = parseComparison('comparaison course mois dernier', today)!;
	assert.equal(c.left.categoryId, 'alimentation');
	assert.equal(c.left.from, '2026-10-01');
	assert.equal(c.left.to, today);
	assert.equal(c.right.from, '2026-09-01');
	assert.equal(c.right.to, '2026-09-15');
	assert.deepEqual(c.left.chips, ['alimentation', 'ce mois au 15']);
	assert.deepEqual(c.rightChips, ['mois dernier au 15']);
	const named = parseComparison('évolution des courses en septembre', today)!;
	assert.equal(named.left.from, '2026-09-01');
	assert.equal(named.right.from, '2026-08-01');
	assert.equal(named.right.to, '2026-08-31');
	const year = parseComparison('evolution resto 2025', today)!;
	assert.equal(year.left.text, 'resto');
	assert.equal(year.right.from, '2024-01-01');
	const bare = parseComparison('écart courses', today)!;
	assert.equal(bare.left.from, '2026-10-01');
	assert.equal(bare.right.from, '2026-09-01');
	const both = parseComparison('comparer lidl et auchan', today)!;
	assert.equal(both.left.text, 'lidl');
	assert.equal(both.right.text, 'auchan');
	const months = parseComparison('comparer courses septembre et août', today)!;
	assert.equal(months.right.categoryId, 'alimentation');
	assert.equal(months.right.from, '2026-08-01');
	const sinceYear = parseComparison('courses par rapport à l\'an dernier', today)!;
	assert.equal(sinceYear.left.from, '2026-01-01');
	assert.equal(sinceYear.left.to, today);
	assert.equal(sinceYear.right.to, '2025-10-15');
	assert.deepEqual(sinceYear.rightChips, ['2025 au 15 octobre']);
	assert.equal(parseComparison('courses comparé au mois dernier', today)!.left.from, '2026-10-01');
	assert.equal(parseComparison('comparaison', today), null);
	assert.equal(parseComparison('courses mois dernier', today), null);
	assert.equal(parseSearch('alimantation', today)?.categoryId, 'alimentation');
	assert.equal(parseSearch('carrefour', today), null);
});
