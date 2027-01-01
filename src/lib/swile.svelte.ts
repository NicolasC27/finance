import { diskState } from './diskStorage';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { applySwile, applySwileOrders, portageState } from './portage.svelte';
import type { SwileOrder } from './swileOrders';
import type { SwileOperation, SwileWallet } from './swile';

/**
 * Swile account in the browser (#258): whether the server holds a session, the sign-in steps and
 * the last read. E-mail and password go to the local server once (twice when Swile e-mails a
 * code); the server keeps only Swile's refresh token, in the keyring. A read brings the balances
 * and the operations since a few days before the last one, merged into the portage data.
 */

/** Days read again before the last read: a payment can show up late. */
const OVERLAP_DAYS = 10;
/** The Portage page reads again once the last read is this old. */
export const STALE_MS = 6 * 3600_000;

export const swileState = $state({
	connected: null as boolean | null,
	busy: false,
	error: '',
	/** Swile e-mailed a code: where to (masked), until it is typed. */
	mfa: null as string | null,
	syncing: false,
	last: null as { added: number; replaced: number } | null
});

export const isSwileConnected = (): boolean => swileState.connected ?? diskState.secrets.swile;

function setConnected(on: boolean): void {
	diskState.secrets.swile = on;
	swileState.connected = on;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	} catch (e) {
		throw new Error(describeFailure(e));
	}
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; message?: unknown; code?: unknown; recipient?: unknown };
	if (!res.ok) {
		if (body.code === 'no-credentials') setConnected(false);
		if (body.code === 'mfa') swileState.mfa = typeof body.recipient === 'string' && body.recipient ? body.recipient : 'ton adresse e-mail';
		throw new Error(serverError(body, res.status));
	}
	return body;
}

/** Signs in on the server; 'mfa' when Swile e-mailed a code to type next (same call with `code`). */
export async function connectSwileAccount(email: string, password: string, code?: string): Promise<'ok' | 'mfa' | 'error'> {
	if (swileState.busy) return 'error';
	swileState.busy = true;
	swileState.error = '';
	try {
		await call('/__secrets/swile', { method: 'PUT', body: JSON.stringify({ email, password, ...(code ? { code } : {}) }) });
		swileState.mfa = null;
		setConnected(true);
		return 'ok';
	} catch (e) {
		if (swileState.mfa && !code) return 'mfa';
		swileState.error = e instanceof Error ? e.message : String(e);
		return 'error';
	} finally {
		swileState.busy = false;
	}
}

export async function forgetSwileAccount(): Promise<void> {
	try {
		await call('/__secrets/swile', { method: 'DELETE' });
		setConnected(false);
		swileState.mfa = null;
	} catch (e) {
		swileState.error = e instanceof Error ? e.message : String(e);
	}
}

const dayBefore = (iso: string, days: number) => new Date(Date.parse(iso) - days * 86_400_000).toISOString().slice(0, 10);

/** Reads Swile now and merges what it brings; null when nothing was read. */
export async function syncSwile(): Promise<{ added: number; replaced: number } | null> {
	if (!isSwileConnected() || swileState.syncing) return null;
	swileState.syncing = true;
	swileState.error = '';
	try {
		const last = portageState.data.swileSync?.at;
		const body = await call<{ wallets: SwileWallet[]; operations: SwileOperation[] }>(`/__portage/swile/fetch${last ? `?since=${dayBefore(last, OVERLAP_DAYS)}` : ''}`, { method: 'POST' });
		const r = applySwile(body.wallets, body.operations);
		swileState.last = r;
		await syncOrders();
		return r;
	} catch (e) {
		swileState.error = e instanceof Error ? e.message : String(e);
		return null;
	} finally {
		swileState.syncing = false;
	}
}

/** The gift-shop orders; a failure here leaves the balances and operations read. */
async function syncOrders(): Promise<void> {
	try {
		const body = await call<{ orders: SwileOrder[] }>('/__portage/swile/orders', { method: 'POST' });
		applySwileOrders(body.orders);
	} catch {
		return;
	}
}

/** True when the last read is older than STALE_MS (or there is none). */
export function swileIsStale(now = Date.now()): boolean {
	const at = portageState.data.swileSync?.at;
	return !at || now - Date.parse(at) > STALE_MS;
}
