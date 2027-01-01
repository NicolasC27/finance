import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { edate, livingWorkbook, type LivingOp } from '../src/lib/livingWorkbook';
import { buildCsv, buildXlsx, excelDay, type RichCell } from '../src/lib/xlsxWrite';

const op = (date: string | null, amount: number, category: string, label = category, budget = true): LivingOp => ({ date, valueDate: null, label, amount, category, subcategory: null, account: 'cm', source: 'cm-csv', note: null, checked: false, budget });

const ops: LivingOp[] = [
	op('2026-11-01', 2500, 'Revenus', 'SALAIRE'),
	op('2026-11-02', -120.4, 'Alimentation', 'CARREFOUR'),
	op('2026-11-03', -930, 'Logement', 'LOYER'),
	op('2026-11-03', -500, 'Épargne & transferts', 'VIR LIVRET'),
	op('2026-11-04', -40, 'Loisirs', 'CINEMA'),
	op('2026-11-04', -300, 'Autre', 'VIR INTERNE', false),
	op('2026-11-04', 15, 'Alimentation', 'REMBOURSEMENT'),
	op('2026-10-01', 2400, 'Revenus', 'SALAIRE'),
	op('2026-10-05', -200, 'Alimentation', 'MARCHE'),
	op('2026-10-06', -930, 'Logement', 'LOYER'),
	op(null, -9.99, 'Abonnements', 'NETFLIX')
];

const wb = () =>
	livingWorkbook({
		now: new Date(2026, 10, 5, 12),
		ops,
		expenseCategories: ['Alimentation', 'Logement', 'Énergie', 'Loisirs', 'Abonnements', 'Autre'],
		budgets: { Alimentation: 400, Logement: 930 },
		incomeLabel: 'Revenus',
		transferLabel: 'Épargne & transferts',
		payslips: [['Mois', 'Brut', 'Net avant impôt', 'Impôt (PAS)', 'Taux PAS (%)', 'Remboursement de frais', 'Net payé'], ['2026-10', { eur: 3000 }, { eur: 2400 }, { eur: 150 }, 6.1, { eur: 0 }, { eur: 2250 }]],
		expenses: [['Note', 'Mois', 'Date', 'Nature', 'Montant']],
		health: null
	});

const cell = (rows: unknown[][], ref: string) => {
	const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
	const col = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
	return rows[Number(m[2]) - 1]?.[col] as RichCell;
};

test('dashboard: tiles are formulas over the named ranges, cached like the app counts', () => {
	const { sheets, names } = wb();
	const dash = sheets[0];
	assert.equal(dash.name, 'Tableau de bord');
	assert.deepEqual(names.map((n) => n.name), ['op_date', 'op_libelle', 'op_montant', 'op_cat', 'op_budget']);
	assert.equal(cell(dash.rows, 'C4').v, excelDay('2026-11-01'));
	const rev = cell(dash.rows, 'B7');
	assert.match(rev.f!, /^SUMIFS\(op_montant,op_cat,"Revenus",op_date,">="&\$C\$4,op_date,"<"&EDATE\(\$C\$4,1\),op_budget,"<>non"\)$/);
	assert.equal(rev.v, 2500);
	assert.equal(cell(dash.rows, 'C7').v, 120.4 + 930 + 40 - 15, 'transfers and off-budget rows left out, refund deducted, pending left out');
	assert.equal(cell(dash.rows, 'D7').v, 2500 - 1075.4);
	assert.equal(cell(dash.rows, 'B8').v, 2400, 'average over the one month of data before');
	assert.equal(cell(dash.rows, 'G8').v, 'au jour 5 sur 30');
	assert.deepEqual(dash.validations, [{ sqref: 'C4', list: 'Listes!$A$2:$A$3' }]);
	assert.equal(dash.charts?.length, 2);
});

