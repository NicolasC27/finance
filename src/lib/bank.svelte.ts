import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { mapBankTransactions, syncSince, type BankAccount, type BankFetch } from './bankApi';
import { todayIso } from './rangeCalendar';
import type { Transaction } from './types';

/**
 * Bank connection state (#306): the Enable Banking application and session live on the local
 * server (keyring); the browser keeps only the day of the last sync. A sync reads the booked
 * operations since a week before it and hands them to Transactions, which runs the usual import
 * (review dialog, duplicates guarded against the CSV / XLSX already imported).
 */

const SYNC_KEY = 'budget:bank-sync';
/** PSD2: 4 reads a day without the user at the bank; one automatic read every 6 hours stays under it. */
export const AUTO_SYNC_MS = 6 * 3_600_000;

export interface BankSession {
	validUntil: string;
	aspsp: string;
	accounts: BankAccount[];
}

export interface SyncMark {
	day: string;
	at: number;
	balances?: Record<string, { balance: number | null; date: string | null }>;
}

function loadMark(): SyncMark | null {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(SYNC_KEY);
		const v = raw ? (JSON.parse(raw) as SyncMark) : null;
		return v && typeof v.day === 'string' && typeof v.at === 'number' ? v : null;
	} catch {
		return null;
	}
}

export const bankState = $state({
	loaded: false,
	app: false,
	sessions: [] as BankSession[],
	banks: [] as string[],
	busy: false,
	error: '',
	/** The bank page is open in another tab; its return address is to paste here. */
	waiting: false,
	mark: loadMark(),
	/** Operations read from the bank, waiting for Transactions to import them. */
	pending: null as { txs: Transaction[]; ignored: number; fileName: string; accounts: string[]; failed: string[]; mark: SyncMark } | null
});

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	const res = await fetch(path, { ...init, cache: 'no-store', headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' } });
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; message?: unknown };
	if (!res.ok) throw new Error(serverError(body, res.status));
	return body;
}

async function run<T>(task: () => Promise<T>): Promise<T | null> {
	bankState.busy = true;
	bankState.error = '';
	try {
		return await task();
	} catch (e) {
		bankState.error = describeFailure(e);
		return null;
	} finally {
		bankState.busy = false;
	}
}

export async function loadBankStatus(): Promise<void> {
	const s = await call<{ app: boolean; sessions: BankSession[] }>('/__bank/status').catch(() => null);
	bankState.loaded = true;
	if (!s) return;
	bankState.app = s.app;
	bankState.sessions = s.sessions ?? [];
}

export const sessionValid = (s: BankSession | null, now = new Date()): boolean => !!s && s.validUntil > now.toISOString();

/** At least one bank connected and still valid. */
export const anyValid = (list: readonly BankSession[], now = new Date()): boolean => list.some((s) => sessionValid(s, now));

export function saveBankApp(appId: string, privateKey: string): Promise<boolean> {
	return run(async () => {
		const r = await call<{ name: string | null; active: boolean | null }>('/__secrets/bank', { method: 'PUT', body: JSON.stringify({ appId, privateKey }) });
		bankState.app = true;
		if (r.active === false) bankState.error = 'Clé acceptée, mais l’application n’est pas encore active : clique « Link accounts » sur sa page Enable Banking.';
		return true;
	}).then((ok) => !!ok);
}

export function forgetBankApp(): Promise<void> {
	return run(async () => {
		await call('/__secrets/bank', { method: 'DELETE' });
		bankState.app = false;
		bankState.sessions = [];
	}).then(() => undefined);
}

export function loadBanks(): Promise<void> {
	return run(async () => {
		bankState.banks = (await call<{ banks: string[] }>('/__bank/banks')).banks;
	}).then(() => undefined);
}

/**
 * Opens the bank's own sign-in page in a new tab (opened at the click, so no popup blocker). Enable
 * Banking only accepts an https return address, which the local http server cannot answer: that tab
 * ends on an error page whose address (code and state) is pasted back here.
 */
export function connectBank(aspsp: string): Promise<void> {
	const tab = window.open('about:blank', '_blank');
	return run(async () => {
		const { url } = await call<{ url: string }>('/__bank/auth', { method: 'POST', body: JSON.stringify({ aspsp }) });
		if (tab) {
			tab.opener = null;
			tab.location.href = url;
		} else window.location.assign(url);
		bankState.waiting = true;
	}).then(() => {
		if (!bankState.waiting) tab?.close();
	});
}

