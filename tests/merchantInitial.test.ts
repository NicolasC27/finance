import { test } from 'node:test';
import assert from 'node:assert/strict';
import { merchantInitial } from '../src/lib/merchant';

/** Initial drawn on the mark of a merchant without a logo (#223). */

test('merchantInitial takes the first letter, accents removed, upper case', () => {
	assert.equal(merchantInitial('Lyon LIDL'), 'L');
	assert.equal(merchantInitial('Échéance · PRET AUTO'), 'E');
	assert.equal(merchantInitial('élan sport'), 'E');
	assert.equal(merchantInitial('  · 12 rue des Lilas'), '1');
	assert.equal(merchantInitial('Ørsted'), 'Ø');
});

test('merchantInitial answers « ? » when the label has no letter or digit', () => {
	assert.equal(merchantInitial(''), '?');
	assert.equal(merchantInitial(' · — '), '?');
});
