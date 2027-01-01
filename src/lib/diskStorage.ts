import { warnPersistFailure } from './storage';
import { PREF_KEYS } from './prefs';

/**
 * App data in the PROJECT DATABASE (`donnees/budget.db`, encrypted SQLite,
 * through the vite-plugin-donnees.ts plugin) instead of localStorage.
 *
 * At startup, BEFORE loading the app (main.ts):
 * 1. read every data key (GET /__data);
 * 2. one-time migration: empty database + data in the browser → send the
 *    batch, read it back and compare key by key, and ONLY if everything is
 *    identical, erase the browser copy;
 * 3. `window.localStorage` is replaced by an in-memory storage whose every
 *    write goes to the database (grouped per key, ~300 ms). App code keeps
 *    calling `localStorage` without knowing about the database.
 *
 * Kraken API keys: moved once to the system keyring (the server signs the
 * calls), then erased from the browser. What stays in the browser: the AI
 * relay token and a copy of the theme (no flash before loading). Without a
 * data server (static hosting, old server), everything stays in the browser
 * as before. Server present but database unreachable (locked keyring, access
 * refused…) → 'erreur' mode: the app doesn't start, nothing is written
 * elsewhere.
 *
 * Several tabs: each keeps its copy. Every write carries the version it read;
 * if the data changed elsewhere, the server refuses (409) instead of
 * overwriting, and the tab offers to reload. A background tab whose data
 * changed reloads as soon as it comes back into view.
 */

const ENDPOINT = '/__data';
const HEADERS = { 'x-budget-data': '1' };
const PREFIX = 'budget:';
/** Secrets: never written to the database. */
const SECRET_KEYS: ReadonlySet<string> = new Set(['budget:kraken-keys', 'budget:ia-config']);
/** Former browser Kraken keys, to move to the keyring. */
const KRAKEN_KEYS = 'budget:kraken-keys';
/** Also copied to the browser (anti-flash script in index.html). */
const MIRROR_KEYS: ReadonlySet<string> = new Set(['budget:theme']);
const WRITE_DELAY_MS = 300;
const RETRY_MS = 5000;
/** Browser budget for every keepalive request of a leaving page together (~64 KB). */
const KEEPALIVE_BUDGET = 60_000;
/** Browser copy of the changes a leaving page could not send, replayed at the next load. */
const UNSENT_KEY = 'budget-unsent';

/** Short fingerprint of a raw value (undefined: missing key), to tell later whether the database moved. */
function fingerprint(value: string | undefined): string {
	if (value === undefined) return '-';
	let hash = 0x811c9dc5;
	for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
	return `${value.length}:${(hash >>> 0).toString(36)}`;
}

/** A change kept for the next load, with the database values it was made on top of. */
interface Unsent {
	value: string | null;
	base: string[];
}

export const diskState = {
	/**
	 * 'disk': data in the database; 'browser': localStorage fallback (no data
	 * server); 'erreur': database unreachable, the app doesn't start.
	 */
	mode: 'browser' as 'disk' | 'browser' | 'erreur',
	/** Server-side database path (display). */
	dir: '',
	/** Number of keys migrated from the browser at this startup (0 otherwise). */
	migrated: 0,
	/** Reason when the database is unreachable ('erreur' mode). */
	erreur: '',
	/** Secrets stored server side (keyring): never their value, only their presence. */
	secrets: { kraken: false, linky: false, grdf: false, mieleClient: false, miele: false, switchbot: false, meross: false, hue: false, infoportage: false, swile: false, wawashi: false, lucca: false }
};

/** Equality of two raw values (semantic for JSON). */
function sameValue(a: string | undefined, b: string | undefined): boolean {
	if (a === b) return true;
	if (a === undefined || b === undefined) return false;
	try {
		return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b));
	} catch {
		return false;
	}
}

