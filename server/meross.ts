import { createHash, randomBytes } from 'node:crypto';
import { request } from 'node:http';
import { MqttClient, type MqttMessage } from './mqtt.ts';
import { deleteSecret, readSecret, writeSecret } from './trousseau.ts';
import { deviceBrokers, isLanAddress, localFailure, merossStatusText, parseConsumption, parseDevList, parseElectricity, parseSystemAll, type MerossDevice, type PlugReading } from '../src/lib/meross.ts';

/**
 * Meross plugs, SERVER side. There is no official API; this follows what meross-iot, meross-cloud
 * and homebridge-meross do, with Node built-ins only:
 * - cloud sign-in `POST https://<domain>/v1/Auth/signIn`, JSON body { params, sign, timestamp,
 *   nonce }: params = base64(JSON { email, password: md5(password), encryption: 1, agree: 1,
 *   accountCountryCode, mobileInfo }), sign = md5(SECRET + timestamp ms + nonce + params), SECRET =
 *   « 23x17ahWarFH6w29 » (the app's own, public in those projects); apiStatus 1030 gives the
 *   account's region in data.domain. The answer carries the token (device list) and the KEY that
 *   signs local messages;
 * - device list `POST /v1/Device/devList` signed the same way, Authorization « Basic <token> »;
 * - a message { header: { from, messageId, method, namespace, payloadVersion: 1, sign:
 *   md5(messageId + key + timestamp s), timestamp, triggerSrc, uuid }, payload } goes either
 *   - on the LAN when the user typed the plug's IP: `POST http://<plug ip>/config`. Plugs answer
 *     HTTP a strict parser may refuse, so the request goes through node:http with the lenient
 *     parser, as homebridge-meross does with axios. Recent firmwares encrypt this channel and drop
 *     the request: the call then falls back to the cloud;
 *   - through the cloud MQTT broker the device list names for the plug (`domain`, TLS 443): user
 *     = userid, password = md5(userid + key), client id `app:<appId>`; published on
 *     `/appliance/<uuid>/subscribe`, answered on `/app/<userid>-<appId>/subscribe` (header.from).
 * The keyring entry (secret=meross) holds the e-mail, the md5 of the password (all the sign-in
 * needs: the password itself is never stored) and the session; none of it goes to the browser.
 * The session is read from the keyring once and kept in memory until it is saved again or forgotten.
 */

export const MEROSS_SECRET = '23x17ahWarFH6w29';
const DEFAULT_DOMAIN = 'iotx-eu.meross.com';
const APP_HEADERS = { AppVersion: '3.22.4', AppType: 'iOS', AppLanguage: 'en', vender: 'meross', 'User-Agent': 'intellect_socket/3.22.4 (iPhone; iOS 17.2; Scale/2.00)' };
const TIMEOUT_MS = 15_000;
const LOCAL_TIMEOUT_MS = 6_000;
const CLOUD_TIMEOUT_MS = 8_000;
/** A broker line left unused this long is closed (the page and the automation poll every minute). */
const CLOUD_IDLE_MS = 5 * 60_000;
/** After a failed LAN call, the cloud carries that plug's calls this long before the LAN is tried again. */
const LOCAL_RETRY_MS = 30 * 60_000;
const DEVICES_TTL_MS = 3_600_000;
const space = () => process.env.BUDGET_DB_NOM ?? 'principale';
const entry = () => ({ secret: 'meross', espace: space() });

/** `refused`: the plug answered with an error (a namespace it does not know…); `plug`: no usable answer. */
export type MerossFailure = 'no-account' | 'credentials' | 'mfa' | 'down' | 'plug' | 'refused' | 'request';

export class MerossError extends Error {
	readonly code: MerossFailure;
	constructor(code: MerossFailure, message: string) {
		super(message);
		this.code = code;
	}
}

interface Session {
	email: string;
	/** md5 hex of the password, what the sign-in sends. */
	password: string;
	key: string;
	token: string;
	userId: string;
	domain: string;
}

/** A plug as the app configures it: its id, the IP typed by the user (optional) and the relay channel. */
export interface PlugTarget {
	uuid: string;
	ip: string | null;
	channel: number;
}

const md5 = (s: string) => createHash('md5').update(s, 'utf8').digest('hex');

/** Signed body of a cloud call (pure, for the tests). */
export function signedBody(params: unknown, timestamp: number, nonce: string): { params: string; sign: string; timestamp: number; nonce: string } {
	const encoded = Buffer.from(JSON.stringify(params), 'utf8').toString('base64');
	return { params: encoded, sign: md5(`${MEROSS_SECRET}${timestamp}${nonce}${encoded}`), timestamp, nonce };
}

