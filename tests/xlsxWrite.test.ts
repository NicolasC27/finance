import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { buildCsv, buildXlsx, excelDay } from '../src/lib/xlsxWrite';
import { parseXlsx } from '../src/lib/xlsxCore';

test('xlsx: a valid package with inline text, days and euros, read back by the app’s own reader', async () => {
	const bytes = buildXlsx([{ name: 'Opérations', rows: [['Date', 'Libellé', 'Montant'], [{ day: '2026-11-05' }, 'Café <&> "test"', { eur: -3.5 }]] }, { name: 'Opérations', rows: [['x']] }]);
	const files = unzipSync(bytes);
	assert.ok(files['xl/workbook.xml'] && files['xl/styles.xml'] && files['xl/worksheets/sheet2.xml']);
	assert.match(strFromU8(files['xl/workbook.xml']!), /name="Opérations 2"/);
	const sheet = strFromU8(files['xl/worksheets/sheet1.xml']!);
	assert.match(sheet, /<c r="A2" s="2"><v>46331<\/v><\/c>/);
	assert.match(sheet, /Café &lt;&amp;&gt; &quot;test&quot;/);
	assert.match(sheet, /<c r="C2" s="3"><v>-3.5<\/v><\/c>/);
	assert.equal(excelDay('1900-03-01'), 61);
	const rows = await parseXlsx(new Uint8Array(bytes).buffer);
	assert.ok(JSON.stringify(rows).includes('Libellé'));
});

test('csv for French Excel: BOM, semicolons, decimal comma, quoted text', () => {
	const csv = buildCsv([['Date', 'Libellé', 'Montant'], [{ day: '2026-11-05' }, 'A; "B"', { eur: -3.5 }]]);
	assert.equal(csv, '﻿Date;Libellé;Montant\r\n05/11/2026;"A; ""B""";-3,50\r\n');
});

test('csv: text that Excel would run as a formula is kept as text', () => {
	const csv = buildCsv([['=HYPERLINK("x")', '+33 6', '@SUM(A1)', '-2+3', 'normal']]);
	assert.equal(csv, '﻿"\'=HYPERLINK(""x"")";\'+33 6;\'@SUM(A1);\'-2+3;normal\r\n');
});
