import { diskState } from './diskStorage';
import { openDocView } from './docViewer.svelte';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { applyLucca, portageState } from './portage.svelte';
import type { LuccaClaim, LuccaDraft, LuccaDraftItem, LuccaItem, LuccaNature } from './lucca';
import type { Transaction } from './types';

/**
 * Lucca account in the browser (#271): whether the server holds a session, the sign-in and the
 * last read. E-mail and password go to the local server once; the server keeps only Lucca's
 * session cookies, in the keyring. A read turns the newest expense claims into provisional
 * expense reports of the months without a PDF.
 */

/** The Portage page reads again once the last read is this old. */
export const STALE_MS = 6 * 3600_000;

export const luccaState = $state({
	connected: null as boolean | null,
	busy: false,
	error: '',
	syncing: false
});

export const isLuccaConnected = (): boolean => luccaState.connected ?? diskState.secrets.lucca;

function setConnected(on: boolean): void {
	diskState.secrets.lucca = on;
	luccaState.connected = on;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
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

export async function connectLuccaAccount(email: string, password: string): Promise<boolean> {
	if (luccaState.busy) return false;
	luccaState.busy = true;
	luccaState.error = '';
	try {
		await call('/__secrets/lucca', { method: 'PUT', body: JSON.stringify({ email, password }) });
		setConnected(true);
		return true;
	} catch (e) {
		luccaState.error = e instanceof Error ? e.message : String(e);
		return false;
	} finally {
		luccaState.busy = false;
	}
}

export async function forgetLuccaAccount(): Promise<void> {
	try {
		await call('/__secrets/lucca', { method: 'DELETE' });
		setConnected(false);
	} catch (e) {
		luccaState.error = e instanceof Error ? e.message : String(e);
	}
}

/** Reads Lucca now; the number of claims read, null when nothing was read. */
export async function syncLucca(): Promise<number | null> {
	if (!isLuccaConnected() || luccaState.syncing) return null;
	luccaState.syncing = true;
	luccaState.error = '';
	try {
		const body = await call<{ claims: LuccaClaim[]; items: LuccaItem[] }>('/__portage/lucca/fetch', { method: 'POST' });
		applyLucca(body.claims, body.items);
		return body.claims.length;
	} catch (e) {
		luccaState.error = e instanceof Error ? e.message : String(e);
		return null;
	} finally {
		luccaState.syncing = false;
	}
}

/** True when the last read is older than STALE_MS (or there is none). */
export function luccaIsStale(now = Date.now()): boolean {
	const at = portageState.data.luccaAt;
	return !at || now - Date.parse(at) > STALE_MS;
}

/** Lucca draft window: open, and for a card purchase (#280) or typed in by hand (#281). */
export const luccaDraftUi = $state<{ open: boolean; tx: Transaction | null; busy: boolean; error: string; preset: string | null }>({ open: false, tx: null, busy: false, error: '', preset: null });

/** `preset`: nature of a monthly expense to make again at once (« Comme le mois dernier », #294). */
export function openLuccaDraft(tx: Transaction | null = null, preset: string | null = null): void {
	luccaDraftUi.tx = tx;
	luccaDraftUi.preset = preset;
	luccaDraftUi.error = '';
	luccaDraftUi.open = true;
}

export function closeLuccaDraft(): void {
	if (luccaDraftUi.busy) return;
	luccaDraftUi.open = false;
	luccaDraftUi.tx = null;
	luccaDraftUi.error = '';
}

/** Lucca's page of expenses, where the draft waits to be filed in a claim. */
export const LUCCA_EXPENSES_URL = 'https://infoportage.ilucca.net/cleemy-expenses/6/expenses';
/** Lucca's page of the expense claims. */
export const LUCCA_CLAIMS_URL = 'https://infoportage.ilucca.net/cleemy/expense-reports';

let natures: LuccaNature[] | null = null;

/** The account's expense natures (read once per session of the page). */
export async function luccaNatureList(): Promise<LuccaNature[]> {
	if (natures) return natures;
	const body = await call<{ natures: LuccaNature[] }>('/__portage/lucca/natures');
	natures = body.natures;
	return natures;
}

const toBase64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

/** Sends the receipt and the details: the Lucca id of the draft, null on failure (error in luccaDraftUi). */
export async function makeLuccaDraft(d: LuccaDraft, receipt: File): Promise<number | null> {
	if (luccaDraftUi.busy) return null;
	luccaDraftUi.busy = true;
	luccaDraftUi.error = '';
	try {
		let res: Response;
		try {
			res = await fetch('/__portage/lucca/draft', { method: 'POST', body: receipt, headers: { ...LOCAL_HEADERS, 'content-type': receipt.type, 'x-lucca-draft': toBase64(JSON.stringify(d)) }, cache: 'no-store' });
		} catch (e) {
			throw new Error(describeFailure(e));
		}
		const body = (await res.json().catch(() => ({}))) as { id?: unknown; error?: unknown; code?: unknown };
		if (!res.ok) {
			if (body.code === 'no-credentials') setConnected(false);
			throw new Error(serverError(body, res.status));
		}
		return typeof body.id === 'number' ? body.id : null;
	} catch (e) {
		luccaDraftUi.error = e instanceof Error ? e.message : String(e);
		return null;
	} finally {
		luccaDraftUi.busy = false;
	}
}


/** The file of a Lucca receipt (#282), null when Lucca does not give it. */
export async function luccaReceiptFile(id: string, name = 'justificatif'): Promise<File | null> {
	const res = await fetch(`/__portage/lucca/receipt?id=${encodeURIComponent(id)}`, { headers: LOCAL_HEADERS, cache: 'no-store' }).catch(() => null);
	if (!res?.ok) {
		const body = (await res?.json().catch(() => ({}))) as { code?: unknown } | undefined;
		if (body?.code === 'no-credentials') setConnected(false);
		return null;
	}
	const blob = await res.blob();
	const ext = blob.type === 'application/pdf' ? 'pdf' : blob.type === 'image/png' ? 'png' : 'jpg';
	return new File([blob], `${name}.${ext}`, { type: blob.type });
}

/** Opens a Lucca receipt in the document window, with a link to the Lucca page it belongs to. */
export function openLuccaReceipt(id: string, title = 'Justificatif', link = LUCCA_EXPENSES_URL): Promise<void> {
	return openDocView(title, () => luccaReceiptFile(id), 'Lucca n’a pas donné le justificatif (session expirée ?).', { href: link, label: 'Ouvrir dans Lucca ↗' });
}

/** The expense drafts waiting in Lucca (#283). */
export async function luccaDraftList(): Promise<LuccaDraftItem[]> {
	const body = await call<{ drafts: LuccaDraftItem[] }>('/__portage/lucca/drafts');
	return body.drafts;
}