/** Signed message to a plug, `from` being where the answer goes (pure, for the tests). */
export function signedMessage(o: { from: string; method: 'GET' | 'SET'; namespace: string; payload: unknown; key: string; uuid: string; messageId: string; timestamp: number }) {
	return {
		header: { from: o.from, messageId: o.messageId, method: o.method, namespace: o.namespace, payloadVersion: 1, sign: md5(`${o.messageId}${o.key}${o.timestamp}`), timestamp: o.timestamp, triggerSrc: 'iOSLocal', uuid: o.uuid },
		payload: o.payload
	};
}

/** Signed local message to a plug (pure, for the tests). */
export function localMessage(o: { method: 'GET' | 'SET'; namespace: string; payload: unknown; key: string; ip: string; uuid: string; messageId: string; timestamp: number }) {
	return signedMessage({ ...o, from: `http://${o.ip}/config` });
}

/** Sign-in parameters (password already hashed). */
export function signInParams(email: string, passwordMd5: string, mfaCode?: string): Record<string, unknown> {
	return {
		email,
		password: passwordMd5,
		encryption: 1,
		agree: 1,
		accountCountryCode: '--',
		mobileInfo: { resolution: '--', carrier: '--', deviceModel: '--', mobileOs: '--', mobileOSVersion: '--', uuid: '--' },
		...(mfaCode ? { mfaCode } : {})
	};
}

const nonce = () => randomBytes(8).toString('hex').toUpperCase();

async function cloud(domain: string, path: string, params: unknown, token = ''): Promise<{ apiStatus: number; info?: unknown; data?: unknown }> {
	let res: Response;
	try {
		res = await fetch(`https://${domain}${path}`, {
			method: 'POST',
			headers: { ...APP_HEADERS, Authorization: `Basic ${token}`, 'content-type': 'application/json' },
			body: JSON.stringify(signedBody(params, Date.now(), nonce())),
			signal: AbortSignal.timeout(TIMEOUT_MS)
		});
	} catch {
		throw new MerossError('down', 'Serveur Meross injoignable.');
	}
	if (!res.ok) throw new MerossError('down', `Serveur Meross en erreur (HTTP ${res.status}).`);
	const body = (await res.json().catch(() => null)) as { apiStatus?: unknown; info?: unknown; data?: unknown } | null;
	if (!body || typeof body.apiStatus !== 'number') throw new MerossError('down', 'Réponse Meross illisible.');
	return body as { apiStatus: number; info?: unknown; data?: unknown };
}

