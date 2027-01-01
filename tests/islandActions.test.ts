import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_PRESS, KNOB_CAP_MAX, KNOB_FLOOR_MAX, KNOB_MIN, canPay, decodeDrag, encodeDrag, knobMax, knobValue, paidEntry, pressDown, pressMove, pressTick, pressUp, resolveDrop, targetAt } from '../src/lib/islandActions';
import type { ScheduleItem } from '../src/lib/schedule';
import type { Transaction } from '../src/lib/types';

/** Island actions of the « Carte » plane (#232): drag payload, long press, drop targets, knob, « Payé ». */

test('a drop resolves to the new category, or to nothing when the operation is already there', () => {
	assert.equal(resolveDrop('autre', 'alimentation'), 'alimentation');
	assert.equal(resolveDrop('alimentation', 'alimentation'), null);
});

test('the drag payload survives the browser round trip and rejects foreign data', () => {
	const payload = { key: '2026-10-03|LIDL|-63.23', categoryId: 'autre' as const, label: 'Lyon LIDL' };
	assert.deepEqual(decodeDrag(encodeDrag(payload)), payload);
	assert.equal(decodeDrag('text/plain junk'), null);
	assert.equal(decodeDrag('{"foo":1}'), null);
	assert.equal(decodeDrag(null), null);
});

test('a long press lifts the row, a slide before the hold time scrolls instead', () => {
	let s = pressDown(100, 100, 0);
	assert.equal(s.phase, 'pressing');
	s = pressMove(s, 103, 102, 100);
	assert.equal(s.phase, 'pressing', 'within the slop the press goes on');
	assert.equal(pressMove(s, 130, 100, 200).phase, 'idle', 'a slide before the hold time is a scroll');
	s = pressTick(s, 350);
	assert.equal(s.phase, 'dragging', 'the hold time reached without a move lifts the row');
	s = pressMove(s, 300, 240, 400);
	assert.deepEqual([s.phase, s.x, s.y], ['dragging', 300, 240]);
	assert.equal(pressUp(), IDLE_PRESS);
	assert.equal(pressMove(IDLE_PRESS, 1, 1, 1), IDLE_PRESS);
	const late = pressMove(pressDown(0, 0, 0), 40, 0, 500);
	assert.equal(late.phase, 'dragging', 'a move after the hold time drags from where the finger is');
});

test('the drop target is the row under the finger, the last registered when two overlap', () => {
	const targets = [
		{ id: 'alimentation', rect: { left: 0, top: 0, right: 100, bottom: 20 } },
		{ id: 'loisirs', rect: { left: 0, top: 20, right: 100, bottom: 40 } },
		{ id: 'transport', rect: { left: 50, top: 10, right: 100, bottom: 30 } }
	];
	assert.equal(targetAt(targets, 10, 10), 'alimentation');
	assert.equal(targetAt(targets, 10, 30), 'loisirs');
	assert.equal(targetAt(targets, 80, 15), 'transport');
	assert.equal(targetAt(targets, 150, 15), null);
	assert.equal(targetAt([], 0, 0), null);
});

test('the knob track grows with the envelope and the spending, within its bounds', () => {
	assert.equal(knobMax(0, 0), KNOB_FLOOR_MAX);
	assert.equal(knobMax(100, 50), KNOB_FLOOR_MAX);
	assert.equal(knobMax(650, 63), 850, '1.3 × 650 rounded up to 50');
	assert.equal(knobMax(200, 700), 950, 'spending past the budget widens the track');
	assert.equal(knobMax(9000, 0), KNOB_CAP_MAX);
});

test('the knob value sits on the step and never deletes the envelope', () => {
	assert.equal(knobValue(0.5, 850), 430);
	assert.equal(knobValue(-1, 850), KNOB_MIN);
	assert.equal(knobValue(0, 850), KNOB_MIN, 'the left edge keeps the smallest budget');
	assert.equal(knobValue(2, 850), 850);
	assert.equal(knobValue(0.333, 1000), 330);
});

const debit = (over: Partial<ScheduleItem> = {}): ScheduleItem => ({ id: 'debit:edf:2026-11-05', date: '2026-11-05', kind: 'debit', label: 'EDF', amount: 78, href: '/echeancier', series: 'debit:edf', categoryId: 'energie', ...over }) as ScheduleItem;

test('only an expected direct debit can be marked paid', () => {
	assert.ok(canPay(debit()));
	assert.ok(!canPay(debit({ done: true })), 'already on the statements');
	assert.ok(!canPay(debit({ amount: undefined })), 'no expected amount');
	assert.ok(!canPay(debit({ series: 'loan:pret:2026-11-05' })), 'a loan instalment is not paid by hand');
	assert.ok(!canPay(debit({ series: undefined })));
});

test('the paid entry takes the words and the account of the latest operation, the expected amount, today', () => {
	const latest: Transaction = {
		transaction_amount: { amount: '76.40', currency: 'EUR' },
		booking_date: '2026-10-05',
		value_date: '2026-10-05',
		remittance_information: ['PRLV SEPA EDF CLIENTS PARTICULIERS', 'REF 123'],
		credit_debit_indicator: 'DBIT',
		account: 'cm-00012345678'
	};
	const entry = paidEntry(debit(), latest, '2026-11-02', 'cm')!;
	assert.deepEqual(entry.remittance_information, latest.remittance_information);
	assert.notEqual(entry.remittance_information, latest.remittance_information, 'a copy, not the same array');
	assert.equal(entry.transaction_amount.amount, '78.00');
	assert.equal(entry.credit_debit_indicator, 'DBIT');
	assert.equal(entry.booking_date, '2026-11-02');
	assert.equal(entry.account, 'cm-00012345678');
	assert.equal(entry.source, 'manual');
	const bare = paidEntry(debit(), undefined, '2026-11-02', 'cm')!;
	assert.deepEqual(bare.remittance_information, ['EDF'], 'the deadline name without any operation');
	assert.equal(bare.account, 'cm');
	assert.equal(paidEntry(debit({ amount: undefined }), latest, '2026-11-02', 'cm'), null);
});