/** « Changed in another tab » warnings (shown by main.ts). */
let onConflict: ((key: string) => void) | null = null;
let onStale: (() => void) | null = null;
export function onChangesElsewhere(h: { conflit: (key: string) => void; perime: () => void }): void {
	onConflict = h.conflit;
	onStale = h.perime;
}

/** The storage in use once the database is connected (null in browser mode). */
let activeStore: DiskStorage | null = null;

/**
 * Runs a server task after the changes already made and before the next ones (restore points);
 * null when the data is not in the database (browser mode).
 */
export function checkpoint<T>(task: () => Promise<T>): Promise<T> | null {
	return activeStore ? activeStore.checkpoint(task) : null;
}

/** Resolves once every pending write reached the database (immediately in browser mode). */
export function settleWrites(): Promise<void> {
	return activeStore ? activeStore.flush() : Promise.resolve();
}

/** Channel between tabs, opened in the browser only (under Node it would keep the process alive). */
let channel: BroadcastChannel | null = null;

class DiskStorage {
	private dirty = new Set<string>();
	private timer: ReturnType<typeof setTimeout> | null = null;
	/** Pending sends: a write waits for the previous one (otherwise a false conflict with itself). */
	private file: Promise<void> = Promise.resolve();
	private conflits = new Set<string>();
	/** Keys whose request is on its way. */
	private inFlight = new Set<string>();
	/** Fingerprint of what the database holds per key, and of what the request on its way will write. */
	private stored = new Map<string, string>();
	private sending = new Map<string, string>();

