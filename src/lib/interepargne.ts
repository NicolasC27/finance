/**
 * Natixis Interépargne (#447), shared by the server and the app: what the browser script sends
 * (the answers the site's own pages load), and the structure of an answer without its values, so
 * a read can be checked and mapped without showing an amount. Pure.
 */

/** Answers of the site's API the script forwards: the savings of the day, the movements, the history of the total. */
export const INTEREPARGNE_KINDS = ['savings', 'movements', 'assetsEvolution'] as const;
export type InterepargneKind = (typeof INTEREPARGNE_KINDS)[number];

export const INTEREPARGNE_SITE = 'https://epargnants.interepargne.natixis.fr';
export const INTEREPARGNE_SAVINGS_URL = `${INTEREPARGNE_SITE}/front/saving-detail`;

export interface InterepargneRead {
	/** When the script sent it (ISO). */
	at: string;
	data: unknown;
}

export type InterepargneStore = Partial<Record<InterepargneKind, InterepargneRead>>;

export const isInterepargneKind = (k: unknown): k is InterepargneKind => typeof k === 'string' && (INTEREPARGNE_KINDS as readonly string[]).includes(k);

const API_PATH = /\/saving\/v\d+\/employees\/[^/?#]+\/(savings|movements|assetsEvolution)$/;

/** The kind of answer an API path gives, null for every other call of the site. */
export function kindOfApiPath(path: string): InterepargneKind | null {
	const m = API_PATH.exec(path);
	return m && isInterepargneKind(m[1]) ? m[1] : null;
}

/**
 * Structure of a JSON value with no value in it: the type of each field, one merged shape for the
 * items of a list and how many there are.
 */
export function shapeOf(value: unknown, depth = 6): unknown {
	if (value === null) return 'null';
	if (Array.isArray(value)) {
		if (depth <= 0) return `list(${value.length})`;
		const merged: Record<string, unknown> = {};
		let plain: unknown = null;
		for (const item of value.slice(0, 50)) {
			const shape = shapeOf(item, depth - 1);
			if (shape && typeof shape === 'object' && !Array.isArray(shape)) Object.assign(merged, shape);
			else plain ??= shape;
		}
		return { [`list(${value.length})`]: Object.keys(merged).length > 0 ? merged : plain };
	}
	if (typeof value === 'object') {
		if (depth <= 0) return 'object';
		return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, shapeOf(v, depth - 1)]));
	}
	if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? 'date' : 'string';
	return typeof value;
}

/** What the app shows of the reads: when each kind was sent, and its structure. */
export interface InterepargneStatus {
	reads: Partial<Record<InterepargneKind, { at: string; shape: unknown }>>;
}

export function statusOf(store: InterepargneStore): InterepargneStatus {
	const reads: InterepargneStatus['reads'] = {};
	for (const kind of INTEREPARGNE_KINDS) {
		const read = store[kind];
		if (read) reads[kind] = { at: read.at, shape: shapeOf(read.data) };
	}
	return { reads };
}

export const KIND_LABELS: Record<InterepargneKind, string> = { savings: 'épargne du jour', movements: 'mouvements', assetsEvolution: 'historique du total' };
