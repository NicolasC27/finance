import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFlag, flagReport, isFlagged } from '../src/lib/readFlags';

test('flags: added once, found again, reported by document', () => {
	const f = { doc: 'Fiche de paie · Octobre 2026', label: 'Net payé', value: '1,00 €', day: '2026-11-05' };
	const list = addFlag(addFlag([], f), f);
	assert.equal(list.length, 1);
	assert.equal(isFlagged(list, f.doc, 'Net payé', '1,00 €'), true);
	assert.equal(isFlagged(list, f.doc, 'Brut', '1,00 €'), false);
	assert.equal(flagReport(addFlag(list, { ...f, label: 'Brut', value: '2,00 €' })), 'Fiche de paie · Octobre 2026\n  - Net payé : lu « 1,00 € » (signalé le 2026-11-05)\n  - Brut : lu « 2,00 € » (signalé le 2026-11-05)');
});
