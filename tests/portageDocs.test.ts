import { test } from 'node:test';
import assert from 'node:assert/strict';
import { documentRows } from '../src/lib/portageDocs';
import { emptyPortage, type PortageData } from '../src/lib/portage';

test('documents by pay month, newest first, with what the app read; unread ones have no headline', () => {
	const data: PortageData = {
		...emptyPortage(),
		paies: [{ mois: '2026-10', brut: 1000, rembFrais: 50, netPaye: 800, pas: { taux: 7.5, montant: 60 } }],
		compte: { periode: '2026-10', mois: [{ mois: '2026-10', ca: 2000, jours: 20 }] },
		notes: [{ numero: 'NDF-1', mois: '2026-09', total: 120, lignes: [] }, { numero: 'lucca:9', mois: '2026-10', total: 5, lignes: [] }]
	};
	const rows = documentRows(['portage/2026-09/paie-1.pdf', 'portage/2026-10/paie-2.pdf', 'portage/2026-10/compte-3.pdf', 'portage/2026-10/ndf-4.pdf', 'swile/x.pdf'], data);
	assert.deepEqual(rows.map((r) => r.month), ['2026-10', '2026-09']);
	const oct = rows[0]!.cells;
	assert.deepEqual(oct.paie!.headline, { label: 'Net payé', value: 800 });
	assert.deepEqual(oct.paie!.facts.find((f) => f.label === 'Taux du PAS'), { label: 'Taux du PAS', value: 7.5, unit: '%' });
	assert.deepEqual(oct.compte!.headline, { label: 'Chiffre d’affaires', value: 2000 });
	assert.deepEqual(oct.ndf!.headline, { label: 'Total', value: 120 });
	assert.equal(rows[1]!.cells.paie!.headline, null);
	assert.equal(rows[1]!.cells.compte, undefined);
});

test('a corrected document with a longer id wins; no expense report of another month is shown', () => {
	const rows = documentRows(['portage/2026-10/paie-987.pdf', 'portage/2026-10/paie-1012.pdf', 'portage/2026-10/ndf-5.pdf'], { ...emptyPortage(), notes: [{ numero: 'NDF-10', mois: '2026-10', total: 9, lignes: [] }] });
	assert.equal(rows[0]!.cells.paie!.name, 'portage/2026-10/paie-1012.pdf');
	assert.equal(rows[0]!.cells.ndf!.headline, null);
});
