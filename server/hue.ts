import { request } from 'node:https';
import { connect, type TLSSocket } from 'node:tls';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { isHueId, pairingAnswer, parseHome, type HueHome } from '../src/lib/hue.ts';
import { isLanAddress } from '../src/lib/meross.ts';

/**
 * Philips Hue bridge, SERVER side, through its official local API (CLIP v2, HTTPS on the home
 * network, node:https only). The bridge signs its certificate with the Signify CA, not a public
 * one: the fingerprint seen at pairing is stored and every later call must meet the same one
 * (a device taking over the bridge's address would be refused). The keyring entry (secret=hue)
 * holds the bridge's IP, id, certificate fingerprint and application key; none of it goes to the
 * browser. Finding the bridge uses the official discovery service (bridges seen behind the same
 * public address).
 */

const TIMEOUT_MS = 8_000;
const DISCOVERY_URL = 'https://discovery.meethue.com/';
const space = () => process.env.BUDGET_DB_NOM ?? 'principale';
const entry = () => ({ secret: 'hue', espace: space() });

export type HueFailure = 'no-bridge' | 'link' | 'refused' | 'down' | 'request' | 'certificate';

export class HueError extends Error {
	readonly code: HueFailure;
	constructor(code: HueFailure, message: string) {
		super(message);
		this.code = code;
	}
}

interface Bridge {
	ip: string;
	id: string;
	key: string;
	fingerprint: string;
}

let bridge: Bridge | null | undefined;

async function readBridge(): Promise<Bridge | null> {
	if (bridge !== undefined) return bridge;
	const raw = await readSecret(entry());
	let value: Bridge | null = null;
	try {
		const v = raw ? (JSON.parse(raw) as Partial<Bridge>) : null;
		value = v && typeof v.ip === 'string' && typeof v.id === 'string' && typeof v.key === 'string' && typeof v.fingerprint === 'string' ? (v as Bridge) : null;
	} catch {
		value = null;
	}
	bridge = value;
	return value;
}

export const hasHue = async (): Promise<boolean> => (await readBridge()) !== null;

/** TLS connection to the bridge, its certificate checked against `pin` before anything is sent. */
function secureSocket(ip: string, pin: string | null): Promise<{ socket: TLSSocket; fingerprint: string }> {
	return new Promise((resolve, reject) => {
		const socket = connect({ host: ip, port: 443, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
			const fingerprint = socket.getPeerCertificate()?.fingerprint256 ?? '';
			if (pin !== null && fingerprint !== pin) {
				socket.destroy();
				return reject(new HueError('certificate', 'Le pont Hue ne présente plus le même certificat : relie-le à nouveau (⚙).'));
			}
			resolve({ socket, fingerprint });
		});
		socket.on('timeout', () => socket.destroy(new Error('timeout')));
		socket.on('error', () => reject(new HueError('down', `Pont Hue injoignable à ${ip}.`)));
	});
}

/** One HTTPS call to the bridge; `pin`: fingerprint the certificate must have (null at pairing: returned instead). */
async function call(ip: string, method: 'GET' | 'POST' | 'PUT', path: string, o: { key?: string; body?: unknown; pin: string | null }): Promise<{ status: number; body: unknown; fingerprint: string }> {
	if (!isLanAddress(ip)) throw new HueError('request', 'Adresse du pont refusée : une IP du réseau local est attendue.');
	const { socket, fingerprint } = await secureSocket(ip, o.pin);
	const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
	return new Promise((resolve, reject) => {
		const req = request(
			{
				host: ip,
				port: 443,
				path,
				method,
				createConnection: () => socket,
				timeout: TIMEOUT_MS,
				headers: { ...(o.key ? { 'hue-application-key': o.key } : {}), ...(payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}) }
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on('data', (c: Buffer) => chunks.push(c));
				res.on('end', () => {
					let body: unknown = null;
					try {
						body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
					} catch {
						body = null;
					}
					resolve({ status: res.statusCode ?? 0, body, fingerprint });
				});
				res.on('error', reject);
			}
		);
		req.on('timeout', () => req.destroy(new Error('timeout')));
		req.on('error', () => reject(new HueError('down', `Pont Hue injoignable à ${ip}.`)));
		req.end(payload);
	});
}

