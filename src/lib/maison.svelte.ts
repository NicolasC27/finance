import { persistJson } from './storage';
import { diskState, settleWrites } from './diskStorage';
import { LOCAL_HEADERS, describeFailure, serverError } from './localApi';
import { dailyIndoorMean, sanitizeArchive, sanitizeRecent, type ClimateArchive } from './climate';
import { mergePlugs, mergeSensors, outdoorIds, sanitizeSettings, type MaisonSettings, type PlugInfo } from './maison';
import type { ClimateSensor } from './switchbot';
import { plugLoads, sanitizePlugLog, type MerossDevice, type PlugReading } from './meross';
import { isHueSensor, type HueRoom } from './hue';
import { OVERRIDE_MS, newRule, sanitizeLog, sanitizeRules, type AutomationLog, type DehumidifierRule, type Reason } from './dehumidifier';

/**
 * Maison in the app: SwitchBot and Meross accounts (secrets kept by the local server), the sensors
 * and plugs with their history, polled every 5 minutes while the app is open (the server caches
 * each SwitchBot status, so a second tab costs no extra call; plugs answer on the home network).
 * Keys: `budget:maison` (sensors, plugs and choices), `budget:maison-climate-recent` (26 h of
 * readings), `budget:maison-climate` (hourly means, a year) and `budget:maison-plugs` (W samples,
 * half-hour loads and daily kWh); the history keys are caches, outside undo. The dehumidifier rules
 * (`budget:maison-rules`) are edited here and run by the server, which alone writes their log
 * (`budget:maison-log`, read back through /__maison/automation).
 */

const SETTINGS_KEY = 'budget:maison';
const RECENT_KEY = 'budget:maison-climate-recent';
const ARCHIVE_KEY = 'budget:maison-climate';
const PLUGS_KEY = 'budget:maison-plugs';
const RULES_KEY = 'budget:maison-rules';
const LOG_KEY = 'budget:maison-log';
const POLL_MS = 60_000;

function read<T>(key: string, clean: (raw: unknown) => T): T {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
		return clean(raw ? JSON.parse(raw) : null);
	} catch {
		return clean(null);
	}
}

export const maisonState = $state({
	switchbot: diskState.secrets.switchbot,
	settings: read(SETTINGS_KEY, sanitizeSettings),
	recent: read(RECENT_KEY, sanitizeRecent),
	archive: read(ARCHIVE_KEY, sanitizeArchive),
	/** SwitchBot calls the server made today (the API allows 10 000). */
	calls: 0,
	meross: diskState.secrets.meross,
	hue: diskState.secrets.hue,
	/** Hue rooms of the last poll (this session only). */
	hueRooms: [] as HueRoom[],
	hueHomeGroup: null as string | null,
	hueError: '',
	hueBusy: false,
	plugLog: read(PLUGS_KEY, sanitizePlugLog),
	/** Latest reading of each plug (this session only). */
	plugs: {} as Record<string, PlugReading>,
	merossError: '',
	rules: read(RULES_KEY, sanitizeRules),
	log: read(LOG_KEY, sanitizeLog),
	/** What the server's last pass saw per rule (this session only). */
	ruleStatus: {} as Record<string, { at: number; humidity: number | null; plugOn: boolean | null; reason: Reason | null; error: string }>,
	polledAt: 0,
	error: '',
	busy: false
});

function saveSettings(next: MaisonSettings): void {
	maisonState.settings = next;
	persistJson(SETTINGS_KEY, next);
}