test('dashboard: category table, budget left and the top spends', () => {
	const dash = wb().sheets[0];
	assert.equal(cell(dash.rows, 'B12'), 'Alimentation' as unknown as RichCell);
	assert.equal(cell(dash.rows, 'C12').v, 105.4);
	assert.equal(cell(dash.rows, 'D12').v, 200);
	assert.equal(cell(dash.rows, 'G12').v, 294.6);
	assert.equal(cell(dash.rows, 'F14').s, 'inputEur', 'no budget: an empty yellow cell to fill');
	assert.deepEqual(dash.rows.slice(11, 15).map((r) => r[1]), ['Alimentation', 'Logement', 'Loisirs', 'Abonnements'], 'a category seen only off budget and without budget is left out');
	const total = dash.rows.findIndex((r) => (r[1] as RichCell)?.v === 'Total') + 1;
	assert.equal(cell(dash.rows, `G${total}`).v, 294.6);
	const top = total + 4;
	assert.equal(cell(dash.rows, `C${top}`).v, 'LOYER');
	assert.equal(cell(dash.rows, `I${top}`).v, 930);
	assert.equal(cell(dash.rows, `C${top + 1}`).v, 'CARREFOUR');
	assert.ok(cell(dash.rows, `Z${top}`).array);
	assert.equal(cell(dash.rows, `C${top + 3}`).v, '', 'only three spends this month');
});

test('months sheet, simulator and SUBTOTAL totals', () => {
	const { sheets } = wb();
	const months = sheets.find((s) => s.name === 'Par mois')!;
	assert.equal(months.rows[0].length, 1 + 2 + 2);
	assert.equal(cell(months.rows, 'C2').v, 2500);
	assert.equal(cell(months.rows, 'B3').v, 1130);
	const sim = sheets.find((s) => s.name === 'Simulateur')!;
	assert.equal(cell(sim.rows, 'C6').v, 200);
	const paies = sheets.find((s) => s.name === 'Paies')!;
	assert.equal(cell(paies.rows, 'G3').f, 'SUBTOTAL(109,G2:G2)');
	assert.equal(paies.filterRef, 'A1:G2');
	assert.ok(sheets.find((s) => s.name === 'Listes')!.hidden);
	assert.equal(edate(new Date(2026, 0, 31), 1), excelDay('2026-02-28'));
});

test('xlsx package: names, recalculation, charts, validation and cached results', () => {
	const { sheets, names } = wb();
	const files = unzipSync(buildXlsx(sheets, { names, recalc: true }));
	const wbXml = strFromU8(files['xl/workbook.xml']!);
	assert.match(wbXml, /<definedName name="op_montant">'Opérations'!\$D\$2:\$D\$5012<\/definedName>/);
	assert.match(wbXml, /fullCalcOnLoad="1"/);
	assert.match(wbXml, /name="Listes" sheetId="\d+" state="hidden"/);
	assert.ok(files['xl/charts/chart1.xml'] && files['xl/charts/chart2.xml'] && files['xl/drawings/drawing1.xml']);
	assert.match(strFromU8(files['[Content_Types].xml']!), /drawingml\.chart\+xml/);
	const dash = strFromU8(files['xl/worksheets/sheet1.xml']!);
	assert.match(dash, /<c r="B7" s="\d+"><f>SUMIFS\(op_montant,op_cat,&quot;Revenus&quot;.*?<\/f><v>2500<\/v><\/c>/);
	assert.match(dash, /<f t="array" ref="Z\d+">IFERROR\(SMALL\(IF\(/);
	assert.match(dash, /<dataValidation type="list"[^>]*sqref="C4"><formula1>Listes!\$A\$2:\$A\$3<\/formula1>/);
	assert.match(dash, /<drawing r:id="rId1"\/><\/worksheet>$/);
	assert.match(strFromU8(files['xl/worksheets/_rels/sheet1.xml.rels']!), /drawings\/drawing1\.xml/);
});

test('csv keeps the cached result of a formula cell', () => {
	assert.equal(buildCsv([[{ f: 'A1*2', v: 4.5 }, { f: 'X', v: 'ok' }]]), '﻿4,5;ok\r\n');
});
