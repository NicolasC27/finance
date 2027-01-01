import { readVaultName } from './infoportageDocs';
import type { AmeliDoc } from './ameli';

/**
 * « Dossier location » (#298), pure: which vault documents a landlord gets (the 3 latest payslips,
 * the latest ameli rights certificate), their names in the archive, and the read-me listing what
 * the user still has to add (tax notice, ID, rent receipts).
 */

export interface RentalPick {
	files: { vault: string; name: string }[];
	missing: string[];
}

export function pickRentalDocs(portageNames: readonly string[], ameliDocs: readonly AmeliDoc[]): RentalPick {
	const slips = new Map<string, { name: string; eid: number }>();
	for (const n of portageNames) {
		const v = readVaultName(n);
		if (!v || v.kind !== 'paie') continue;
		const prev = slips.get(v.month);
		if (!prev || Number(v.eid) > prev.eid) slips.set(v.month, { name: n, eid: Number(v.eid) });
	}
	const files = [...slips.entries()]
		.sort((a, b) => b[0].localeCompare(a[0]))
		.slice(0, 3)
		.map(([month, s]) => ({ vault: s.name, name: `fiche-de-paie-${month}.pdf` }));
	const att = ameliDocs.filter((d) => d.kind === 'attestation' && d.pdf).sort((a, b) => b.period.localeCompare(a.period))[0];
	if (att) files.push({ vault: att.pdf!, name: `attestation-droits-ameli-${att.period}.pdf` });
	const missing = [
		...(files.filter((f) => f.name.startsWith('fiche-de-paie')).length < 3 ? [`fiches de paie : ${files.filter((f) => f.name.startsWith('fiche-de-paie')).length} sur 3 dans le coffre`] : []),
		...(att ? [] : ['attestation de droits ameli (le script ameli la range une fois par mois)']),
		'dernier avis d’impôt (impots.gouv › Documents)',
		'pièce d’identité',
		'3 dernières quittances de loyer (ton propriétaire actuel)'
	];
	return { files, missing };
}

export function rentalReadme(pick: RentalPick, day: string): string {
	return [`Dossier location préparé le ${day.split('-').reverse().join('/')}`, '', 'Dans ce dossier :', ...pick.files.map((f) => `  - ${f.name}`), '', 'À ajouter toi-même :', ...pick.missing.map((m) => `  - ${m}`), ''].join('\r\n');
}
