/**
 * AXA payment form 42d (« BIAV », #480): the member's coordinates kept in the portage data, and
 * the arguments the private filling tool takes. The social security number is never kept nor
 * filled: it is written by hand on the printed form.
 */

export interface Adherent {
	civilite?: 'M' | 'Mme';
	/** AAAA-MM-JJ. */
	naissance?: string;
	/** Town and country of birth. */
	lieu?: string;
	adresse?: string;
	cp?: string;
	ville?: string;
	pays?: string;
	email?: string;
	tel?: string;
	/** « Fait à » above the signature. */
	faitA?: string;
}

export type AdherentText = Exclude<keyof Adherent, 'civilite'>;

/** The coordinates of the form, in its order, with what each one accepts. */
export const ADHERENT_FIELDS: readonly { key: AdherentText; label: string; type: 'date' | 'text' | 'email' | 'tel'; width: 'sm' | 'md' | 'lg' }[] = [
	{ key: 'naissance', label: 'Date de naissance', type: 'date', width: 'sm' },
	{ key: 'lieu', label: 'Ville et pays de naissance', type: 'text', width: 'md' },
	{ key: 'adresse', label: 'Adresse', type: 'text', width: 'lg' },
	{ key: 'cp', label: 'Code postal', type: 'text', width: 'sm' },
	{ key: 'ville', label: 'Ville', type: 'text', width: 'md' },
	{ key: 'pays', label: 'Pays', type: 'text', width: 'sm' },
	{ key: 'email', label: 'E-mail', type: 'email', width: 'md' },
	{ key: 'tel', label: 'Téléphone', type: 'tel', width: 'sm' },
	{ key: 'faitA', label: 'Fait à', type: 'text', width: 'md' }
];

const MAX_TEXT = 80;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What the form can print for one coordinate (typographic quotes and œ made printable), or null when the value does not fit it. */
export function cleanField(key: AdherentText, value: string): string | null {
	const v = value
		.trim()
		.replace(/\s+/g, ' ')
		.replace(/[\u2018\u2019]/g, "'")
		.replace(/[\u201c\u201d]/g, '"')
		.replace(/\u0153/g, 'oe')
		.replace(/\u0152/g, 'OE');
	if (!v) return '';
	if ([...v].some((c) => c.charCodeAt(0) > 255) || v.length > MAX_TEXT) return null;
	if (key === 'naissance') return ISO_DAY.test(v) ? v : null;
	if (key === 'cp') return /^\d{5}$/.test(v) ? v : null;
	if (key === 'tel') {
		const digits = v.replace(/[\s.-]/g, '').replace(/^\+33/, '0');
		return /^\d{10}$/.test(digits) ? digits : null;
	}
	if (key === 'email') return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
	return v;
}

/** Coordinates read back from storage: unknown keys and values that do not fit are dropped. */
export function validAdherent(raw: unknown): Adherent | undefined {
	if (!raw || typeof raw !== 'object') return undefined;
	const r = raw as Record<string, unknown>;
	const out: Adherent = {};
	if (r.civilite === 'M' || r.civilite === 'Mme') out.civilite = r.civilite;
	for (const { key } of ADHERENT_FIELDS) {
		const v = typeof r[key] === 'string' ? cleanField(key, r[key] as string) : null;
		if (v) out[key] = v;
	}
	return Object.keys(out).length ? out : undefined;
}

/** Labels of the coordinates still empty; the country defaults to France (the social security number is always written by hand). */
export const missingFields = (a: Adherent | undefined): string[] => ADHERENT_FIELDS.filter(({ key }) => key !== 'pays' && !a?.[key]).map(({ label }) => label);

export type BiavPlan = 'pei' | 'pereco';

export interface BiavInput {
	/** Voluntary payment per plan (€); a plan at 0 is left out. */
	amounts: Record<BiavPlan, number>;
	/** Fund id per plan (ids of FUNDS). */
	funds: Record<BiavPlan, string>;
	adherent: Adherent | undefined;
	/** AAAA-MM-JJ, the form's date. */
	today: string;
	/** Company entry date, AAAA-MM-JJ. */
	entry?: string;
}