	constructor(
		private mem: Map<string, string>,
		private real: Storage,
		/** Server version of each key (null: missing); null = server without version control. */
		private versions: Map<string, string | null> | null
	) {
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden') void this.flush();
		});
		window.addEventListener('pagehide', () => this.leave());
		for (const [key, value] of mem) this.stored.set(key, fingerprint(value));
	}

	/**
	 * The page is leaving: every change not known to be written (waiting, or on its way: the browser
	 * may drop a normal request at unload) is kept in the browser for the next load, next to what the
	 * other tabs kept. Small waiting changes whose key has no request on its way also go at once
	 * (keepalive, within the browser budget in bytes); the next load then finds them written.
	 */
	private leave(): void {
		const now = new Map<string, string | undefined>();
		const later: Record<string, Unsent> = {};
		let budget = KEEPALIVE_BUDGET;
		for (const key of new Set([...this.dirty, ...this.inFlight])) {
			const value = this.mem.get(key);
			const base = [this.sending.get(key), this.stored.get(key) ?? fingerprint(undefined)].filter((b): b is string => !!b);
			later[key] = { value: value ?? null, base: [...new Set(base)] };
			if (!this.dirty.has(key) || this.inFlight.has(key)) continue;
			const size = value === undefined ? 0 : value.length < budget ? new TextEncoder().encode(value).byteLength : budget;
			if (size < budget) {
				budget -= size;
				now.set(key, value);
			}
		}
		if (Object.keys(later).length) {
			try {
				const kept = JSON.parse(this.real.getItem(UNSENT_KEY) ?? '{}') as Record<string, Unsent>;
				this.real.setItem(UNSENT_KEY, JSON.stringify({ ...(kept && typeof kept === 'object' ? kept : {}), ...later }));
			} catch {
			}
		}
		if (now.size) void this.envoyer(true, now);
	}

	/**
	 * Sends the changes the previous page kept for later, when the database still holds what they were
	 * made on top of (otherwise another tab changed the key since: nothing is overwritten).
	 */
	replayUnsent(): void {
		const raw = this.real.getItem(UNSENT_KEY);
		if (!raw) return;
		this.real.removeItem(UNSENT_KEY);
		let list: Record<string, Unsent>;
		try {
			list = JSON.parse(raw) as Record<string, Unsent>;
		} catch {
			return;
		}
		for (const [key, entry] of Object.entries(list)) {
			if (!this.onDisk(key) || !entry || !Array.isArray(entry.base)) continue;
			const current = fingerprint(this.mem.get(key));
			const value = entry.value ?? undefined;
			if (current === fingerprint(value) || !entry.base.includes(current)) continue;
			if (value === undefined) this.mem.delete(key);
			else this.mem.set(key, value);
			this.schedule(key);
		}
	}

	private onDisk(key: string): boolean {
		return key.startsWith(PREFIX) && !SECRET_KEYS.has(key);
	}

	private allKeys(): string[] {
		const keys = [...this.mem.keys()];
		for (let i = 0; i < this.real.length; i++) {
			const k = this.real.key(i);
			if (k && !this.onDisk(k) && !keys.includes(k)) keys.push(k);
		}
		return keys;
	}

	get length(): number {
		return this.allKeys().length;
	}

	key(index: number): string | null {
		return this.allKeys()[index] ?? null;
	}

	getItem(key: string): string | null {
		if (!this.onDisk(key)) return this.real.getItem(key);
		return this.mem.get(key) ?? null;
	}

	setItem(key: string, value: string): void {
		if (!this.onDisk(key)) return this.real.setItem(key, value);
		this.mem.set(key, String(value));
		if (MIRROR_KEYS.has(key)) this.real.setItem(key, String(value));
		this.schedule(key);
	}

	removeItem(key: string): void {
		if (!this.onDisk(key)) return this.real.removeItem(key);
		this.mem.delete(key);
		if (MIRROR_KEYS.has(key)) this.real.removeItem(key);
		this.schedule(key);
	}

	clear(): void {
		for (const k of this.allKeys()) this.removeItem(k);
	}

	private schedule(key: string): void {
		this.dirty.add(key);
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.flush(), WRITE_DELAY_MS);
	}

	/**
	 * Runs `task` (a restore point on the server) in the send queue, right after the changes made so
	 * far and before any later one: a point taken just before an import holds the data without it.
	 */
	checkpoint<T>(task: () => Promise<T>): Promise<T> {
		const pending = new Map([...this.dirty].map((k) => [k, this.mem.get(k)]));
		this.dirty.clear();
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		const run = this.file.then(() => this.envoyer(false, pending)).then(task);
		this.file = run.then(
			() => undefined,
			() => undefined
		);
		return run;
	}

	/** Sends the changed keys after the pending sends. */
	flush(): Promise<void> {
		this.file = this.file.then(() => this.envoyer(false));
		return this.file;
	}

	/**
	 * On a network failure the keys stay queued (retry in 5 s); a conflict is
	 * never resent: a 409 means the key changed in another tab, nothing is
	 * overwritten and the user reloads. Preference keys go without a version:
	 * the last tab wins, a theme or a visit snapshot is never a conflict.
	 * keepalive is only used by a leaving page, for small values (see leave).
	 */
	private async envoyer(keepalive: boolean, given?: Map<string, string | undefined>): Promise<void> {
		if (!given && this.timer) {
			clearTimeout(this.timer);
			this.timer = null;
		}
		const keys = given ? [...given.keys()] : [...this.dirty];
		if (!given) this.dirty.clear();
		let failed = false;
		const written: string[] = [];
		await Promise.all(
			keys.map(async (key) => {
				const value = given ? given.get(key) : this.mem.get(key);
				const headers: Record<string, string> = { ...HEADERS, 'content-type': 'text/plain;charset=utf-8' };
				if (this.versions && !PREF_KEYS.has(key)) headers['x-budget-version'] = this.versions.get(key) ?? '';
				this.inFlight.add(key);
				this.sending.set(key, fingerprint(value));
				try {
					const res = await fetch(`${ENDPOINT}/${encodeURIComponent(key)}`, {
						method: value === undefined ? 'DELETE' : 'PUT',
						headers,
						body: value,
						keepalive
					});
					if (res.status === 409) {
						if (!this.conflits.has(key)) onConflict?.(key);
						this.conflits.add(key);
						return;
					}
					if (!res.ok) throw new Error(String(res.status));
					if (this.versions) {
						const body = (await res.json().catch(() => ({}))) as { version?: unknown };
						this.versions.set(key, typeof body.version === 'string' ? body.version : null);
					}
					this.stored.set(key, fingerprint(value));
					if (given && this.mem.get(key) === value) this.dirty.delete(key);
					written.push(key);
				} catch {
					this.dirty.add(key);
					failed = true;
				} finally {
					this.inFlight.delete(key);
					this.sending.delete(key);
				}
			})
		);
		const data = written.filter((key) => !PREF_KEYS.has(key));
		if (data.length) channel?.postMessage({ type: 'ecrit', keys: data });
		if (failed) {
			warnPersistFailure();
			if (!this.timer) this.timer = setTimeout(() => void this.flush(), RETRY_MS);
		}
	}
}

