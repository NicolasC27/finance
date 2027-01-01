/**
 * The InfoPortage documents (pure, testable; #244). The portal's « Mes bulletins de paie » tab
 * lists one row per pay month (« octobre 2026 ») with its attachments: the payslip, the activity
 * statement and the expense report paid with that salary, each behind an attachment-viewer link
 * that serves the PDF itself. Downloaded files go to the encrypted vault as
 * `portage/<month>/<kind>-<attachment id>.pdf`: the name alone says whether a document is already
 * there. The automatic check runs from the last day of a month to the 5th of the next one.
 */

export type DocKind = 'paie' | 'compte' | 'ndf';

export const DOC_KINDS: readonly DocKind[] = ['paie', 'compte', 'ndf'];

export const DOC_LABELS: Readonly<Record<DocKind, string>> = {
	paie: 'fiche de paie',
	compte: 'compte d’activité',
	ndf: 'note de frais'
};

export interface PortalDoc {
	kind: DocKind;
	/** Attachment id on the portal. */
	eid: string;
	label: string;
	url: string;
}

export interface PortalMonth {
	/** 'YYYY-MM' of the row. */
	month: string;
	docs: PortalDoc[];
}

const MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const MONTH_INDEX = new Map(MONTHS.map((m, i) => [normalize(m), i + 1]));

/** Kind of an attachment from its file name, null for anything else. */
export function docKind(label: string): DocKind | null {
	const l = normalize(label);
	if (/fiche de paie|bulletin/.test(l)) return 'paie';
	if (/compte.{0,3}activite/.test(l)) return 'compte';
	if (/(^|[^a-z])ndf([^a-z]|$)|note de frais/.test(l)) return 'ndf';
	return null;
}

const decodeAttr = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'");

/** Rows of the payslips tab, newest first as the portal lists them; attachments of an unknown kind are left out. */
export function parsePayslipTab(html: string, pageUrl: string): PortalMonth[] {
	const out: PortalMonth[] = [];
	const re = />\s*([A-Za-zÀ-ÿ]+)\s+(\d{4})\s*</g;
	const link = /<a\b([^>]*?)href="([^"]*attachements_viewer[^"]*)"([^>]*)>([\s\S]*?)<\/a>/gi;
	const marks: { at: number; month?: string; doc?: PortalDoc }[] = [];
	for (const m of html.matchAll(re)) {
		const index = MONTH_INDEX.get(normalize(m[1]!));
		if (index) marks.push({ at: m.index!, month: `${m[2]}-${String(index).padStart(2, '0')}` });
	}
	for (const m of html.matchAll(link)) {
		const attrs = `${m[1]} ${m[3]}`;
		const title = /title="([^"]*)"/i.exec(attrs)?.[1];
		const label = decodeAttr(title ?? m[4]!.replace(/<[^>]*>/g, '')).trim();
		const kind = docKind(label);
		const url = new URL(decodeAttr(m[2]!), pageUrl);
		const eid = url.searchParams.get('eid');
		if (kind && eid) marks.push({ at: m.index!, doc: { kind, eid, label, url: url.toString() } });
	}
	marks.sort((a, b) => a.at - b.at);
	for (const mark of marks) {
		if (mark.month) out.push({ month: mark.month, docs: [] });
		else if (mark.doc && out.length && !out.at(-1)!.docs.some((d) => d.eid === mark.doc!.eid)) out.at(-1)!.docs.push(mark.doc);
	}
	return out.filter((r) => r.docs.length);
}

/** Vault name of a downloaded document. */
export const vaultName = (month: string, doc: Pick<PortalDoc, 'kind' | 'eid'>) => `portage/${month}/${doc.kind}-${doc.eid}.pdf`;

/** A vault name read back, null when it is not an InfoPortage download. */
export function readVaultName(name: string): { month: string; kind: DocKind; eid: string } | null {
	const m = /^portage\/(\d{4}-\d{2})\/(paie|compte|ndf)-(\d+)\.pdf$/.exec(name);
	return m ? { month: m[1]!, kind: m[2] as DocKind, eid: m[3]! } : null;
}

/** Kinds of a pay month not in the vault yet. */
export function missingKinds(names: readonly string[], month: string): DocKind[] {
	const have = new Set(names.map(readVaultName).filter((n) => n?.month === month).map((n) => n!.kind));
	return DOC_KINDS.filter((k) => !have.has(k));
}

const lastDay = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Pay month the automatic check looks for on `today`: the running month on its last day, the previous one from the 1st to the 5th, null otherwise. */
export function fetchWindowMonth(today: string): string | null {
	const y = Number(today.slice(0, 4));
	const m = Number(today.slice(5, 7));
	const d = Number(today.slice(8, 10));
	if (d === lastDay(y, m)) return today.slice(0, 7);
	if (d <= 5) return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
	return null;
}

/** Vault names not imported into the Portage tab yet, oldest month first. */
export function pendingImports(names: readonly string[], imported: readonly string[]): string[] {
	const done = new Set(imported);
	return names.filter((n) => readVaultName(n) && !done.has(n)).sort();
}
