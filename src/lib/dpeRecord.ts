/**
 * The official DPE of a home in the ADEME open data, « DPE Logements existants (depuis juillet
 * 2021) » (data.ademe.fr, dataset dpe03existant, data-fair API: `lines?numero_dpe_eq=<n°>`).
 * Import-free on purpose: the local server loads it directly.
 */

export const DPE_CLASSES = ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const;
export type DpeClass = (typeof DPE_CLASSES)[number];

/** The official DPE found by its number in the ADEME open data. */
export interface DpeRecord {
	number: string;
	cls: DpeClass;
	ghgCls?: DpeClass;
	surface?: number;
	/** Final and primary energy (kWh/m²/an) and kg CO₂eq/m²/an of the five uses. */
	efM2?: number;
	epM2?: number;
	ghgM2?: number;
	date?: string;
	validUntil?: string;
	heatingEnergy?: string;
	period?: string;
}

/** DPE number: 13 letters and digits (« 2669E0123456X »), spaces dropped, upper case; null otherwise. */
export function cleanDpeNumber(raw: unknown): string | null {
	if (typeof raw !== 'string') return null;
	const s = raw.replace(/\s+/g, '').toUpperCase();
	return /^[0-9A-Z]{13}$/.test(s) ? s : null;
}

const isClass = (v: unknown): v is DpeClass => typeof v === 'string' && (DPE_CLASSES as readonly string[]).includes(v);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : undefined);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

/** First line of an ADEME « lines » answer as a DpeRecord; null when absent or without a class. */
export function parseDpeLines(body: unknown): DpeRecord | null {
	const line = (body as { results?: unknown[] } | null)?.results?.[0] as Record<string, unknown> | undefined;
	if (!line || !isClass(line.etiquette_dpe)) return null;
	const out: DpeRecord = { number: String(line.numero_dpe ?? ''), cls: line.etiquette_dpe };
	const set = <K extends keyof DpeRecord>(k: K, v: DpeRecord[K] | undefined) => {
		if (v !== undefined) out[k] = v;
	};
	set('ghgCls', isClass(line.etiquette_ges) ? line.etiquette_ges : undefined);
	set('surface', num(line.surface_habitable_logement));
	set('efM2', num(line.conso_5_usages_par_m2_ef));
	set('epM2', num(line.conso_5_usages_par_m2_ep));
	set('ghgM2', num(line.emission_ges_5_usages_par_m2));
	set('date', str(line.date_etablissement_dpe));
	set('validUntil', str(line.date_fin_validite_dpe));
	set('heatingEnergy', str(line.type_energie_principale_chauffage));
	set('period', str(line.periode_construction));
	return out;
}

/** Fields asked to the ADEME dataset (the order does not matter). */
export const DPE_FIELDS = [
	'numero_dpe',
	'etiquette_dpe',
	'etiquette_ges',
	'surface_habitable_logement',
	'conso_5_usages_par_m2_ef',
	'conso_5_usages_par_m2_ep',
	'emission_ges_5_usages_par_m2',
	'date_etablissement_dpe',
	'date_fin_validite_dpe',
	'type_energie_principale_chauffage',
	'periode_construction'
];
