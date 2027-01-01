import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EMPTY_CRA_IDENTITY, EMPTY_CRA_MONTH, absencesText, craBody, craFileName, monthDays, paintHalves, parseAbsences, readCraRequest, workableCount, workedCount, workedHalves, type CraMonth } from '../src/lib/cra.ts';

const NOV = '2026-11';
const off = (text: string, month = NOV): CraMonth => ({ ...EMPTY_CRA_MONTH, off: parseAbsences(text, month).off });

test('a month counts its weekdays without the public holidays', () => {
	assert.equal(workableCount(NOV), 20);
	assert.equal(workableCount('2026-12'), 22);
	const days = monthDays(NOV);
	assert.equal(days[10]!.holiday, true);
	assert.equal(days[6]!.weekend, true);
	assert.equal(days[1]!.weekday, 1);
});

test('an untouched month is fully worked', () => {
	assert.equal(workedCount(NOV, EMPTY_CRA_MONTH), 20);
	assert.equal(workedHalves(NOV, EMPTY_CRA_MONTH).has('11m'), false);
	assert.equal(workedHalves(NOV, EMPTY_CRA_MONTH).has('7m'), false);
});

test('painting removes and restores half days', () => {
	const removed = paintHalves(NOV, EMPTY_CRA_MONTH, ['2m', '2a', '3a'], false);
	assert.equal(workedCount(NOV, removed), 18.5);
	assert.equal(workedCount(NOV, paintHalves(NOV, removed, ['2m', '2a', '3a'], true)), 20);
});

test('weekends and holidays stay out until they are billable', () => {
	assert.equal(workedCount(NOV, paintHalves(NOV, EMPTY_CRA_MONTH, ['7m', '11m'], true)), 20);
	const billable = paintHalves(NOV, { ...EMPTY_CRA_MONTH, weekends: true }, ['7m', '7a', '11m'], true);
	assert.equal(workedCount(NOV, billable), 21.5);
	assert.equal(workedCount(NOV, { ...billable, weekends: false }), 20);
});

test('absences are read as days, ranges and half days', () => {
	assert.equal(workedCount(NOV, off('12 13 24a 27-31')), 15.5);
	assert.deepEqual(parseAbsences('24m', NOV).off, ['24m']);
	assert.deepEqual(parseAbsences('24a', NOV).off, ['24a']);
});

test('absences are read in plain French', () => {
	assert.equal(workedCount(NOV, off('du 16 au 20')), 15);
	assert.equal(workedCount(NOV, off('16 au 18')), 17);
	assert.equal(workedCount(NOV, off('tous les vendredis')), 16);
	assert.deepEqual(parseAbsences('24 matin', NOV).off, ['24m']);
	assert.deepEqual(parseAbsences('24 après-midi', NOV).off, ['24a']);
	assert.equal(workedCount(NOV, off('vendredis matin')), 18);
	assert.equal(workedCount(NOV, off('sauf le 12 et le 13')), 18);
});

test('an unknown entry is reported, weekends and holidays are ignored', () => {
	assert.deepEqual(parseAbsences('12 toto 40', NOV).unknown, ['toto', '40']);
	assert.deepEqual(parseAbsences('7 11', NOV), { off: [], unknown: [] });
	assert.deepEqual(parseAbsences('20-12', NOV).unknown, ['20-12']);
});

test('the text form joins days across a weekend and reads back the same', () => {
	const data = off('12 13 24a 27-30');
	assert.equal(absencesText(NOV, data), '12-13 24a 27-30');
	assert.deepEqual(new Set(parseAbsences(absencesText(NOV, data), NOV).off), new Set(data.off));
	assert.equal(absencesText(NOV, off('10 12')), '10-12');
	assert.equal(absencesText(NOV, EMPTY_CRA_MONTH), '');
});

const doc = { month: NOV, data: off('5a'), date: '2026-11-09', identity: EMPTY_CRA_IDENTITY, signature: '' };

test('the document lists the weeks, the totals and the holiday', () => {
	const html = craBody(doc);
	assert.match(html, /Compte rendu d'activité novembre 2026/);
	assert.match(html, /Lundi 2 Nov\./);
	assert.match(html, /<span>20 jours<\/span>/);
	assert.match(html, /<span>19\.5 jours<\/span>/);
	assert.match(html, /class="day holiday">Mercredi 11 Nov\./);
	assert.doesNotMatch(html, /Samedi/);
	assert.equal(html.match(/class="cell on"/g)?.length, 39);
});

test('weekends appear in the document once they are billable', () => {
	assert.match(craBody({ ...doc, data: { ...EMPTY_CRA_MONTH, weekends: true } }), /Samedi 7 Nov\./);
});

test('every user text is escaped in the document', () => {
	const html = craBody({ ...doc, identity: { ...EMPTY_CRA_IDENTITY, name: '<script>x</script>', contactEmail: '"a"@b' }, signature: 'data:image/png;base64,AA"><img' });
	assert.doesNotMatch(html, /<script>/);
	assert.match(html, /&lt;script&gt;/);
	assert.doesNotMatch(html, /AA"><img/);
});

test('the file name follows the month and the initials', () => {
	assert.equal(craFileName(NOV, 'N.C'), 'CRA-11-2026-NC');
	assert.equal(craFileName(NOV, ''), 'CRA-11-2026');
});

test('the server only accepts a well-formed request', () => {
	const ok = { month: NOV, date: '2026-11-09', data: EMPTY_CRA_MONTH, identity: EMPTY_CRA_IDENTITY };
	assert.ok(readCraRequest(ok));
	assert.equal(readCraRequest({ ...ok, month: '2026-13' }), null);
	assert.equal(readCraRequest({ ...ok, date: 'x' }), null);
	assert.equal(readCraRequest({ ...ok, data: { off: ['<b>'], extra: [], weekends: false } }), null);
	assert.equal(readCraRequest({ ...ok, identity: { ...EMPTY_CRA_IDENTITY, name: 'x'.repeat(201) } }), null);
	assert.equal(readCraRequest({ ...ok, identity: null }), null);
});