/** Listens to the other tabs' writes: this copy becomes stale, and a background tab reloads (fresh data) as soon as it comes back. */
function watchOtherTabs(): void {
	if (typeof BroadcastChannel === 'undefined') return;
	channel = new BroadcastChannel('budget-donnees');
	let stale = false;
	channel.addEventListener('message', (e: MessageEvent) => {
		if ((e.data as { type?: string } | null)?.type !== 'ecrit') return;
		if (!stale && document.visibilityState === 'visible') onStale?.();
		stale = true;
	});
	document.addEventListener('visibilitychange', () => {
		if (stale && document.visibilityState === 'visible') location.reload();
	});
}

/** `budget:` keys present in a Storage. */
function budgetKeys(store: Storage): string[] {
	const keys: string[] = [];
	for (let i = 0; i < store.length; i++) {
		const k = store.key(i);
		if (k && k.startsWith(PREFIX)) keys.push(k);
	}
	return keys;
}

type ReadResult = { dir: string; data: Record<string, string>; versions: Record<string, string> | null; secrets: { kraken: boolean; linky: boolean; grdf: boolean; mieleClient: boolean; miele: boolean; switchbot: boolean; meross: boolean; hue: boolean; infoportage: boolean; swile: boolean; wawashi: boolean; lucca: boolean } } | { erreur: string } | null;

/** null: no data server (including an HTML page from static hosting or an old server); { erreur }: server present but database unreachable. */
async function fetchAll(): Promise<ReadResult> {
	let res: Response;
	try {
		res = await fetch(ENDPOINT, { headers: HEADERS, cache: 'no-store' });
	} catch {
		return null;
	}
	if (res.status === 404) return null;
	type ResponseBody = { dir?: string; data?: Record<string, string>; versions?: Record<string, string>; secrets?: { kraken?: boolean; linky?: boolean; grdf?: boolean; mieleClient?: boolean; miele?: boolean; switchbot?: boolean; meross?: boolean; hue?: boolean; infoportage?: boolean; swile?: boolean; wawashi?: boolean; lucca?: boolean }; error?: string; message?: string };
	let body: ResponseBody | null;
	try {
		body = (await res.json()) as ResponseBody | null;
	} catch {
		return res.ok ? null : { erreur: `réponse ${res.status} du serveur` };
	}
	if (!res.ok) return { erreur: body?.message ?? body?.error ?? `erreur ${res.status}` };
	return body && typeof body.data === 'object'
		? { dir: body.dir ?? '', data: body.data, versions: body.versions && typeof body.versions === 'object' ? body.versions : null, secrets: { kraken: body.secrets?.kraken === true, linky: body.secrets?.linky === true, grdf: body.secrets?.grdf === true, mieleClient: body.secrets?.mieleClient === true, miele: body.secrets?.miele === true, switchbot: body.secrets?.switchbot === true, meross: body.secrets?.meross === true, hue: body.secrets?.hue === true, infoportage: body.secrets?.infoportage === true, swile: body.secrets?.swile === true, wawashi: body.secrets?.wawashi === true, lucca: body.secrets?.lucca === true } }
		: null;
}

