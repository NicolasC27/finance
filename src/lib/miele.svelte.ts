import { diskState } from './diskStorage';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { sanitizeMiele, isRunning, type MieleAction, type MieleCycle, type MieleDevice, type OpenCycle } from './miele';

/**
 * Miele appliances in the app: the developer client and the account sign-in (secrets kept by the
 * local server), the live state of each appliance and the washing cycles the server logs
 * (`budget:miele`, app open or not): every minute while one runs, every five otherwise.
 */

const KEY = 'budget:miele';
const RUNNING_POLL_MS = 60_000;
const IDLE_POLL_MS = 5 * 60_000;

function load(): { cycles: MieleCycle[]; open: Record<string, OpenCycle> } {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
		return sanitizeMiele(raw ? JSON.parse(raw) : null);
	} catch {
		return sanitizeMiele(null);
	}
}

export const mieleState = $state({
	client: diskState.secrets.mieleClient,
	connected: diskState.secrets.miele,
	devices: [] as MieleDevice[],
	log: load(),
	error: '',
	busy: false
});

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; code?: unknown };
	if (!res.ok) {
		if (body.code === 'no-account' || body.code === 'auth') mieleState.connected = false;
		throw new Error(serverError(body, res.status));
	}
	return body;
}

/** Stores the developer client (id and secret) in the keyring; a new client asks for a new sign-in. */
export async function saveMieleClient(clientId: string, clientSecret: string): Promise<void> {
	await call('/__secrets/miele', { method: 'PUT', body: JSON.stringify({ clientId, clientSecret }) });
	mieleState.client = true;
	mieleState.connected = false;
	mieleState.error = '';
}

/** Sends the browser to the Miele sign-in; it comes back on /energie?miele=ok|erreur|refus. */
export async function connectMiele(): Promise<void> {
	const { url } = await call<{ url: string }>('/__miele/login', { method: 'POST' });
	window.location.assign(url);
}

export async function forgetMiele(): Promise<void> {
	await call('/__secrets/miele', { method: 'DELETE' });
	mieleState.client = false;
	mieleState.connected = false;
	mieleState.devices = [];
}

/** Marks the account signed in after the callback came back with ?miele=ok. */
export function mieleSignedIn(): void {
	mieleState.connected = true;
	mieleState.error = '';
	void refreshMiele(true);
}

/** The appliances' last states and the cycles, as the server recorded them; `force` asks it for a reading now. */
export async function refreshMiele(force = false): Promise<void> {
	if (!mieleState.connected || mieleState.busy) return;
	mieleState.busy = true;
	try {
		const r = await call<{ devices: MieleDevice[]; miele: unknown; linked: { miele?: boolean }; errors: { miele?: { message: string; code: string } } }>('/__maison/records?only=miele', force ? { method: 'POST' } : undefined);
		if (r.devices.length) mieleState.devices = r.devices;
		mieleState.log = sanitizeMiele(r.miele);
		mieleState.error = r.errors.miele?.message ?? '';
		if (r.linked.miele === false || r.errors.miele?.code === 'no-account' || r.errors.miele?.code === 'auth') mieleState.connected = false;
	} catch (e) {
		mieleState.error = describeFailure(e);
	} finally {
		mieleState.busy = false;
	}
}

export async function mieleCommand(id: string, action: MieleAction): Promise<void> {
	await call('/__miele/action', { method: 'PUT', body: JSON.stringify({ id, action }) });
	await refreshMiele(true);
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Keeps the appliance states fresh while the app is open (started once, from the app shell). */
export function watchMiele(): () => void {
	const tick = async () => {
		await refreshMiele();
		timer = setTimeout(tick, mieleState.devices.some(isRunning) ? RUNNING_POLL_MS : IDLE_POLL_MS);
	};
	void tick();
	return () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};
}