/** Error of a local call, with the server's code (« mfa » asks for the two-factor code). */
export class MaisonCallError extends Error {
	readonly code: string;
	constructor(message: string, code: string) {
		super(message);
		this.code = code;
	}
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
	const res = await fetch(path, { ...init, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store' });
	const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; code?: unknown };
	if (!res.ok) {
		if (body.code === 'no-credentials') maisonState.switchbot = false;
		if (body.code === 'no-account') maisonState.meross = false;
		if (body.code === 'no-bridge') maisonState.hue = false;
		throw new MaisonCallError(serverError(body, res.status), typeof body.code === 'string' ? body.code : '');
	}
	return body;
}

/** Tests the token and secret (device list) then keeps them in the keyring; first poll right after. */
export async function saveSwitchbot(token: string, secret: string): Promise<void> {
	await call('/__secrets/switchbot', { method: 'PUT', body: JSON.stringify({ token, secret }) });
	maisonState.switchbot = true;
	maisonState.error = '';
	await refreshClimate();
}

/** Forgets the SwitchBot account; the history stays. */
export async function forgetSwitchbot(): Promise<void> {
	await call('/__secrets/switchbot', { method: 'DELETE' });
	maisonState.switchbot = false;
}

type Source = 'meross' | 'switchbot' | 'hue' | 'miele';
type Records = {
	at: number;
	pass: number;
	plugs: PlugReading[];
	sensors: ClimateSensor[];
	hueSensors: ClimateSensor[];
	calls: number;
	linked: Partial<Record<Source, boolean>>;
	errors: Partial<Record<Source, { message: string; code: string }>>;
	plugLog: unknown;
	recent: unknown;
	archive: unknown;
};

/** Codes saying an account is no longer linked. */
const UNLINKED = new Set(['no-credentials', 'no-account', 'no-bridge']);
const unlinked = (r: Pick<Records, 'linked' | 'errors'>, s: Source) => r.linked[s] === false || UNLINKED.has(r.errors[s]?.code ?? '');
let appliedPass = -1;

/** Takes what the server recorded: the histories (when a pass ran since), the last readings, the sensors' names and kinds. */
function applyRecords(r: Records): void {
	if (r.pass !== appliedPass) {
		appliedPass = r.pass;
		maisonState.plugLog = sanitizePlugLog(r.plugLog);
		maisonState.recent = sanitizeRecent(r.recent);
		maisonState.archive = sanitizeArchive(r.archive);
	}
	if (r.plugs.length) maisonState.plugs = Object.fromEntries(r.plugs.map((p) => [p.uuid, p]));
	maisonState.calls = r.calls;
	maisonState.polledAt = r.at;
	maisonState.error = r.errors.switchbot?.message ?? '';
	maisonState.merossError = r.errors.meross?.message ?? '';
	if (unlinked(r, 'switchbot')) maisonState.switchbot = false;
	if (unlinked(r, 'meross')) maisonState.meross = false;
	if (unlinked(r, 'hue')) maisonState.hue = false;
	let sensors = maisonState.settings.sensors;
	for (const [list, hue] of [
		[r.sensors, false],
		[r.hueSensors, true]
	] as const) {
		if (!list.length) continue;
		const others = sensors.filter((s) => isHueSensor(s.id) !== hue);
		const polled = mergeSensors(sensors, list);
		sensors = hue ? [...others, ...polled] : [...polled, ...others];
	}
	if (JSON.stringify(sensors) !== JSON.stringify(maisonState.settings.sensors)) saveSettings({ ...maisonState.settings, sensors });
}

/**
 * The histories the local server records (plugs, room sensors) and its last readings; `force` asks
 * it for a reading right now (each SwitchBot sensor at most every 4½ min).
 */
export async function refreshRecords(force = false): Promise<void> {
	if (maisonState.busy && !force) return;
	maisonState.busy = true;
	try {
		applyRecords(await call<Records>('/__maison/records', force ? { method: 'POST' } : undefined));
	} catch (e) {
		maisonState.error = describeFailure(e);
	} finally {
		maisonState.busy = false;
	}
}

/** A reading of every sensor and plug right now. */
export const refreshClimate = (): Promise<void> => refreshRecords(true);

/** Bridges the official discovery service sees on this home's connection. */
export async function discoverHue(): Promise<{ id: string; ip: string; name: string }[]> {
	return (await call<{ bridges: { id: string; ip: string; name: string }[] }>('/__hue/discover')).bridges;
}

/** Pairs the bridge at `ip` (its button pressed just before); first poll right after. */
export async function pairHue(ip: string): Promise<void> {
	await call('/__secrets/hue', { method: 'PUT', body: JSON.stringify({ ip }) });
	maisonState.hue = true;
	maisonState.hueError = '';
	await refreshHue();
}

/** Forgets the bridge; the sensors' history stays. */
export async function forgetHue(): Promise<void> {
	await call('/__secrets/hue', { method: 'DELETE' });
	maisonState.hue = false;
	maisonState.hueRooms = [];
	maisonState.hueHomeGroup = null;
}

/** Rooms and lights (the motion sensors' °C are recorded by the server). */
export async function refreshHue(): Promise<void> {
	if (!maisonState.hue || maisonState.hueBusy) return;
	maisonState.hueBusy = true;
	try {
		const home = await call<{ rooms: HueRoom[]; homeGroupId: string | null; sensors: ClimateSensor[] }>('/__hue/home');
		maisonState.hueRooms = home.rooms;
		maisonState.hueHomeGroup = home.homeGroupId;
		maisonState.hueError = '';
	} catch (e) {
		maisonState.hueError = describeFailure(e);
	} finally {
		maisonState.hueBusy = false;
	}
}

/** Switches or dims a room (or, with the home group, every light); the rooms shown follow at once. */
export async function setHueGroup(id: string, change: { on?: boolean; brightness?: number }): Promise<void> {
	const before = maisonState.hueRooms;
	const all = id === maisonState.hueHomeGroup;
	maisonState.hueRooms = before.map((r) =>
		all || r.groupId === id
			? { ...r, ...(change.on !== undefined ? { on: change.on, lightsOn: change.on ? r.lights : 0 } : {}), ...(change.brightness !== undefined ? { brightness: change.brightness } : {}) }
			: r
	);
	try {
		await call('/__hue/group', { method: 'PUT', body: JSON.stringify({ id, ...change }) });
	} catch (e) {
		maisonState.hueRooms = before;
		throw e;
	}
}

/** Marks a sensor outdoor (left out of the indoor mean) or indoor. */
export function setOutdoor(id: string, outdoor: boolean): void {
	saveSettings({ ...maisonState.settings, sensors: maisonState.settings.sensors.map((s) => (s.id === id ? { ...s, outdoor } : s)) });
}

function savePlugs(devices: readonly MerossDevice[]): void {
	saveSettings({ ...maisonState.settings, plugs: mergePlugs(maisonState.settings.plugs, devices) });
}

/** Signs in to Meross (the server keeps the session and the plug key), then lists the plugs. */
export async function connectMeross(email: string, password: string, mfaCode = ''): Promise<void> {
	const { devices } = await call<{ devices: MerossDevice[] }>('/__secrets/meross', { method: 'PUT', body: JSON.stringify({ email, password, mfaCode }) });
	maisonState.meross = true;
	maisonState.merossError = '';
	savePlugs(devices);
}

/** Forgets the Meross account; plugs and their history stay. */
export async function forgetMeross(): Promise<void> {
	await call('/__secrets/meross', { method: 'DELETE' });
	maisonState.meross = false;
	maisonState.plugs = {};
}

/** Plugs of the account again (names, new plugs). */
export async function refreshMerossDevices(): Promise<void> {
	const { devices } = await call<{ devices: MerossDevice[] }>('/__meross/devices?fresh=1');
	savePlugs(devices);
}

/**
 * Sets the IP of a plug once the plug answering there proves to be that one; null forgets it.
 * Throws a French message when another plug or nothing answers.
 */
export async function setPlugIp(uuid: string, ip: string | null): Promise<void> {
	if (ip) {
		const found = await call<{ uuid: string }>('/__meross/probe', { method: 'POST', body: JSON.stringify({ ip }) });
		if (found.uuid.toLowerCase() !== uuid.toLowerCase()) throw new Error(`Une autre prise Meross répond à ${ip}.`);
	}
	saveSettings({ ...maisonState.settings, plugs: maisonState.settings.plugs.map((p) => (p.uuid === uuid ? { ...p, ip } : p)) });
	if (ip) await refreshRecords(true);
}

/** Removes a plug from the page (its history stays); a later cloud list brings it back. */
export function removePlug(uuid: string): void {
	saveSettings({ ...maisonState.settings, plugs: maisonState.settings.plugs.filter((p) => p.uuid !== uuid) });
}

const target = (p: PlugInfo) => ({ uuid: p.uuid, ip: p.ip, channel: p.channel });

/** The plugs' last readings and history, as the server recorded them. */
export const refreshPlugs = (): Promise<void> => refreshRecords();

/** Switches a plug on or off from the app. */
export async function togglePlug(uuid: string, on: boolean): Promise<void> {
	const p = maisonState.settings.plugs.find((x) => x.uuid === uuid);
	if (!p) return;
	await call('/__meross/toggle', { method: 'PUT', body: JSON.stringify({ ...target(p), on }) });
	const before = maisonState.plugs[uuid];
	if (before) maisonState.plugs = { ...maisonState.plugs, [uuid]: { ...before, on } };
	await Promise.all([refreshRecords(true), refreshAutomation()]);
}

type Snapshot = { log: AutomationLog; status: { rule: string; at: number; humidity: number | null; plugOn: boolean | null; reason: Reason | null; error: string }[] };

function applySnapshot(s: Snapshot): void {
	maisonState.log = sanitizeLog(s.log);
	maisonState.ruleStatus = Object.fromEntries(s.status.map(({ rule, ...rest }) => [rule, rest]));
}

/** The server's switch log and last pass. */
export async function refreshAutomation(): Promise<void> {
	try {
		applySnapshot(await call<Snapshot>('/__maison/automation'));
	} catch {
	}
}

/** Stores the rules, waits for the database to have them, then asks the server for a pass right now. */
async function saveRules(rules: DehumidifierRule[]): Promise<void> {
	maisonState.rules = rules;
	persistJson(RULES_KEY, rules);
	await settleWrites();
	try {
		applySnapshot(await call<Snapshot>('/__maison/run', { method: 'POST' }));
	} catch {
	}
}

/** New dehumidifier rule on a room and a plug, with the off-peak hours set in Énergie. */
export function addRule(sensorId: string, plugUuid: string, offPeak: [number, number]): Promise<void> {
	return saveRules([...maisonState.rules, newRule(`r${Date.now().toString(36)}`, sensorId, plugUuid, offPeak)]);
}

/** Changes a rule (thresholds kept apart by the sanitizer). */
export function updateRule(id: string, patch: Partial<DehumidifierRule>): Promise<void> {
	return saveRules(sanitizeRules(maisonState.rules.map((r) => (r.id === id ? { ...r, ...patch } : r))));
}

export function removeRule(id: string): Promise<void> {
	return saveRules(maisonState.rules.filter((r) => r.id !== id));
}

/** Forces the plug on or off for two hours; null gives the rule back its hand. */
export function forceRule(id: string, on: boolean | null): Promise<void> {
	return updateRule(id, { override: on === null ? null : { on, until: Date.now() + OVERRIDE_MS } });
}

/** Average W per half hour of a day drawn by the plugs (all, or those listed); for Énergie's day split like the Miele cycles. */
export function plugMeasuredLoads(day: string, uuids?: readonly string[]): number[] | null {
	return plugLoads(maisonState.plugLog, day, uuids);
}

/** Daily mean indoor temperature of a day (°C), from the stored hourly means; null when unknown. */
export function indoorMean(day: string, archive: ClimateArchive = maisonState.archive): number | null {
	return dailyIndoorMean(archive, day, outdoorIds(maisonState.settings.sensors));
}

let timer: ReturnType<typeof setTimeout> | null = null;

/** Keeps the readings fresh while the app is open and `active` says the module is on (started once, from the app shell). */
export function watchMaison(active: () => boolean = () => true): () => void {
	const tick = async () => {
		if (active()) await Promise.all([refreshRecords(), refreshAutomation()]);
		timer = setTimeout(tick, POLL_MS);
	};
	void tick();
	return () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};
}
