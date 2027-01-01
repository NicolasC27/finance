import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PdfLine } from '../src/lib/pdfNatixis';
import { emptyPortage, isKnownDocument, parseExpenseReport, portageDocumentType, readPortageDocument } from '../src/lib/portage';

/** The expense report as the InfoPortage portal prints it (#244), and documents the tab already holds (fake figures and names). */

let y = 800;
const line = (...cells: [number, string][]): PdfLine => ({ y: (y -= 12), items: cells.map(([x, str]) => ({ x, str })), text: cells.map(([, s]) => s).join(' ') });
const detail = (n: number, date: string, nature: string, comment: string, amount: string): PdfLine[] => [
	line([28, 'Note de frais #1234 - Septembre 2026 - déclarée le 29/09/2026']),
	line([336, `Dépense #${n}`], [631, 'Date de la dépense']),
	line([631, date]),
	line([336, nature]),
	line([337, 'Commentaires']),
	...(comment ? [line([337, comment])] : []),
	line([337, 'Fournisseur'], [558, 'Source']),
	line([347, 'Type de frais : Frais de']),
	line([347, 'fonctionnement -']),
	line([386, 'Dépensé'], [487, amount], [622, 'Total'], [720, '0,00 €'])
];
const PAGES: PdfLine[][] = [
	[
		line([28, 'Note de Frais n°1234']),
		line([28, 'Septembre 2026']),
		line([56, 'Déclarant'], [209, 'Établissement'], [362, 'Date de déclaration']),
		line([56, 'DUPONT Jean'], [209, 'InfoPortage'], [362, '29/09/2026 10:16:08']),
		line([35, '#'], [158, 'Date'], [280, 'Nature'], [452, 'Récupérable'], [594, 'Dépensé'], [724, 'Retenu']),
		line([35, '1'], [158, '03/09/2026'], [280, 'Logiciel informatique sup.'], [487, '0,00 €'], [600, '50,00 €'], [721, '50,00 €']),
		line([280, '100€']),
		line([35, '2'], [158, '14/09/2026'], [280, 'Télétravail'], [487, '0,00 €'], [600, '20,00 €'], [721, '20,00 €']),
		line([369, 'total'], [481, '0,00 €'], [599, '70,00 €'], [721, '70,00 €'])
	],
	detail(1, '03/09/2026', 'Logiciel informatique sup. 100€', 'Abonnement', '50,00 €'),
	detail(2, '14/09/2026', 'Télétravail', '', '20,00 €')
];

test('portal expense report: number, month and declaration date from the page header, lines from the summary, comment and type from each expense page', () => {
	assert.equal(portageDocumentType(PAGES), 'ndf');
	assert.deepEqual(parseExpenseReport(PAGES), {
		numero: '1234',
		mois: '2026-09',
		declareeLe: '2026-09-29',
		total: 70,
		lignes: [
			{ id: '1234-1', n: 1, date: '2026-09-03', nature: 'Logiciel informatique sup. 100€', type: 'Frais de fonctionnement', montant: 50, commentaire: 'Abonnement' },
			{ id: '1234-2', n: 2, date: '2026-09-14', nature: 'Télétravail', type: 'Frais de fonctionnement', montant: 20 }
		]
	});
});

test('a fetched document the tab already holds is left alone: same payslip month, same report number, statement no newer', () => {
	const doc = readPortageDocument(PAGES);
	assert.ok(!('error' in doc));
	const data = { ...emptyPortage(), notes: [{ numero: '1234', mois: '2026-09', total: 70, lignes: [] }], paies: [{ mois: '2026-10', rembFrais: 0, netPaye: 1000 }], compte: { periode: '2026-10', mois: [] } };
	assert.equal(isKnownDocument(data, doc), true);
	assert.equal(isKnownDocument(emptyPortage(), doc), false);
	assert.equal(isKnownDocument(data, { type: 'paie', v: { mois: '2026-10', rembFrais: 0, netPaye: 1 } }), true);
	assert.equal(isKnownDocument(data, { type: 'paie', v: { mois: '2026-11', rembFrais: 0, netPaye: 1 } }), false);
	assert.equal(isKnownDocument(data, { type: 'compte', v: { periode: '2026-10', mois: [] } }), true);
	assert.equal(isKnownDocument(data, { type: 'compte', v: { periode: '2026-11', mois: [] } }), false);
});