/** Bridges the discovery service sees behind this home's address, with their name. */
export async function discoverBridges(): Promise<{ id: string; ip: string; name: string }[]> {
	let found: unknown;
	try {
		const res = await fetch(DISCOVERY_URL, { signal: AbortSignal.timeout(TIMEOUT_MS) });
		found = await res.json();
	} catch {
		throw new HueError('down', 'Service de recherche Hue injoignable : saisis l’adresse du pont.');
	}
	const bridges = (Array.isArray(found) ? found : []).flatMap((b) => {
		const o = (b ?? {}) as { id?: unknown; internalipaddress?: unknown };
		return typeof o.id === 'string' && typeof o.internalipaddress === 'string' && isLanAddress(o.internalipaddress) ? [{ id: o.id, ip: o.internalipaddress }] : [];
	});
	return Promise.all(
		bridges.slice(0, 4).map(async (b) => {
			const config = await call(b.ip, 'GET', '/api/0/config', { pin: null }).catch(() => null);
			const name = (config?.body as { name?: unknown } | null)?.name;
			return { ...b, name: typeof name === 'string' ? name : 'Pont Hue' };
		})
	);
}

/** Pairs with the bridge at `ip` (its link button pressed just before), then stores the key. */
export async function pairHue(ip: string): Promise<void> {
	const config = await call(ip, 'GET', '/api/0/config', { pin: null });
	const id = (config.body as { bridgeid?: unknown } | null)?.bridgeid;
	if (typeof id !== 'string' || !id) throw new HueError('refused', `Aucun pont Hue ne répond à ${ip}.`);
	const res = await call(ip, 'POST', '/api', { body: { devicetype: 'budget_fintech#serveur', generateclientkey: true }, pin: config.fingerprint });
	const answer = pairingAnswer(res.body);
	if ('error' in answer) throw new HueError(answer.error, answer.message);
	const next: Bridge = { ip, id, key: answer.key, fingerprint: config.fingerprint };
	bridge = undefined;
	await writeSecret('Budget FinTech — pont Philips Hue', entry(), JSON.stringify(next));
	bridge = next;
}

export async function forgetHue(): Promise<void> {
	bridge = undefined;
	await deleteSecret(entry());
	bridge = null;
}

async function linked(): Promise<Bridge> {
	const b = await readBridge();
	if (!b) throw new HueError('no-bridge', 'Aucun pont Hue relié.');
	return b;
}

async function resources(b: Bridge, type: string): Promise<unknown> {
	const res = await call(b.ip, 'GET', `/clip/v2/resource/${type}`, { key: b.key, pin: b.fingerprint });
	if (res.status === 403 || res.status === 401) throw new HueError('refused', 'Le pont Hue refuse la clé de l’app : relie-le à nouveau (⚙).');
	if (res.status !== 200) throw new HueError('down', `Pont Hue en erreur (HTTP ${res.status}).`);
	return (res.body as { data?: unknown } | null)?.data ?? [];
}

/** Rooms with their lights, the home switch and the sensors' temperatures. */
export async function hueHome(): Promise<HueHome> {
	const b = await linked();
	const types = ['room', 'grouped_light', 'light', 'device', 'temperature', 'device_power'] as const;
	const data = await Promise.all(types.map((t) => resources(b, t)));
	return parseHome(Object.fromEntries(types.map((t, i) => [t, data[i]])));
}

/** Switches a room (or the whole home) on or off, or sets its brightness (1–100 %). */
export async function setHueGroup(groupId: string, change: { on?: boolean; brightness?: number }): Promise<void> {
	if (!isHueId(groupId)) throw new HueError('request', 'Groupe de lumières inconnu.');
	const body: Record<string, unknown> = {};
	if (typeof change.on === 'boolean') body.on = { on: change.on };
	if (typeof change.brightness === 'number' && Number.isFinite(change.brightness)) body.dimming = { brightness: Math.min(100, Math.max(1, Math.round(change.brightness))) };
	if (!Object.keys(body).length) throw new HueError('request', 'Rien à changer.');
	const b = await linked();
	const res = await call(b.ip, 'PUT', `/clip/v2/resource/grouped_light/${groupId}`, { key: b.key, body, pin: b.fingerprint });
	if (res.status !== 200) {
		const detail = (res.body as { errors?: { description?: unknown }[] } | null)?.errors?.[0]?.description;
		throw new HueError('refused', `Pont Hue : ${typeof detail === 'string' ? detail : `HTTP ${res.status}`}.`);
	}
}
