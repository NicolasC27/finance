import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxesText, declarationBoxes } from '../src/lib/taxBoxes';

const m = (month: string, taxable: number, withheld: number, projected = false) => ({ month, taxable, rate: 6, withheld, projected });

test('boxes of a finished year: salaries, withholding, home help; read values not marked', () => {
	const boxes = declarationBoxes({ year: 2026, past: true, months: [m('2026-08', 5000.4, 300), m('2026-09', 5000, 300)], before: { taxable: 20000, withheld: 1000, estimated: false, months: 7 }, benefits: { taxable: 0, withheld: 0, estimated: false }, portageTaxable: 10000, homeHelp: { cost: 1200, advance: 600, operations: 12 } });
	assert.deepEqual(boxes.map((b) => [b.box, b.value, b.estimated]), [['1AJ', 30000, false], ['8HV', 1600, false], ['7DB', 1200, false]]);
	assert.match(boxes[2]!.note, /avance immédiate/);
	assert.equal(boxesText(2026, boxes).split('\n')[1], '1AJ · Salaires (net imposable) : 30 000 €');
});

test('a year in progress or with projected months is ≈; benefits only when there are some', () => {
	const boxes = declarationBoxes({ year: 2026, past: false, months: [m('2026-11', 5000, 300), m('2026-12', 5000, 300, true)], before: { taxable: 0, withheld: 0, estimated: false, months: 0 }, benefits: { taxable: 4000, withheld: 0, estimated: true }, portageTaxable: 10000, homeHelp: { cost: 0, advance: 0, operations: 0 } });
	assert.deepEqual(boxes.map((b) => [b.box, b.estimated]), [['1AJ', true], ['1AP', true], ['8HV', true]]);
	assert.match(boxesText(2026, boxes), /≈ 10/);
});

const base = { year: 2026, past: true, months: [], before: { taxable: 0, withheld: 0, estimated: false, months: 0 }, benefits: { taxable: 0, withheld: 0, estimated: false }, portageTaxable: 0, homeHelp: { cost: 0, advance: 0, operations: 0 } };

test('crypto: 3AN for a net gain, 3BN for a loss, nothing when exempt; 8UU for the Kraken account since it exists', () => {
	assert.deepEqual(declarationBoxes({ ...base, crypto: { gain: 1234.6, exempt: false, disposals: 3 }, foreignSince: '2024-02-01' }).map((b) => [b.box, b.value, b.text]), [['3AN', 1235, undefined], ['8UU', 0, 'à cocher']]);
	assert.equal(declarationBoxes({ ...base, crypto: { gain: -80, exempt: false, disposals: 1 } })[0]!.box, '3BN');
	assert.deepEqual(declarationBoxes({ ...base, crypto: { gain: 40, exempt: true, disposals: 1 }, foreignSince: '2027-01-02' }), []);
	assert.match(boxesText(2026, declarationBoxes({ ...base, foreignSince: '2025-05-01' })), /8UU · Compte détenu à l’étranger : à cocher/);
});

test('PER payments typed on the page: box 6NS, none without a payment', () => {
	const base = { year: 2026, past: true, months: [], before: { taxable: 30000, withheld: 1500, estimated: false, months: 12 }, benefits: { taxable: 0, withheld: 0, estimated: false }, portageTaxable: 0, homeHelp: { cost: 0, advance: 0, operations: 0 } };
	assert.deepEqual(declarationBoxes({ ...base, retirementPayments: 2500 }).filter((b) => b.box === '6NS').map((b) => [b.value, b.estimated]), [[2500, false]]);
	assert.equal(declarationBoxes(base).some((b) => b.box === '6NS'), false);
});
