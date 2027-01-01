/**
 * Meross smart plugs (pure module, shared by the server and the app, testable with tsx). Meross
 * publishes no API: the shapes below are those the open-source clients use (meross-iot in Python,
 * meross-cloud and homebridge-meross in Node), checked against at least two of them:
 * - cloud device list `{ apiStatus: 0, data: [{ uuid, devName, deviceType, onlineStatus, domain }] }`
 *   (domain: the MQTT broker the plug is connected to);
 * - local `Appliance.System.All` → `payload.all.system.hardware.uuid`, `…firmware.innerIp`,
 *   `payload.all.digest.togglex[{ channel, onoff }]`;
 * - `Appliance.Control.Electricity` → `payload.electricity.{ power mW, voltage dV, current mA }`;
 * - `Appliance.Control.ConsumptionX` → `payload.consumptionx[{ date, value Wh }]` (about 30 days).
 * Plus the plug log kept by the app (`budget:maison-plugs`) and the measured loads it gives.
 */

export interface MerossDevice {
	uuid: string;
	name: string;
	/** Model as Meross words it (« mss310 », « mss210 »…). */
	type: string;
	online: boolean;
}

export interface PlugReading {
	uuid: string;
	at: number;
	/** Relay state; null when the plug did not answer. */
	on: boolean | null;
	/** Instant power (W), voltage (V) and current (A); null on a model without metering. */
	watts: number | null;
	volts: number | null;
	amps: number | null;
	/** Daily energy the plug counted itself (Wh), oldest first. */
	days: { date: string; wh: number }[];
	error?: string;
}

export interface PlugInfo {
	uuid: string;
	name: string;
	type: string;
	online: boolean;
	/** Address on the home network, optional (checked against the plug's own id): without it the cloud broker carries the calls. */
	ip: string | null;
	channel: number;
}

const text = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 120;

/** Stored plugs (`budget:maison`.plugs), invalid ones dropped, an IP kept only on the home network. */
export function sanitizePlugs(raw: unknown): PlugInfo[] {
	const plugs: PlugInfo[] = [];
	if (!Array.isArray(raw)) return plugs;
	for (const p of raw) {
		const o = (p ?? {}) as Record<string, unknown>;
		if (!text(o.uuid) || !/^[0-9a-f]{16,40}$/i.test(o.uuid) || plugs.some((x) => x.uuid === o.uuid)) continue;
		plugs.push({
			uuid: o.uuid,
			name: text(o.name) ? o.name : o.uuid,
			type: text(o.type) ? o.type : '',
			online: o.online !== false,
			ip: typeof o.ip === 'string' && isLanAddress(o.ip) ? o.ip.trim() : null,
			channel: typeof o.channel === 'number' && Number.isInteger(o.channel) && o.channel >= 0 && o.channel < 8 ? o.channel : 0
		});
	}
	return plugs;
}

/** Error messages of the cloud API codes met at sign-in and on the device list. */
const API_STATUS: Record<number, string> = {
	1002: 'compte Meross inconnu',
	1004: 'e-mail ou mot de passe Meross refusé',
	1008: 'e-mail non enregistré chez Meross',
	1019: 'session Meross expirée',
	1022: 'session Meross expirée',
	1030: 'mauvaise région Meross',
	1032: 'code de double authentification faux',
	1033: 'code de double authentification requis',
	1200: 'session Meross expirée',
	1301: 'trop de sessions Meross ouvertes'
};

/** Words of a cloud apiStatus (0 = success). */
export const merossStatusText = (status: number, info?: unknown): string => API_STATUS[status] ?? (typeof info === 'string' && info ? info : `réponse Meross ${status}`);

