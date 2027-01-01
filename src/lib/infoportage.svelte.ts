import { diskState } from './diskStorage';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { importPortagePdf, markFetched, portageState } from './portage.svelte';
import { pendingImports, readVaultName, type DocKind } from './infoportageDocs';

/**
 * InfoPortage account in the browser (#244): only whether the server holds one, the last test and
 * its failure. Login and password go to the local server once, which signs in to the portal to
 * check them and keeps them in the system keyring; they never come back. The server downloads the
 * month's PDFs into the encrypted vault; the app imports the ones it has not imported yet (same
 * reading as a manual drop) when it opens, every 30 minutes, and on the header « Récupérer » button.
 */

export interface PortalStatus {
	checkedAt: string | null;
	month: string | null;
	listed: DocKind[];
	downloaded: string[];
	missing: DocKind[];
	error: string;
	code: string;
	running: boolean;
}

const SYNC_MS = 30 * 60_000;

export const infoPortageState = $state({
	/** Set once this page changed it; until then the flag read with the database counts. */
	connected: null as boolean | null,
	busy: false,
	error: '',
	testedAt: '',
	status: null as PortalStatus | null,
	/** Summaries of the last import of fetched documents. */
	imported: [] as string[],
	syncing: false,
	/** Vault names of the fetched documents (portage/<month>/<kind>-<id>.pdf), null until read (#288). */
	documents: null as string[] | null
});

/** Reads the list of the InfoPortage documents in the vault (also without an account). */
export async function loadPortageDocuments(): Promise<void> {
	try {
		const body = await json<{ documents: string[] }>('/__portage/infoportage/status');
		infoPortageState.documents = Array.isArray(body.documents) ? body.documents : [];
	} catch {
		infoPortageState.documents ??= [];
	}
}

/** The server holds an InfoPortage account. */
export const isInfoPortageConnected = (): boolean => infoPortageState.connected ?? diskState.secrets.infoportage;

async function call(path: string, init: RequestInit = {}): Promise<void> {
	let res: Response;
	try {
		res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	} catch (e) {
		throw new Error(describeFailure(e));
	}
	const body = (await res.json().catch(() => ({}))) as { error?: unknown; message?: unknown; code?: unknown };
	if (!res.ok) {
		if (body.code === 'no-credentials') setConnected(false);
		throw new Error(serverError(body, res.status));
	}
}

function setConnected(on: boolean): void {
	diskState.secrets.infoportage = on;
	infoPortageState.connected = on;
}

async function run(task: () => Promise<void>): Promise<boolean> {
	if (infoPortageState.busy) return false;
	infoPortageState.busy = true;
	infoPortageState.error = '';
	try {
		await task();
		infoPortageState.testedAt = new Date().toISOString();
		return true;
	} catch (e) {
		infoPortageState.error = e instanceof Error ? e.message : String(e);
		return false;
	} finally {
		infoPortageState.busy = false;
	}
}

/** Signs in to the portal on the server, then keeps the account in the keyring. */
export function saveInfoPortageAccount(login: string, password: string): Promise<boolean> {
	return run(async () => {
		await call('/__secrets/infoportage', { method: 'PUT', body: JSON.stringify({ login, password }) });
		setConnected(true);
	});
}

/** Signs in again with the stored account. */
export function testInfoPortageAccount(): Promise<boolean> {
	return run(() => call('/__portage/infoportage/test', { method: 'POST' }));
}

export function forgetInfoPortageAccount(): Promise<boolean> {
	return run(async () => {
		await call('/__secrets/infoportage', { method: 'DELETE' });
		setConnected(false);
		infoPortageState.testedAt = '';
	});
}

async function json<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS }, cache: 'no-store' });
	} catch (e) {
		throw new Error(describeFailure(e));
	}
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; message?: unknown; code?: unknown };
	if (!res.ok) {
		if (body.code === 'no-credentials') setConnected(false);
		throw new Error(serverError(body, res.status));
	}
	return body;
}

/** Imports the vault documents not imported yet, oldest month first; each is never imported again. */
async function importPending(documents: readonly string[]): Promise<string[]> {
	const out: string[] = [];
	for (const name of pendingImports(documents, portageState.data.fetched ?? [])) {
		const res = await fetch(`/__data/documents?nom=${encodeURIComponent(name)}`, { headers: LOCAL_HEADERS, cache: 'no-store' });
		if (!res.ok) continue;
		const v = readVaultName(name)!;
		const file = new File([await res.arrayBuffer()], `${v.kind}-${v.month}.pdf`, { type: 'application/pdf' });
		out.push(...(await importPortagePdf([file], true)));
		markFetched([name]);
	}
	return out;
}

/** Reads the server's last check (or runs one now) and imports what it downloaded; summaries of the imported documents. */
export async function syncInfoPortage(now = false, month?: string): Promise<string[]> {
	if (!isInfoPortageConnected() || infoPortageState.syncing) return [];
	infoPortageState.syncing = true;
	try {
		const body = await json<{ status: PortalStatus; documents: string[] }>(now ? `/__portage/infoportage/fetch${month ? `?month=${month}` : ''}` : '/__portage/infoportage/status', { method: now ? 'POST' : 'GET' });
		infoPortageState.status = body.status;
		infoPortageState.documents = body.documents;
		const done = await importPending(body.documents);
		if (done.length) infoPortageState.imported = done;
		return done;
	} catch (e) {
		infoPortageState.error = e instanceof Error ? e.message : String(e);
		return [];
	} finally {
		infoPortageState.syncing = false;
	}
}

let timer: ReturnType<typeof setInterval> | null = null;

/** At app start: import what the server fetched, then look again every 30 minutes. */
export function startInfoPortageSync(): () => void {
	void syncInfoPortage();
	timer ??= setInterval(() => void syncInfoPortage(), SYNC_MS);
	return () => {
		if (timer) clearInterval(timer);
		timer = null;
	};
}
