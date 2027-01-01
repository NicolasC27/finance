import { test } from 'node:test';
import assert from 'node:assert/strict';
import { breakdownLines, withBreakdown } from '../src/lib/breakdown';

const eur = (n: number) => `${n.toFixed(2)} €`;

test('breakdown: largest first, the rest summed, zeros left out', () => {
	const parts = [
		{ label: 'Loisirs', amount: 245.49 },
		{ label: 'Logement', amount: 1095 },
		{ label: 'Vacances', amount: 0 },
		{ label: 'Santé', amount: 87.8 },
		{ label: 'Transport', amount: 10 },
		{ label: 'Autre', amount: 5 }
	];
	assert.deepEqual(breakdownLines(parts, 2, eur), ['Logement · 1095.00 €', 'Loisirs · 245.49 €', '3 autres · 102.80 €']);
	assert.deepEqual(breakdownLines(parts.slice(0, 3), 2, eur), ['Logement · 1095.00 €', 'Loisirs · 245.49 €']);
	assert.equal(withBreakdown('Dépensé', [{ label: 'A', amount: 1 }], 6, eur), 'Dépensé\nA · 1.00 €');
});