/**
 * Former browser Kraken keys → system keyring (through the server), then
 * erased from the browser. On failure (server or keyring unavailable) nothing
 * is erased: retried at the next load.
 */
async function migrateKrakenKeys(real: Storage): Promise<void> {
	const raw = real.getItem(KRAKEN_KEYS);
	if (!raw) return;
	try {
		const keys = JSON.parse(raw) as { key?: unknown; secret?: unknown };
		const res = await fetch('/__secrets/kraken', {
			method: 'PUT',
			headers: { ...HEADERS, 'content-type': 'application/json' },
			body: JSON.stringify({ key: keys.key, secret: keys.secret, tester: false })
		});
		if (!res.ok) return;
		real.removeItem(KRAKEN_KEYS);
		diskState.secrets.kraken = true;
	} catch {
	}
}

/**
 * Call once, before the app loads (main.ts). Without a data server the browser
 * stays the storage. The one-time migration from the browser (database
 * without app data) erases nothing on failure, and checks BEFORE erasing by
 * reading back and comparing key by key.
 */
export async function initDiskStorage(): Promise<void> {
	if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
	const real = window.localStorage;
	const disk = await fetchAll();
	if (!disk) return;
	if ('erreur' in disk) {
		diskState.mode = 'erreur';
		diskState.erreur = disk.erreur;
		return;
	}
	const mem = new Map(Object.entries(disk.data));
	let versions: Map<string, string | null> | null = disk.versions ? new Map(Object.entries(disk.versions)) : null;
	diskState.secrets.kraken = disk.secrets.kraken;
	diskState.secrets.linky = disk.secrets.linky;
	diskState.secrets.grdf = disk.secrets.grdf;
	diskState.secrets.mieleClient = disk.secrets.mieleClient;
	diskState.secrets.miele = disk.secrets.miele;
	diskState.secrets.switchbot = disk.secrets.switchbot;
	diskState.secrets.meross = disk.secrets.meross;
	diskState.secrets.hue = disk.secrets.hue;
	diskState.secrets.infoportage = disk.secrets.infoportage;
	diskState.secrets.swile = disk.secrets.swile;
	diskState.secrets.wawashi = disk.secrets.wawashi;
	diskState.secrets.lucca = disk.secrets.lucca;
	await migrateKrakenKeys(real);

	const diskHasData = [...mem.keys()].some((k) => !MIRROR_KEYS.has(k));
	const local = budgetKeys(real).filter((k) => !SECRET_KEYS.has(k));
	if (!diskHasData && local.some((k) => !MIRROR_KEYS.has(k))) {
		const payload: Record<string, string> = {};
		for (const k of local) payload[k] = real.getItem(k) ?? '';
		try {
			const res = await fetch(`${ENDPOINT}/import`, {
				method: 'POST',
				headers: { ...HEADERS, 'content-type': 'application/json' },
				body: JSON.stringify({ data: payload })
			});
			if (!res.ok) return;
		} catch {
			return;
		}
		const check = await fetchAll();
		if (!check || 'erreur' in check || !local.every((k) => sameValue(check.data[k], payload[k]))) return;
		for (const k of local) {
			mem.set(k, payload[k]!);
			if (!MIRROR_KEYS.has(k)) real.removeItem(k);
		}
		if (check.versions) versions = new Map(Object.entries(check.versions));
		diskState.migrated = local.length;
	}

	const store = new DiskStorage(mem, real, versions);
	store.replayUnsent();
	activeStore = store;
	watchOtherTabs();
	Object.defineProperty(window, 'localStorage', { configurable: true, get: () => store });
	diskState.mode = 'disk';
	diskState.dir = disk.dir;
}
