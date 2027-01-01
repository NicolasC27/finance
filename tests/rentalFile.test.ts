import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickRentalDocs, rentalReadme } from '../src/lib/rentalFile';

test('rental file: 3 latest payslips (corrected one wins), latest certificate, what is missing', () => {
	const pick = pickRentalDocs(['portage/2026-08/paie-1.pdf', 'portage/2026-09/paie-2.pdf', 'portage/2026-10/paie-987.pdf', 'portage/2026-10/paie-1012.pdf', 'portage/2026-07/paie-0.pdf', 'portage/2026-10/ndf-3.pdf'], [
		{ key: 'attestation|2026-10-05', kind: 'attestation', period: '2026-10-05', pdf: 'ameli/documents/a1.pdf' },
		{ key: 'attestation|2026-11-05', kind: 'attestation', period: '2026-11-05', pdf: 'ameli/documents/a2.pdf' }
	]);
	assert.deepEqual(pick.files, [
		{ vault: 'portage/2026-10/paie-1012.pdf', name: 'fiche-de-paie-2026-10.pdf' },
		{ vault: 'portage/2026-09/paie-2.pdf', name: 'fiche-de-paie-2026-09.pdf' },
		{ vault: 'portage/2026-08/paie-1.pdf', name: 'fiche-de-paie-2026-08.pdf' },
		{ vault: 'ameli/documents/a2.pdf', name: 'attestation-droits-ameli-2026-11-05.pdf' }
	]);
	assert.equal(pick.missing.length, 3);
	const lone = pickRentalDocs(['portage/2026-10/paie-1.pdf'], []);
	assert.match(lone.missing[0]!, /1 sur 3/);
	assert.match(rentalReadme(lone, '2026-11-05'), /^Dossier location préparé le 05\/11\/2026/);
});
