import { readVaultName, type DocKind } from './infoportageDocs';
import { shiftPortageMonth, type PortageData } from './portage';

/**
 * The InfoPortage documents of the vault next to what the app read from them (#288): one row per
 * pay month, one cell per kind, each with the values to check against the PDF. A document the app
 * did not read shows no values (« non lu »).
 */

export interface DocFact {
	label: string;
	/** In euros unless `unit` says otherwise. */
	value: number | string;
	unit?: '€' | '%' | 'j';
}

export interface DocCell {
	name: string;
	kind: DocKind;
	/** The value shown in the table (null: the document was not read). */
	headline: DocFact | null;
	facts: DocFact[];
}

export interface DocRow {
	month: string;
	cells: Partial<Record<DocKind, DocCell>>;
}

const fact = (label: string, value: number | string | undefined, unit?: DocFact['unit']): DocFact[] => (value === undefined || value === '' ? [] : [{ label, value, ...(unit ? { unit } : {}) }]);

function payslipFacts(data: PortageData, month: string): DocFact[] {
	const p = data.paies.find((x) => x.mois === month);
	if (!p) return [];
	return [
		...fact('Net payé', p.netPaye),
		...fact('Salaire brut', p.brut),
		...fact('Net avant impôt', p.netAvantImpot),
		...fact('Impôt prélevé (PAS)', p.pas?.montant),
		...fact('Taux du PAS', p.pas?.taux, '%'),
		...fact('Base du PAS', p.pas?.base),
		...fact('Remboursement de frais', p.rembFrais),
		...fact('Titres-restaurant (nombre)', p.titresRestaurant?.nombre),
		...fact('Titres-restaurant, part salariale', p.titresRestaurant?.partSalariale),
		...fact('Date de paiement', p.datePaiement),
		...fact('Emploi', p.emploi)
	];
}

function activityFacts(data: PortageData, month: string): DocFact[] {
	const m = data.compte?.mois.find((x) => x.mois === month);
	if (!m) return [];
	return [
		...fact('Chiffre d’affaires', m.ca),
		...fact('Jours', m.jours, 'j'),
		...fact('Frais de gestion', m.fraisGestion),
		...fact('Charges d’activité', m.chargesActivite),
		...fact('Salaire de base', m.salaireBase),
		...fact('Salaire brut', m.brut),
		...fact('Charges salariales', m.chargesSalariales),
		...fact('Remboursement de frais', m.rembFrais),
		...fact('Net avant impôt', m.netAvantImpot),
		...fact('Impôt', m.impot),
		...fact('Net après impôt', m.netApresImpot),
		...fact('Charges patronales', m.chargesPatronales),
		...fact('Coût global', m.coutGlobal),
		...fact('Réserve', m.reserve),
		...fact('Réserve disponible', m.reserveDisponible)
	];
}

/** The expense report paid with this month's salary: the one of the month before (none read: no values, never another month's). */
function expenseFacts(data: PortageData, month: string): DocFact[] {
	const n = data.notes.find((x) => x.mois === shiftPortageMonth(month, -1) && !x.numero.startsWith('lucca:'));
	if (!n) return [];
	return [...fact('Total', n.total), ...fact('Lignes', n.lignes.length), ...fact('Mois des frais', n.mois), ...fact('N°', n.numero), ...fact('État', n.etat), ...fact('Déclarée le', n.declareeLe)];
}

const FACTS: Record<DocKind, (d: PortageData, m: string) => DocFact[]> = { paie: payslipFacts, compte: activityFacts, ndf: expenseFacts };
const HEADLINE: Record<DocKind, string> = { paie: 'Net payé', compte: 'Chiffre d’affaires', ndf: 'Total' };

/** Rows of the vault documents, newest pay month first (the newest file of a kind wins in a month). */
export function documentRows(names: readonly string[], data: PortageData): DocRow[] {
	const rows = new Map<string, DocRow>();
	const parsed = names.flatMap((name) => {
		const v = readVaultName(name);
		return v ? [{ name, v }] : [];
	});
	parsed.sort((a, b) => a.v.month.localeCompare(b.v.month) || Number(a.v.eid) - Number(b.v.eid));
	for (const { name, v } of parsed) {
		const row = rows.get(v.month) ?? { month: v.month, cells: {} };
		const facts = FACTS[v.kind](data, v.month);
		row.cells[v.kind] = { name, kind: v.kind, facts, headline: facts.find((f) => f.label === HEADLINE[v.kind]) ?? facts[0] ?? null };
		rows.set(v.month, row);
	}
	return [...rows.values()].sort((a, b) => b.month.localeCompare(a.month));
}