/** Plug models of a device list (relay on a channel), sorted by name. */
export function parseDevList(body: unknown): MerossDevice[] {
	const list = (body as { data?: unknown } | null)?.data;
	if (!Array.isArray(list)) return [];
	const out: MerossDevice[] = [];
	for (const d of list) {
		const o = (d ?? {}) as Record<string, unknown>;
		if (typeof o.uuid !== 'string' || !/^[0-9a-f]{16,40}$/i.test(o.uuid)) continue;
		const type = typeof o.deviceType === 'string' ? o.deviceType : '';
		if (!/^ms[sp]/i.test(type)) continue;
		out.push({ uuid: o.uuid, name: typeof o.devName === 'string' && o.devName.trim() ? o.devName.trim() : type || o.uuid, type, online: o.onlineStatus === 1 });
	}
	return out.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/** MQTT broker of each plug of a device list (uuid → host), only Meross hosts kept. */
export function deviceBrokers(body: unknown): Record<string, string> {
	const list = (body as { data?: unknown } | null)?.data;
	const out: Record<string, string> = {};
	if (!Array.isArray(list)) return out;
	for (const d of list) {
		const o = (d ?? {}) as Record<string, unknown>;
		const host = typeof o.domain === 'string' && o.domain ? o.domain : o.reservedDomain;
		if (typeof o.uuid === 'string' && typeof host === 'string' && /^[a-z0-9.-]+\.meross\.com$/i.test(host)) out[o.uuid] = host.toLowerCase();
	}
	return out;
}

/** Whether a local answer is a failure (method ERROR, or no payload): its message, else null. */
export function localFailure(body: unknown): string | null {
	const b = (body ?? {}) as { header?: { method?: unknown }; payload?: { error?: { detail?: unknown; code?: unknown } } };
	if (!b.header || typeof b.header !== 'object') return 'réponse de la prise illisible';
	if (b.header.method === 'ERROR') {
		const e = b.payload?.error;
		return `la prise refuse (${typeof e?.detail === 'string' ? e.detail : typeof e?.code === 'number' ? `code ${e.code}` : 'erreur'})`;
	}
	return null;
}

/** Identity and relay state of an `Appliance.System.All` answer. */
export function parseSystemAll(body: unknown, channel = 0): { uuid: string; type: string; on: boolean | null; ip: string | null } | null {
	const all = (body as { payload?: { all?: Record<string, unknown> } } | null)?.payload?.all;
	const system = (all?.system ?? {}) as { hardware?: Record<string, unknown>; firmware?: Record<string, unknown> };
	const uuid = system.hardware?.uuid;
	if (typeof uuid !== 'string') return null;
	const toggles = (all?.digest as { togglex?: unknown } | undefined)?.togglex;
	const list = Array.isArray(toggles) ? toggles : toggles && typeof toggles === 'object' ? [toggles] : [];
	const mine = list.find((t) => (t as { channel?: unknown }).channel === channel) as { onoff?: unknown } | undefined;
	return {
		uuid,
		type: typeof system.hardware?.type === 'string' ? system.hardware.type : '',
		on: mine?.onoff === 1 ? true : mine?.onoff === 0 ? false : null,
		ip: typeof system.firmware?.innerIp === 'string' ? system.firmware.innerIp : null
	};
}

/** Power, voltage and current of an `Appliance.Control.Electricity` answer (mW, dV, mA → W, V, A). */
export function parseElectricity(body: unknown): { watts: number; volts: number | null; amps: number | null } | null {
	const e = (body as { payload?: { electricity?: Record<string, unknown> } } | null)?.payload?.electricity;
	if (!e || typeof e.power !== 'number' || !Number.isFinite(e.power) || e.power < 0) return null;
	const num = (x: unknown, div: number) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? Math.round((x / div) * 100) / 100 : null);
	return { watts: Math.round(e.power / 100) / 10, volts: num(e.voltage, 10), amps: num(e.current, 1000) };
}

/** Days of an `Appliance.Control.ConsumptionX` answer (Wh), oldest first. */
export function parseConsumption(body: unknown): { date: string; wh: number }[] {
	const list = (body as { payload?: { consumptionx?: unknown } } | null)?.payload?.consumptionx;
	if (!Array.isArray(list)) return [];
	return list
		.map((x) => x as { date?: unknown; value?: unknown })
		.filter((x): x is { date: string; value: number } => typeof x.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x.date) && typeof x.value === 'number' && Number.isFinite(x.value) && x.value >= 0)
		.map((x) => ({ date: x.date, wh: Math.round(x.value) }))
		.sort((a, b) => a.date.localeCompare(b.date));
}

/** Private IPv4 of the home network (10/8, 172.16/12, 192.168/16): the only addresses the server will call. */
export function isLanAddress(ip: string): boolean {
	const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
	if (!m) return false;
	const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number];
	if ([a, b, c, d].some((x) => x > 255) || d === 0 || d === 255) return false;
	return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/* ---------- Plug log ---------- */

/** Per plug: recent W samples [minute, W] (26 h), half-hour mean W per day (62 days, -1 unknown), Wh per day (400 days). */
export interface PlugHistory {
	r: [number, number][];
	hh: Record<string, number[]>;
	d: Record<string, number>;
}

export type PlugLog = Record<string, PlugHistory>;

