import { test } from 'node:test';
import assert from 'node:assert/strict';
import { completions, evaluate, forField, formatResult, hasOperation, numberAt, numbersIn, prettify, selectionSum, spaced, withPicked, wordAt } from '../src/lib/calculator';
import { named, portageConversions, scopeOf } from '../src/lib/calculatorNames';

const value = (text: string, lenient = false) => {
	const r = evaluate(text, lenient);
	return 'value' in r ? r.value : r.error;
};

test('calculator: the four operations with precedence and parentheses', () => {
	assert.equal(value('1200 * 12'), 14400);
	assert.equal(value('2 + 3 × 4'), 14);
	assert.equal(value('(2 + 3) × 4'), 20);
	assert.equal(value('10 ÷ 4'), 2.5);
	assert.equal(value('10 : 4'), 2.5);
	assert.equal(value('7 − 10'), -3);
	assert.equal(value('-5 + 2'), -3);
	assert.equal(value('2(3 + 4)'), 14);
	assert.equal(value('1000 × 1,03^2'), 1060.9);
	assert.equal(value('2^3^2'), 512);
});

test('calculator: French and mixed number writing', () => {
	assert.equal(value('1 234,56 + 0,44'), 1235);
	assert.equal(value('1 234,5'), 1234.5);
	assert.equal(value('1.234,56'), 1234.56);
	assert.equal(value('12.5 + ,5'), 13);
	assert.equal(value('45k'), 45000);
	assert.equal(value('1,2 M / 12'), 100000);
	assert.equal(value('515 € x 20'), 10300);
	assert.equal(value('0,1 + 0,2'), 0.3);
});

test('calculator: percent the way a desk calculator reads it', () => {
	assert.equal(value('850 + 20 %'), 1020);
	assert.equal(value('850 − 20 %'), 680);
	assert.equal(value('200 × 10 %'), 20);
	assert.equal(value('20 % de 1500'), 300);
	assert.equal(value('50 %'), 0.5);
	assert.equal(value('100 + 10 % + 10 %'), 121);
});

test('calculator: errors say what is missing, an empty line says nothing', () => {
	assert.equal(value(''), '');
	assert.equal(value('12 +'), 'Il manque un nombre');
	assert.equal(value('12 5'), 'Il manque un opérateur');
	assert.equal(value('(12 + 5'), 'Parenthèse à fermer');
	assert.equal(value('12 + 5)'), 'Parenthèse en trop');
	assert.equal(value('5 / 0'), 'Division par zéro');
	assert.equal(value('12 + abc'), 'Nom inconnu : « abc »');
	assert.equal(value('12 # 3'), 'Caractère non compris : « # »');
});

test('calculator: an unfinished line still shows its value while typing', () => {
	assert.equal(value('1200 ×', true), 1200);
	assert.equal(value('(1200 + 300', true), 1500);
	assert.equal(value('1200 × (', true), 1200);
	assert.equal(value('(', true), '');
});

test('calculator: a number alone is not an operation', () => {
	assert.equal(hasOperation('1 234,56'), false);
	assert.equal(hasOperation('−45'), false);
	assert.equal(hasOperation('45 %'), true);
	assert.equal(hasOperation('12 + 3'), true);
});

test('calculator: results as shown, as written on the line and as a field takes them', () => {
	assert.equal(formatResult(14400), '14 400');
	assert.equal(formatResult(-3.5), '−3,5');
	assert.equal(formatResult(10 / 3), '3,333333');
	assert.equal(value(`${formatResult(14400.5)} × 2`), 28801);
	assert.equal(forField(1234.567, true), '1234.57');
	assert.equal(forField(1234.567, false), '1234,57');
	assert.equal(prettify('3*4/2-1'), '3×4÷2−1');
	assert.equal(spaced('1 200*12-3 *(-2)'), '1 200 × 12 − 3 × (−2)');
	assert.equal(spaced('-5+2^3'), '−5 + 2 ^ 3');
});

test('calculator: amounts picked in a row add up', () => {
	assert.equal(withPicked('', 45), '45');
	assert.equal(withPicked('', -45), '−45');
	assert.equal(withPicked('45', 30), '45 + 30');
	assert.equal(withPicked('45', -30), '45 − 30');
	assert.equal(withPicked('45 ×', 3), '45 × 3');
	assert.equal(withPicked('45 ×', -3), '45 × (−3)');
	assert.equal(value(withPicked(withPicked('', 1234.56), -34.56)), 1200);
});