/** The return address pasted by hand (when the bank came back on a page that did not load). */
export function finishBankByUrl(url: string): Promise<boolean> {
	return run(async () => {
		await call('/__bank/finish', { method: 'POST', body: JSON.stringify({ url: url.trim() }) });
		bankState.waiting = false;
		await loadBankStatus();
		return true;
	}).then((ok) => !!ok);
}

export function disconnectBank(aspsp: string): Promise<void> {
	return run(async () => {
		await call(`/__bank/session?aspsp=${encodeURIComponent(aspsp)}`, { method: 'DELETE' });
		bankState.sessions = bankState.sessions.filter((s) => s.aspsp !== aspsp);
	}).then(() => undefined);
}

/**
 * Reads the bank now (from a week before the last saved sync, or a year back with `full`); the
 * operations wait in `pending` for Transactions. The sync day is saved only once the import is
 * applied (commitBankSync), so an import dropped in the review is read again next time. `onRead`
 * gets the operations read before any page takes them (the automatic update counts the new ones).
 */
export async function syncBank(full = false, now = new Date(), onRead?: (txs: Transaction[]) => void): Promise<number | null> {
	const since = syncSince(full ? null : (bankState.mark?.day ?? null), todayIso());
	noteAttempt(now.getTime());
	const f = await run(() => call<BankFetch>(`/__bank/fetch?since=${since}`, { method: 'POST' }));
	if (!f) return null;
	if (f.failed?.length) bankState.error = f.failed.join(' · ');
	const { txs, ignored } = mapBankTransactions(f);
	onRead?.(txs);
	const balances: SyncMark['balances'] = { ...(f.failed?.length ? bankState.mark?.balances : undefined) };
	for (const a of f.accounts) balances[a.uid] = { balance: a.balance ?? null, date: a.balanceDate ?? null };
	/** A bank not read this time keeps the window open: the sync day stays where it was (or this read's start), so its gap is read next time. */
	const day = f.failed?.length ? (bankState.mark?.day ?? markDayFor(since)) : todayIso();
	bankState.pending = { txs, ignored, fileName: `${f.aspsp} (connexion)`, accounts: f.accounts.map((a) => a.name ?? a.iban ?? a.uid), failed: f.failed ?? [], mark: { day, at: now.getTime(), balances } };
	return txs.length;
}

/** Notes a read as soon as it starts: a refused one spends the banks' daily quota too. */
function noteAttempt(at: number): void {
	attempt = at;
	try {
		localStorage.setItem(ATTEMPT_KEY, String(at));
	} catch {
		return;
	}
}

/** Sync day whose next read starts at `since` (syncSince goes back a week from the sync day). */
function markDayFor(since: string): string {
	const d = new Date(`${since}T12:00:00Z`);
	d.setUTCDate(d.getUTCDate() + 7);
	return d.toISOString().slice(0, 10);
}

/** Saves the sync day once its operations are imported. */
export function commitBankSync(mark: SyncMark): void {
	bankState.mark = mark;
	try {
		localStorage.setItem(SYNC_KEY, JSON.stringify(mark));
	} catch {
	}
}

/**
 * Last automatic read, kept across reloads (`budget:bank-attempt`): a read whose review was left
 * open used to start again at every reload, each one spending the banks' daily PSD2 quota.
 */
const ATTEMPT_KEY = 'budget:bank-attempt';
let attempt = (() => {
	try {
		return Number(localStorage.getItem(ATTEMPT_KEY)) || 0;
	} catch {
		return 0;
	}
})();

/** Automatic read when the last one is older than AUTO_SYNC_MS and the session is valid. */
export function dueForAutoSync(now = Date.now()): boolean {
	const last = Math.max(bankState.mark?.at ?? 0, attempt);
	return anyValid(bankState.sessions) && now - last >= AUTO_SYNC_MS && !bankState.busy && !bankState.pending;
}

/** Bank dialog (#307): one bank's detail, the add flow, or the first registration of the application. */
export const bankUi = $state({ open: false, view: 'bank' as 'bank' | 'add' | 'setup' | 'alma', aspsp: '', added: '' });

export function openBankDialog(view: 'bank' | 'add' | 'setup' | 'alma', aspsp = ''): void {
	bankUi.view = view;
	bankUi.aspsp = aspsp;
	bankUi.added = '';
	bankUi.open = true;
	bankState.error = '';
}

export function closeBankDialog(): void {
	bankUi.open = false;
	bankState.waiting = false;
}