const RECENT_MIN = 26 * 60;
const HALF_HOUR_DAYS = 62;
const ENERGY_DAYS = 400;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');
const localDay = (ms: number) => {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/** Stored plug log, invalid entries dropped. */
export function sanitizePlugLog(raw: unknown): PlugLog {
	const out: PlugLog = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [uuid, v] of Object.entries(raw as Record<string, unknown>)) {
		const o = (v ?? {}) as Record<string, unknown>;
		const r = Array.isArray(o.r) ? o.r.filter((p): p is [number, number] => Array.isArray(p) && Number.isInteger(p[0]) && typeof p[1] === 'number' && p[1] >= 0) : [];
		const hh: Record<string, number[]> = {};
		if (o.hh && typeof o.hh === 'object') for (const [day, s] of Object.entries(o.hh as Record<string, unknown>)) if (DAY_RE.test(day) && Array.isArray(s) && s.length === 48 && s.every((x) => typeof x === 'number')) hh[day] = s as number[];
		const d: Record<string, number> = {};
		if (o.d && typeof o.d === 'object') for (const [day, wh] of Object.entries(o.d as Record<string, unknown>)) if (DAY_RE.test(day) && typeof wh === 'number' && wh >= 0) d[day] = wh;
		out[uuid] = { r, hh, d };
	}
	return out;
}

/** Local day and half hour index of a minute since the epoch. */
function localSlot(minute: number): [string, number] {
	const at = new Date(minute * 60_000);
	return [localDay(minute * 60_000), at.getHours() * 2 + (at.getMinutes() >= 30 ? 1 : 0)];
}

/**
 * Log with new readings: each W sample kept 26 hours; every half hour over before `now` and begun
 * inside that window gets the mean of its samples (5-minute samples of the instant power: an
 * estimate of the average draw, close for long loads like a dehumidifier, rough for short ones);
 * the plug's own daily Wh counter is copied as given. On the autumn clock change the two local
 * half hours of the same name add up (the day keeps its energy).
 */
export function addPlugReadings(log: PlugLog, readings: readonly PlugReading[], now: number): PlugLog {
	const out: PlugLog = { ...log };
	const nowMin = Math.floor(now / 60_000);
	for (const r of readings) {
		const before = out[r.uuid] ?? { r: [], hh: {}, d: {} };
		const samples = new Map(before.r.map((p) => [p[0], p[1]]));
		if (r.watts !== null) samples.set(Math.floor(r.at / 60_000), r.watts);
		const recent = [...samples].filter(([m]) => m >= nowMin - RECENT_MIN).sort((a, b) => a[0] - b[0]);
		const hh = { ...before.hh };
		const buckets = new Map<number, number[]>();
		for (const [m, w] of recent) {
			const start = Math.floor(m / 30) * 30;
			if (start < nowMin - RECENT_MIN || start + 30 > nowMin) continue;
			buckets.set(start, [...(buckets.get(start) ?? []), w]);
		}
		const slots = new Map<string, number>();
		for (const [start, ws] of buckets) {
			const [day, slot] = localSlot(start);
			const twin = localSlot(start - 60);
			if (twin[0] === day && twin[1] === slot && start - 60 < nowMin - RECENT_MIN) continue;
			const key = `${day} ${slot}`;
			slots.set(key, (slots.get(key) ?? 0) + Math.round(ws.reduce((s, w) => s + w, 0) / ws.length));
		}
		for (const [key, w] of slots) {
			const [day, slot] = key.split(' ') as [string, string];
			const row = [...(hh[day] ?? Array.from({ length: 48 }, () => -1))];
			row[Number(slot)] = w;
			hh[day] = row;
		}
		const d = { ...before.d };
		for (const x of r.days) d[x.date] = x.wh;
		const oldestHh = localDay(now - HALF_HOUR_DAYS * 86_400_000);
		const oldestD = localDay(now - ENERGY_DAYS * 86_400_000);
		out[r.uuid] = {
			r: recent,
			hh: Object.fromEntries(Object.entries(hh).filter(([day]) => day >= oldestHh)),
			d: Object.fromEntries(Object.entries(d).filter(([day]) => day >= oldestD))
		};
	}
	return out;
}

/**
 * Average W per half hour of a day drawn by the logged plugs (all, or those listed), the same
 * shape as Énergie's measuredLoads; null when none of them knows a half hour of that day.
 */
export function plugLoads(log: PlugLog, day: string, uuids?: readonly string[]): number[] | null {
	const out = Array.from({ length: 48 }, () => 0);
	let any = false;
	for (const [uuid, h] of Object.entries(log)) {
		if (uuids && !uuids.includes(uuid)) continue;
		const row = h.hh[day];
		if (!row) continue;
		row.forEach((w, i) => {
			if (w < 0) return;
			any = true;
			out[i] = out[i]! + w;
		});
	}
	return any ? out : null;
}