const bareDomain = (d: unknown) => (typeof d === 'string' ? d.replace(/^https?:\/\//, '').replace(/\/.*$/, '') : '');

/** Signs in (following a region redirect at most twice); the session it returns is not stored yet. */
export async function merossSignIn(email: string, passwordMd5: string, mfaCode?: string, domain = DEFAULT_DOMAIN, hops = 0): Promise<Session> {
	const body = await cloud(domain, '/v1/Auth/signIn', signInParams(email, passwordMd5, mfaCode));
	const data = (body.data ?? {}) as Record<string, unknown>;
	if (body.apiStatus === 1030 && hops < 2 && /^[a-z0-9.-]+\.meross\.com$/i.test(bareDomain(data.domain))) return merossSignIn(email, passwordMd5, mfaCode, bareDomain(data.domain), hops + 1);
	if (body.apiStatus === 1033 || body.apiStatus === 1032) throw new MerossError('mfa', `${merossStatusText(body.apiStatus)[0]!.toUpperCase()}${merossStatusText(body.apiStatus).slice(1)}.`);
	if (body.apiStatus !== 0 || typeof data.token !== 'string' || typeof data.key !== 'string') {
		const text = merossStatusText(body.apiStatus, body.info);
		throw new MerossError([1002, 1004, 1008].includes(body.apiStatus) ? 'credentials' : 'down', `Meross : ${text}.`);
	}
	return { email, password: passwordMd5, key: data.key, token: data.token, userId: String(data.userid ?? ''), domain: bareDomain(data.domain) || domain };
}

const isSession = (x: unknown): x is Session => !!x && typeof x === 'object' && ['email', 'password', 'key', 'token', 'domain'].every((k) => typeof (x as Record<string, unknown>)[k] === 'string');

/** Session read from the keyring (undefined: not read yet). */
let session: Session | null | undefined;

async function readSession(): Promise<Session | null> {
	if (session !== undefined) return session;
	const raw = await readSecret(entry());
	let value: Session | null = null;
	try {
		const v: unknown = raw ? JSON.parse(raw) : null;
		value = isSession(v) ? v : null;
	} catch {
		value = null;
	}
	session = value;
	return value;
}

/** Whether a Meross account is stored. */
export const hasMeross = async (): Promise<boolean> => (await readSession()) !== null;

async function saveSession(s: Session): Promise<void> {
	session = undefined;
	closeLines();
	await writeSecret('Budget FinTech — compte Meross', entry(), JSON.stringify(s));
	session = s;
}

let devices: { list: MerossDevice[]; at: number } | null = null;
const noMetering = new Set<string>();
const noCounter = new Set<string>();

/** Signs in with the e-mail and password, lists the plugs, then stores the session. */
export async function connectMeross(email: string, password: string, mfaCode?: string): Promise<MerossDevice[]> {
	const session = await merossSignIn(email.trim(), md5(password), mfaCode?.trim() || undefined);
	const list = await deviceList(session);
	await saveSession(session);
	devices = { list, at: Date.now() };
	return list;
}

export async function forgetMeross(): Promise<void> {
	devices = null;
	brokers = {};
	closeLines();
	noMetering.clear();
	noCounter.clear();
	session = undefined;
	await deleteSecret(entry());
	session = null;
}

async function deviceList(s: Session): Promise<MerossDevice[]> {
	const body = await cloud(s.domain, '/v1/Device/devList', {}, s.token);
	if (body.apiStatus !== 0) throw new MerossError([1019, 1022, 1200].includes(body.apiStatus) ? 'credentials' : 'down', `Meross : ${merossStatusText(body.apiStatus, body.info)}.`);
	if (!Array.isArray(body.data)) throw new MerossError('down', 'Liste des prises Meross illisible.');
	brokers = { ...brokers, ...deviceBrokers(body) };
	return parseDevList(body);
}

/** Plugs of the account (cached an hour); an expired session signs in again once with the stored credentials. */
export async function merossDevices(fresh = false, now = Date.now()): Promise<MerossDevice[]> {
	if (!fresh && devices && now - devices.at < DEVICES_TTL_MS) return devices.list;
	const s = await readSession();
	if (!s) throw new MerossError('no-account', 'Aucun compte Meross relié.');
	let list: MerossDevice[];
	try {
		list = await deviceList(s);
	} catch (e) {
		if (!(e instanceof MerossError) || e.code !== 'credentials') throw e;
		const again = await merossSignIn(s.email, s.password, undefined, s.domain);
		await saveSession(again);
		list = await deviceList(again);
	}
	devices = { list, at: now };
	return list;
}

// ---- Cloud broker ----

/** MQTT host of each plug, from the last device list. */
let brokers: Record<string, string> = {};
const appId = md5(randomBytes(16).toString('hex'));
const lines = new Map<string, Line>();
const answers = new Map<string, { host: string; resolve: (body: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
const replyTopic = (s: Session) => `/app/${s.userId}-${appId}/subscribe`;

function closeLines(): void {
	for (const l of lines.values()) {
		clearTimeout(l.idle);
		l.client.close();
	}
	lines.clear();
}

function onCloudMessage(m: MqttMessage): void {
	let body: { header?: { messageId?: unknown } };
	try {
		body = JSON.parse(m.payload.toString('utf8'));
	} catch {
		return;
	}
	const id = body.header?.messageId;
	const waiting = typeof id === 'string' ? answers.get(id) : undefined;
	if (!waiting || typeof id !== 'string') return;
	answers.delete(id);
	clearTimeout(waiting.timer);
	waiting.resolve(body);
}

/** Open line to a broker (opened on first use, closed after a quiet spell). */
interface Line {
	client: MqttClient;
	ready: Promise<void>;
	idle?: ReturnType<typeof setTimeout>;
}

function line(host: string, s: Session): Line {
	const open = lines.get(host);
	if (open && !open.client.closed) return open;
	const client = new MqttClient(
		{ host, port: 443, clientId: `app:${appId}`, username: s.userId, password: md5(`${s.userId}${s.key}`), topics: [replyTopic(s)] },
		onCloudMessage,
		(error) => {
			if (lines.get(host)?.client === client) lines.delete(host);
			for (const [id, waiting] of answers) {
				if (waiting.host !== host) continue;
				answers.delete(id);
				clearTimeout(waiting.timer);
				waiting.reject(new MerossError('down', error?.message ?? 'Connexion au broker Meross fermée.'));
			}
		}
	);
	const l: Line = { client, ready: client.open() };
	l.ready.catch(() => undefined);
	lines.set(host, l);
	return l;
}

async function brokerOf(uuid: string): Promise<string> {
	if (!brokers[uuid]) await merossDevices(true);
	const host = brokers[uuid];
	if (!host) throw new MerossError('plug', 'Prise absente du compte Meross.');
	return host;
}

/** One signed call through the cloud broker; its answer, or a MerossError in French. */
async function cloudCall(s: Session, uuid: string, method: 'GET' | 'SET', namespace: string, payload: unknown): Promise<unknown> {
	if (!s.userId) throw new MerossError('credentials', 'Session Meross incomplète : relie le compte à nouveau.');
	const host = await brokerOf(uuid);
	const l = line(host, s);
	try {
		await l.ready;
	} catch (e) {
		throw new MerossError('down', e instanceof Error ? e.message : 'Broker Meross injoignable.');
	}
	clearTimeout(l.idle);
	l.idle = setTimeout(() => l.client.close(), CLOUD_IDLE_MS);
	const messageId = randomBytes(16).toString('hex');
	const answer = new Promise<unknown>((resolve, reject) => {
		const timer = setTimeout(() => {
			answers.delete(messageId);
			reject(new MerossError('plug', 'La prise ne répond pas par le cloud Meross (hors ligne ?).'));
		}, CLOUD_TIMEOUT_MS);
		answers.set(messageId, { host, resolve, reject, timer });
	});
	const message = signedMessage({ from: replyTopic(s), method, namespace, payload, key: s.key, uuid, messageId, timestamp: Math.floor(Date.now() / 1000) });
	try {
		l.client.publish(`/appliance/${uuid}/subscribe`, JSON.stringify(message));
	} catch (e) {
		clearTimeout(answers.get(messageId)?.timer);
		answers.delete(messageId);
		throw new MerossError('down', e instanceof Error ? e.message : 'Broker Meross injoignable.');
	}
	const body = await answer;
	const failure = localFailure(body);
	if (failure) throw new MerossError((body as { header?: { method?: unknown } }).header?.method === 'ERROR' ? 'refused' : 'plug', `${failure[0]!.toUpperCase()}${failure.slice(1)}.`);
	return body;
}

/** Plugs whose LAN call failed, until when the cloud carries their calls. */
const localDown = new Map<string, number>();

/** A call to a plug: on the LAN when its IP is known and answers, else through the cloud broker. */
async function plugCall(s: Session, t: PlugTarget, method: 'GET' | 'SET', namespace: string, payload: unknown): Promise<unknown> {
	if (t.ip && (localDown.get(t.uuid) ?? 0) <= Date.now()) {
		try {
			return await localCall(s.key, { ip: t.ip, uuid: t.uuid }, method, namespace, payload);
		} catch (e) {
			if (!(e instanceof MerossError) || e.code !== 'plug') throw e;
			localDown.set(t.uuid, Date.now() + LOCAL_RETRY_MS);
		}
	}
	return cloudCall(s, t.uuid, method, namespace, payload);
}

// ---- LAN ----

function post(ip: string, body: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const req = request({ host: ip, port: 80, path: '/config', method: 'POST', headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }, insecureHTTPParser: true, timeout: LOCAL_TIMEOUT_MS }, (res) => {
			const chunks: Buffer[] = [];
			res.on('data', (c: Buffer) => chunks.push(c));
			res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
			res.on('error', reject);
		});
		req.on('timeout', () => req.destroy(new Error('timeout')));
		req.on('error', reject);
		req.end(body);
	});
}

/** One signed local call to a plug; its answer, or a MerossError in French. */
export async function localCall(key: string, target: { ip: string; uuid: string }, method: 'GET' | 'SET', namespace: string, payload: unknown): Promise<unknown> {
	if (!isLanAddress(target.ip)) throw new MerossError('request', 'Adresse de prise refusée : une IP du réseau local est attendue (192.168…, 10…, 172.16–31…).');
	const message = localMessage({ method, namespace, payload, key, ip: target.ip, uuid: target.uuid, messageId: randomBytes(16).toString('hex'), timestamp: Math.floor(Date.now() / 1000) });
	let text: string;
	try {
		text = await post(target.ip, JSON.stringify(message));
	} catch {
		throw new MerossError('plug', `Prise injoignable à ${target.ip}.`);
	}
	let body: unknown;
	try {
		body = JSON.parse(text);
	} catch {
		throw new MerossError('plug', 'La prise répond dans un format inconnu (micrologiciel chiffré ?).');
	}
	const failure = localFailure(body);
	if (failure) throw new MerossError((body as { header?: { method?: unknown } }).header?.method === 'ERROR' ? 'refused' : 'plug', `${failure[0]!.toUpperCase()}${failure.slice(1)}.`);
	return body;
}

/** Whether a failed call says the plug lacks that function (not worth asking again), unlike a timeout or a network error. */
export const isUnsupported = (e: unknown): boolean => e instanceof MerossError && e.code === 'refused';

async function liveSession(): Promise<Session> {
	const s = await readSession();
	if (!s) throw new MerossError('no-account', 'Aucun compte Meross relié.');
	return s;
}

/** Identity of the plug answering at an IP (to check the address typed by the user). */
export async function probePlug(ip: string): Promise<{ uuid: string; type: string; on: boolean | null }> {
	const body = await localCall((await liveSession()).key, { ip, uuid: '' }, 'GET', 'Appliance.System.All', {});
	const sys = parseSystemAll(body);
	if (!sys) throw new MerossError('plug', 'Cette adresse ne répond pas comme une prise Meross.');
	return { uuid: sys.uuid, type: sys.type, on: sys.on };
}

/** Relay state of a plug (for the dehumidifier rule). */
export async function plugIsOn(t: PlugTarget, s?: Session): Promise<boolean> {
	const sys = parseSystemAll(await plugCall(s ?? (await liveSession()), t, 'GET', 'Appliance.System.All', {}), t.channel);
	if (!sys || sys.on === null) throw new MerossError('plug', 'État de la prise illisible.');
	if (sys.uuid.toLowerCase() !== t.uuid.toLowerCase()) throw new MerossError('plug', `Une autre prise répond à ${t.ip ?? 'cette adresse'} : vérifie son adresse.`);
	return sys.on;
}

/** Switches a plug on or off, once the plug answering at its IP proved to be that one. */
export async function switchPlug(t: PlugTarget, on: boolean, session?: Session): Promise<void> {
	const s = session ?? (await liveSession());
	await plugIsOn(t, s);
	await plugCall(s, t, 'SET', 'Appliance.Control.ToggleX', { togglex: { channel: t.channel, onoff: on ? 1 : 0 } });
}

/**
 * State, instant power and daily energy of a plug; a model without metering gives nulls (asked
 * again only after a restart once the plug refused the function; a timeout is asked again next time).
 */
export async function plugReading(t: PlugTarget, s: Session, now = Date.now()): Promise<PlugReading> {
	const base: PlugReading = { uuid: t.uuid, at: now, on: null, watts: null, volts: null, amps: null, days: [] };
	try {
		base.on = await plugIsOn(t, s);
	} catch (e) {
		return { ...base, error: e instanceof Error ? e.message : String(e) };
	}
	if (!noMetering.has(t.uuid)) {
		try {
			const e = parseElectricity(await plugCall(s, t, 'GET', 'Appliance.Control.Electricity', {}));
			if (e) Object.assign(base, e);
			else noMetering.add(t.uuid);
		} catch (e) {
			if (isUnsupported(e)) noMetering.add(t.uuid);
		}
	}
	if (!noCounter.has(t.uuid)) {
		try {
			base.days = parseConsumption(await plugCall(s, t, 'GET', 'Appliance.Control.ConsumptionX', {}));
		} catch (e) {
			if (isUnsupported(e)) noCounter.add(t.uuid);
		}
	}
	return base;
}

/** Readings of every configured plug, side by side. */
export async function plugReadings(targets: readonly PlugTarget[], now = Date.now()): Promise<PlugReading[]> {
	const s = await liveSession();
	return Promise.all(targets.map((t) => plugReading(t, s, now)));
}

/** A valid plug target from a request body, or null. */
export function cleanTarget(x: unknown): PlugTarget | null {
	const o = (x ?? {}) as Record<string, unknown>;
	if (typeof o.uuid !== 'string' || !/^[0-9a-f]{16,40}$/i.test(o.uuid)) return null;
	const ip = typeof o.ip === 'string' && o.ip.trim() ? o.ip.trim() : null;
	if (ip !== null && !isLanAddress(ip)) return null;
	const channel = typeof o.channel === 'number' && Number.isInteger(o.channel) && o.channel >= 0 && o.channel < 8 ? o.channel : 0;
	return { uuid: o.uuid, ip, channel };
}