test('calculator: numbers read in page text', () => {
	assert.deepEqual(numbersIn('Solde −1 234,56 €').map((n) => n.value), [-1234.56]);
	assert.deepEqual(numbersIn('20 jours × 515 €').map((n) => n.value), [20, 515]);
	assert.deepEqual(numbersIn('1,2 k€ placés').map((n) => n.value), [1200]);
	assert.deepEqual(numbersIn('le 2026-11-10').map((n) => n.value), [2026, 11, 10]);
	assert.deepEqual(numbersIn('ticket v42 T4'), []);
	assert.equal(numberAt('Loyer 850,00 €'), 850);
	assert.equal(numberAt('20 jours × 515 €'), null);
	assert.equal(numberAt('20 jours × 515 €', 13), 515);
	assert.equal(numberAt('20 jours × 515 €', 1), 20);
	assert.equal(numberAt('aucun montant'), null);
});

const NAMES = [
	...named('solde', 'Solde du compte courant', 1500.004),
	...named('tjm', 'Tarif journalier', 500),
	...named('dépenses', 'Dépenses par mois, en moyenne', 2000),
	...named('reserve', 'Réserve', null),
	...portageConversions({ fees: 0.05, charges: 0.01, reserve: 0.04, netBeforeTax: 0.5, pasRate: 10 }, 500)
];
const SCOPE = scopeOf(NAMES, { net: 'net( ) a besoin d’un compte d’activité', autre: 'pas encore là' });
const withNames = (text: string, lenient = false) => {
	const r = evaluate(text, lenient, SCOPE);
	return 'value' in r ? r.value : r.error;
};

test('calculator: names stand for values of the app', () => {
	assert.equal(withNames('tjm × 20'), 10000);
	assert.equal(withNames('solde − 500'), 1000);
	assert.equal(withNames('TJM x 2'), 1000);
	assert.equal(withNames('depenses * 12'), 24000, 'accents are optional');
	assert.equal(withNames('Dépenses + 20 % de tjm'), 2100);
	assert.equal(withNames('5 M'), 5000000, 'the M suffix still reads as millions');
	assert.equal(named('reserve', 'Réserve', null).length, 0);
});

test('calculator: an unknown name is refused, silently while it is being typed', () => {
	assert.equal(withNames('loyer × 12'), 'Nom inconnu : « loyer »');
	assert.equal(withNames('tjm × lo', true), '');
	assert.equal(withNames('autre + 1'), 'pas encore là');
	assert.deepEqual(evaluate('tjm × 2'), { error: 'Nom inconnu : « tjm »' });
});

test('calculator: portage conversions', () => {
	assert.equal(withNames('net(10000)'), 4500);
	assert.equal(withNames('ca(4500)'), 10000);
	assert.equal(withNames('jours(405)'), 2, 'a day nets 500 × 0,9 × 0,5 × 0,9');
	assert.equal(withNames('net(tjm × 20) / 2'), 2250);
	assert.equal(withNames('net 100'), 'net( ) attend un nombre entre parenthèses');
	assert.equal(withNames('net(', true), '');
	assert.equal(withNames('net(1000', true), 450);
	assert.equal(hasOperation('net(1000)', SCOPE), true);
	assert.equal(hasOperation('tjm', SCOPE), false);
	assert.deepEqual(portageConversions(null, 500), []);
	assert.deepEqual(portageConversions({ fees: 0.05, charges: 0.01, reserve: 0.04, netBeforeTax: 0.5, pasRate: 10 }, undefined).map((n) => n.name), ['net', 'ca']);
	assert.equal(scopeOf([], { net: 'net( ) a besoin d’un compte d’activité' }).missing?.net, 'net( ) a besoin d’un compte d’activité');
});

test('calculator: the name at the caret and what is offered for it', () => {
	assert.deepEqual(wordAt('12 + so', 7), { start: 5, end: 7, word: 'so' });
	assert.deepEqual(wordAt('12 + solde × 2', 6), { start: 5, end: 10, word: 'solde' });
	assert.equal(wordAt('12 + ', 5), null);
	assert.equal(wordAt('12', 2), null);
	assert.deepEqual(completions(NAMES, 'so').map((n) => n.name), ['solde']);
	assert.deepEqual(completions(NAMES, 'DÉ').map((n) => n.name), ['dépenses', 'jours'], 'by name first, then by a word of the label');
	assert.deepEqual(completions(NAMES, 'tar').map((n) => n.name), ['tjm']);
	assert.equal(completions(NAMES, '').length, NAMES.length);
	assert.deepEqual(completions(NAMES, 'zzz'), []);
});

test('calculator: sum of a text selection', () => {
	const rows = '10 nov. 2026 Loyer −850,00 €\n12 nov. 2026 Courses −45,50 €\n28 nov. 2026 Paie 3 200,00 €';
	assert.deepEqual(selectionSum(rows), { count: 3, sum: 2304.5, average: 768.166666667 });
	assert.deepEqual(selectionSum('12 pommes, 8 poires'), { count: 2, sum: 20, average: 10 });
	assert.equal(selectionSum('Loyer −850,00 €'), null, 'one amount is not a sum');
	assert.equal(selectionSum('rien ici'), null);
	assert.deepEqual(selectionSum('1,2 k€ et 300 €'), { count: 2, sum: 1500, average: 750 });
});