const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const KNOWN_FUNDS = new Set(['monetaire', 'euro-obligations', 'tempere-solidaire', 'equilibre', 'long-terme', 'vitalite', 'mandarine-unique', 'aedificandi', 'europe-actions', 'framlington-microcap', 'r-co-valor', 'horizon-equilibre']);

/** Arguments of the filling tool (each as `--flag=value`, so a value never reads as an option), or the reason the form cannot be filled. */
export function biavArgs(input: BiavInput): { args: string[] } | { error: string } {
	const { amounts, funds, adherent: a, today } = input;
	const plans = (['pei', 'pereco'] as const).filter((p) => Number.isFinite(amounts[p]) && amounts[p] > 0);
	if (!plans.length) return { error: 'Aucun virement à reporter : règle un montant sur un plan.' };
	if (!ISO_DAY.test(today)) return { error: 'Date du jour illisible.' };
	const args: string[] = [];
	for (const p of plans) {
		if (!KNOWN_FUNDS.has(funds[p])) return { error: `Fonds inconnu du bulletin : ${funds[p]}.` };
		if (p === 'pei' && funds[p] === 'horizon-equilibre') return { error: 'La gestion par Horizon Équilibre ne vaut que pour le PERECO-I.' };
		args.push(`--${p}=${(Math.round(amounts[p] * 100) / 100).toFixed(2)}`, `--fonds-${p}=${funds[p]}`);
	}
	args.push(`--date=${frDate(today)}`);
	if (input.entry && ISO_DAY.test(input.entry)) args.push(`--entree=${frDate(input.entry)}`);
	if (a?.civilite) args.push(`--civilite=${a.civilite}`);
	const flags: [AdherentText, string][] = [['lieu', '--lieu'], ['adresse', '--adresse'], ['cp', '--cp'], ['ville', '--ville'], ['pays', '--pays'], ['email', '--email'], ['tel', '--tel'], ['faitA', '--fait-a']];
	if (a?.naissance) args.push(`--naissance=${frDate(a.naissance)}`);
	for (const [key, flag] of flags) if (a?.[key]) args.push(`${flag}=${a[key]}`);
	return { args };
}

export interface BiavMail {
	to: string;
	subject: string;
	body: string;
	/** What the tool says is still to write by hand. */
	byHand: string[];
}

/** Reads the tool's output: PDF written and signed, the mail, the fields left blank. */
export function parseBiavOutput(stdout: string): (BiavMail & { pdf: string }) | null {
	const lines = stdout.split('\n');
	const value = (prefix: string) => lines.find((l) => l.startsWith(prefix))?.slice(prefix.length).trim() ?? '';
	const pdf = value('PDF : ');
	const to = value('À : ');
	const subject = value('Objet : ');
	if (!pdf || !to || !subject || value('Signature : ') !== 'ajoutée') return null;
	const at = lines.findIndex((l) => l.startsWith('Objet : '));
	const body = lines
		.slice(at + 1)
		.filter((l) => !l.startsWith('Mail envoyé à '))
		.join('\n')
		.trim();
	const byHand = value('À écrire à la main : ')
		.split(',')
		.map((s) => s.trim())
		.filter(Boolean);
	return body ? { pdf, to, subject, body, byHand } : null;
}

/**
 * Social security number typed by the user (#481): 13 characters (2A/2B for Corsica), with or
 * without the 2-digit key, spaces allowed (#482: the form has 13 boxes, the key is often unknown).
 * With the key, it must match. Returns the characters kept, else null. It is kept in the system
 * keyring by the server only, never in the app data.
 */
export function validNir(raw: string): string | null {
	const v = raw.replace(/[\s.-]/g, '').toUpperCase();
	if (!/^[12]\d{2}(0[1-9]|1[0-2]|[2-9]\d)(\d{2}|2A|2B)\d{6}(\d{2})?$/.test(v)) return null;
	if (v.length === 13) return v;
	const body = v.slice(0, 13).replace('2A', '19').replace('2B', '18');
	const key = 97 - Number(BigInt(body) % 97n);
	return key === Number(v.slice(13)) ? v : null;
}

/** What the browser may show of a saved number: its last two digits. */
export const nirHint = (nir: string): string => `se termine par ${nir.slice(-2)}`;
