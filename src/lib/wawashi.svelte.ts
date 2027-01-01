import { diskState } from './diskStorage';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { applyWawashi, portageState } from './portage.svelte';
import { getTransactions } from './store.svelte';
import { isPending, signedAmount } from './data';
import { todayIso } from './rangeCalendar';
import { isWawashiCredit, wawashiView, type BankCredit, type WawashiClaim, type WawashiView, type WawashiWithdrawal } from './wawashi';

/**
 * Wawashi account in the browser (#264): whether the server holds a session, the sign-in and the
 * last read. Phone number and PIN go to the local server once; the server keeps only Wawashi's
 * session token, in the keyring. A read replaces the claims and transfers in the portage data;
 * the view ties them to the WAWASHI credits of the bank statements.
 */

/** The Portage page reads again once the last read is this old. */
export const STALE_MS = 6 * 3600_000;

export const wawashiState = $state({
	connected: null as boolean | null,
	busy: false,
	error: '',
	syncing: false
});

export const isWawashiConnected = (): boolean => wawashiState.connected ?? diskState.secrets.wawashi;

function setConnected(on: boolean): void {
	diskState.secrets.wawashi = on;
	wawashiState.connected = on;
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

export async function connectWawashiAccount(phone: string, pin: string): Promise<boolean> {
	if (wawashiState.busy) return false;
	wawashiState.busy = true;
	wawashiState.error = '';
	try {
		await call('/__secrets/wawashi', { method: 'PUT', body: JSON.stringify({ phone, pin }) });
		setConnected(true);
		return true;
	} catch (e) {
		wawashiState.error = e instanceof Error ? e.message : String(e);
		return false;
	} finally {
		wawashiState.busy = false;
	}
}

export async function forgetWawashiAccount(): Promise<void> {
	try {
		await call('/__secrets/wawashi', { method: 'DELETE' });
		setConnected(false);
	} catch (e) {
		wawashiState.error = e instanceof Error ? e.message : String(e);
	}
}

/** Reads Wawashi now; the number of claims read, null when nothing was read. */
export async function syncWawashi(): Promise<number | null> {
	if (!isWawashiConnected() || wawashiState.syncing) return null;
	wawashiState.syncing = true;
	wawashiState.error = '';
	try {
		const body = await call<{ claims: WawashiClaim[]; withdrawals: WawashiWithdrawal[] }>('/__portage/wawashi/fetch', { method: 'POST' });
		applyWawashi(body.claims, body.withdrawals);
		return body.claims.length;
	} catch (e) {
		wawashiState.error = e instanceof Error ? e.message : String(e);
		return null;
	} finally {
		wawashiState.syncing = false;
	}
}

/** True when the last read is older than STALE_MS (or there is none). */
export function wawashiIsStale(now = Date.now()): boolean {
	const at = portageState.data.wawashi?.at;
	return !at || now - Date.parse(at) > STALE_MS;
}

const credits = $derived(
	getTransactions()
		.filter((t) => !isPending(t) && signedAmount(t) > 0 && isWawashiCredit(t.remittance_information.join(' ')))
		.map((t): BankCredit => ({ date: t.booking_date, amount: Math.round(signedAmount(t) * 100) / 100 }))
		.sort((a, b) => a.date.localeCompare(b.date))
);
const view = $derived(wawashiView(portageState.data.wawashi, credits, todayIso()));

/** WAWASHI credits of the bank statements. */
export function getWawashiCredits(): BankCredit[] {
	return credits;
}

/** Claims with their step, what is still to be paid back and when (Portage block, Échéancier). */
export function getWawashiView(): WawashiView {
	return view;
}
