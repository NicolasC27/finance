import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pfuRate } from '../src/lib/cryptoTax';
import { TAX_RULES } from '../src/lib/incomeTaxRules';
import { staleFigures, type FigureTables } from '../src/lib/yearlyFigures';

const TABLES: FigureTables = {
	flatTax: { 2026: 0.314 },
	ceiling: { 2026: 48_060 },
	incomeTax: { 2025: TAX_RULES[2025]!, 2026: { ...TAX_RULES[2026]!, provisional: true } },
	usurySince: '2026-10-01',
	livretASince: '2026-08-01'
};
const files = (today: string) => staleFigures(today, TABLES).map((s) => s.file.replace('src/lib/', ''));

test('every official figure of the code is current today (update the file named in the failure)', () => {
	const now = new Date();
	const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
	assert.deepEqual(staleFigures(today), []);
});

test('staleFigures: nothing in December, the yearly ones on 1 January, the others after their delay', () => {
	assert.deepEqual(files('2026-12-31'), []);
	assert.deepEqual(files('2027-01-01'), ['cryptoTax.ts', 'savingsPlan.ts']);
	assert.deepEqual(files('2027-01-16'), ['cryptoTax.ts', 'savingsPlan.ts', 'incomeTaxRules.ts', 'lendingRules.ts']);
	assert.deepEqual(files('2027-02-16').at(-1), 'inflation.ts');
});

test('pfuRate: a year missing from the table keeps the last known rate', () => {
	assert.equal(pfuRate(2027), 0.314);
	assert.equal(pfuRate(2040), 0.314);
	assert.equal(pfuRate(2019), 0.3);
});
