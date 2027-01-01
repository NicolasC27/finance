import { oldestRead, readsSummary, type ReadResult, type ReadsSummary } from './connectorReads';
import { infoPortageState, isInfoPortageConnected, syncInfoPortage } from './infoportage.svelte';
import { isLuccaConnected, luccaState, syncLucca } from './lucca.svelte';
import { portageState } from './portage.svelte';
import { isSwileConnected, swileState, syncSwile } from './swile.svelte';
import { isWawashiConnected, syncWawashi, wawashiState } from './wawashi.svelte';

/**
 * Accounts of the Portage module (#309): InfoPortage, Swile, Wawashi, Lucca shown as cards in the
 * module options, each opening ConnectorDialog; « Tout relire » reads every connected one at once.
 * The Avantages page reads the ones that feed it with one button (#429).
 */

export type ConnectorId = 'infoportage' | 'swile' | 'wawashi' | 'lucca';

export interface ConnectorMeta {
	id: ConnectorId;
	name: string;
	/** What it brings, a few words. */
	brings: string;
	/** What the app keeps, and where. */
	keeps: string;
}

export const CONNECTORS: readonly ConnectorMeta[] = [
	{ id: 'infoportage', name: 'InfoPortage', brings: 'Paie, compte d’activité, note de frais', keeps: 'Identifiant et mot de passe du portail, testés par une connexion puis rangés dans le trousseau du système : ils ne reviennent jamais dans le navigateur.' },
	{ id: 'swile', name: 'Swile', brings: 'Titres-restaurant, chèques culture', keeps: 'Le mot de passe sert une fois à se connecter ; seul le jeton de session de Swile est rangé dans le trousseau.' },
	{ id: 'wawashi', name: 'Wawashi', brings: 'Dépenses envoyées, remboursements', keeps: 'Le code sert une fois ; seul le jeton de session (valable environ 3 mois) est rangé dans le trousseau.' },
	{ id: 'lucca', name: 'Lucca', brings: 'Notes de frais déclarées', keeps: 'Le mot de passe sert une fois ; seuls les cookies de session sont rangés dans le trousseau.' }
];

export const connectorMeta = (id: ConnectorId): ConnectorMeta => CONNECTORS.find((c) => c.id === id)!;

export function isConnected(id: ConnectorId): boolean {
	if (id === 'infoportage') return isInfoPortageConnected();
	if (id === 'swile') return isSwileConnected();
	if (id === 'wawashi') return isWawashiConnected();
	return isLuccaConnected();
}

/** Time of the last read (ms), null when never read. */
export function lastRead(id: ConnectorId): number | null {
	const iso = id === 'infoportage' ? infoPortageState.status?.checkedAt : id === 'swile' ? portageState.data.swileSync?.at : id === 'wawashi' ? portageState.data.wawashi?.at : portageState.data.luccaAt;
	const t = iso ? Date.parse(iso) : NaN;
	return Number.isFinite(t) ? t : null;
}

export type { ReadResult };

/** The accounts whose reads feed the Avantages page. */
export const BENEFIT_CONNECTORS: readonly ConnectorId[] = ['swile', 'wawashi', 'infoportage'];

export const connectorUi = $state({ open: false, id: 'infoportage' as ConnectorId, results: {} as Partial<Record<ConnectorId, ReadResult>> });

export function openConnector(id: ConnectorId): void {
	connectorUi.id = id;
	connectorUi.open = true;
}

export function closeConnector(): void {
	connectorUi.open = false;
}

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** Reads one connected account now; the result line of its card. */
export async function readConnector(id: ConnectorId): Promise<ReadResult> {
	connectorUi.results[id] = { state: 'run', text: 'lecture…' };
	let result: ReadResult;
	if (id === 'infoportage') {
		const docs = await syncInfoPortage(true);
		const error = infoPortageState.status?.error || infoPortageState.error;
		result = error ? { state: 'error', text: error } : { state: 'ok', text: docs.length ? plural(docs.length, 'document') + ' importé' + (docs.length > 1 ? 's' : '') : 'rien de nouveau' };
	} else if (id === 'swile') {
		const r = await syncSwile();
		result = r ? { state: 'ok', text: r.added ? plural(r.added, 'opération') + ' nouvelle' + (r.added > 1 ? 's' : '') : 'rien de nouveau' } : { state: 'error', text: swileState.error || 'lecture impossible' };
	} else if (id === 'wawashi') {
		const n = await syncWawashi();
		result = n === null ? { state: 'error', text: wawashiState.error || 'lecture impossible' } : { state: 'ok', text: `à jour · ${plural(n, 'dépense')}` };
	} else {
		const n = await syncLucca();
		result = n === null ? { state: 'error', text: luccaState.error || 'lecture impossible' } : { state: 'ok', text: `à jour · ${plural(n, 'note')}` };
	}
	connectorUi.results[id] = result;
	return result;
}

/** « Tout relire »: every connected account at once. */
export async function readAllConnectors(): Promise<void> {
	await Promise.all(CONNECTORS.filter((c) => isConnected(c.id)).map((c) => readConnector(c.id)));
}

/** Reads the connected ones among these accounts at once; what each brought on one line, null when none is connected. */
export async function readConnectors(ids: readonly ConnectorId[]): Promise<ReadsSummary | null> {
	const on = ids.filter(isConnected);
	if (!on.length) return null;
	const results = await Promise.all(on.map((id) => readConnector(id)));
	return readsSummary(on.map((id, i) => ({ name: connectorMeta(id).name, result: results[i]! })));
}

/** Time of the oldest last read among the connected ones of these accounts (ms); null when one was never read. */
export const oldestReadOf = (ids: readonly ConnectorId[]): number | null => oldestRead(ids.filter(isConnected).map(lastRead));

export const anyReading = (): boolean => Object.values(connectorUi.results).some((r) => r?.state === 'run');
