import { test } from 'node:test';
import assert from 'node:assert/strict';
import { docKind, fetchWindowMonth, missingKinds, parsePayslipTab, pendingImports, readVaultName, vaultName } from '../src/lib/infoportageDocs';

/** InfoPortage documents (#244): the payslips tab read into pay months, vault names, the check window (fake ids and names). */

const cell = (text: string) => `<td onclick="clickLine(this.parentNode)"><div class="vscell" >${text}</div></td>`;
const doc = (pid: number, eid: number, file: string) =>
	`<tr><td nowrap><a title="${file}"  target="_blank"  href="../..//common/attachements_viewer/index.php?pid=${pid}&eid=${eid}&dkey=aa11&amp;dtype=USER_HR_PAYSLIP_ATTACHEMENT&skey=bb22"><span><i class="fas fa-file-pdf"></i></span> ${file.slice(0, 26)}...</a></td></tr>`;
const row = (month: string, pid: number, docs: [number, string][]) =>
	`<tr id="row_${pid}"><td><label for="payfil_${pid}"></label></td>${cell(month)}${cell('InfoPortage')}${cell('DUPONT Jean')}${cell('02/11/2026 à 08:58:54')}${cell(`<table class="uidocs">${docs.map(([eid, f]) => doc(pid, eid, f)).join('')}</table>`)}</tr>`;
const TAB = `<span id="grid_PayslipGrid"><table class="gridtable"><tr><td>Mois</td><td>Entité</td><td>Ajouté par</td><td>Ajouté le</td><td>Bulletins</td></tr>
${row('octobre 2026', 300, [[901, '001_Fiche de paie - DUPONT Jean 2026-10.pdf'], [902, '001_Compte activite - DUPONT Jean.pdf'], [903, '001_NDF-InfoPortage-1234-DUPONT.pdf']])}
${row('septembre 2026', 200, [[801, '001_Fiche de paie - DUPONT Jean 2026-09.pdf'], [802, '001_Compte activite - DUPONT Jean.pdf'], [803, '001_Attestation.pdf']])}
${row('août 2026', 100, [[701, '001_Fiche de paie - DUPONT Jean 2026-08.pdf']])}
</table></span>`;
const PAGE = 'https://infoportage.vsportage.com/o_hr/myinfos/';

test('payslips tab: one pay month per row with its payslip, activity statement and expense report; other attachments left out', () => {
	const rows = parsePayslipTab(TAB, PAGE);
	assert.deepEqual(
		rows.map((r) => [r.month, r.docs.map((d) => `${d.kind}-${d.eid}`)]),
		[
			['2026-10', ['paie-901', 'compte-902', 'ndf-903']],
			['2026-09', ['paie-801', 'compte-802']],
			['2026-08', ['paie-701']]
		]
	);
	assert.equal(rows[0]!.docs[0]!.url, 'https://infoportage.vsportage.com//common/attachements_viewer/index.php?pid=300&eid=901&dkey=aa11&dtype=USER_HR_PAYSLIP_ATTACHEMENT&skey=bb22');
	assert.equal(rows[0]!.docs[2]!.label, '001_NDF-InfoPortage-1234-DUPONT.pdf');
	assert.deepEqual(parsePayslipTab('<p>Aucun bulletin</p>', PAGE), []);
	assert.equal(docKind('Bulletin de salaire'), 'paie');
	assert.equal(docKind('Compte d’activité'), 'compte');
	assert.equal(docKind('Note de frais 12'), 'ndf');
	assert.equal(docKind('Attestation'), null);
});

test('vault names: one per attachment, read back; missing kinds of a month; pending imports oldest first', () => {
	const names = [vaultName('2026-10', { kind: 'paie', eid: '901' }), vaultName('2026-10', { kind: 'compte', eid: '902' }), vaultName('2026-09', { kind: 'paie', eid: '801' }), 'vehicules/facture.pdf'];
	assert.equal(names[0], 'portage/2026-10/paie-901.pdf');
	assert.deepEqual(readVaultName(names[1]!), { month: '2026-10', kind: 'compte', eid: '902' });
	assert.equal(readVaultName('portage/../x.pdf'), null);
	assert.deepEqual(missingKinds(names, '2026-10'), ['ndf']);
	assert.deepEqual(missingKinds(names, '2026-11'), ['paie', 'compte', 'ndf']);
	assert.deepEqual(pendingImports(names, ['portage/2026-10/paie-901.pdf']), ['portage/2026-09/paie-801.pdf', 'portage/2026-10/compte-902.pdf']);
});

test('check window: the running month on its last day, the previous month from the 1st to the 5th', () => {
	assert.equal(fetchWindowMonth('2026-10-31'), '2026-10');
	assert.equal(fetchWindowMonth('2026-11-01'), '2026-10');
	assert.equal(fetchWindowMonth('2026-11-05'), '2026-10');
	assert.equal(fetchWindowMonth('2026-11-06'), null);
	assert.equal(fetchWindowMonth('2026-11-30'), '2026-11');
	assert.equal(fetchWindowMonth('2027-01-03'), '2026-12');
	assert.equal(fetchWindowMonth('2028-02-29'), '2028-02');
});
