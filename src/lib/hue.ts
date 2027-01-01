import type { ClimateSensor } from './switchbot';

/**
 * Philips Hue (pure module, shared by the server and the app, testable with tsx). The bridge's
 * official local API, CLIP v2: `GET https://<bridge>/clip/v2/resource/<type>` with the
 * `hue-application-key` header answers `{ errors: [], data: [...] }`. Resources used:
 * - room `{ id, metadata: { name }, children: [{ rid, rtype: 'device' }], services: [{ rid, rtype: 'grouped_light' }] }`;
 * - grouped_light `{ id, owner: { rid, rtype: 'room' | 'zone' | 'bridge_home' }, on: { on }, dimming: { brightness } }`;
 * - light `{ id, owner: { rid: device }, on: { on } }`;
 * - device `{ id, metadata: { name }, product_data: { product_name } }`;
 * - temperature `{ id, owner: { rid: device }, enabled, temperature: { temperature_report: { temperature, changed } } }`;
 * - device_power `{ owner: { rid: device }, power_state: { battery_level } }`.
 * Pairing: `POST /api { devicetype, generateclientkey: true }` → `[{ success: { username } }]`, or
 * error type 101 while the bridge's link button has not been pressed.
 */

export interface HueRoom {
	id: string;
	name: string;
	/** grouped_light switching the whole room; null for a room without lights. */
	groupId: string | null;
	on: boolean;
	/** 0–100 %, null without dimmable lights. */
	brightness: number | null;
	lightsOn: number;
	lights: number;
}

export interface HueHome {
	rooms: HueRoom[];
	/** grouped_light of every light of the home (« Tout éteindre »). */
	homeGroupId: string | null;
	/** Temperatures of the Hue motion sensors, shaped like the SwitchBot sensors (ids prefixed `hue:`). */
	sensors: ClimateSensor[];
}

export const HUE_PREFIX = 'hue:';
export const isHueSensor = (id: string): boolean => id.startsWith(HUE_PREFIX);
export const isHueId = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id);

type Ref = { rid?: unknown; rtype?: unknown };
type Raw = Record<string, unknown>;
const list = (x: unknown): Raw[] => (Array.isArray(x) ? x.filter((v): v is Raw => !!v && typeof v === 'object') : []);
const refs = (x: unknown): Ref[] => (Array.isArray(x) ? (x as Ref[]) : []);
const nameOf = (r: Raw) => {
	const n = (r.metadata as { name?: unknown } | undefined)?.name;
	return typeof n === 'string' && n.trim() ? n.trim() : '';
};
const ownerOf = (r: Raw) => (r.owner as Ref | undefined)?.rid;

/** Rooms, home switch and sensor temperatures of the bridge's resources. */
export function parseHome(res: { room?: unknown; grouped_light?: unknown; light?: unknown; device?: unknown; temperature?: unknown; device_power?: unknown }): HueHome {
	const groups = list(res.grouped_light);
	const lights = list(res.light);
	const devices = new Map(list(res.device).map((d) => [d.id, d]));
	const battery = new Map(list(res.device_power).map((p) => [ownerOf(p), (p.power_state as { battery_level?: unknown } | undefined)?.battery_level]));
	const rooms = list(res.room)
		.filter((r) => typeof r.id === 'string')
		.map((r): HueRoom => {
			const groupId = refs(r.services).find((s) => s.rtype === 'grouped_light')?.rid;
			const group = groups.find((g) => g.id === groupId);
			const deviceIds = new Set(refs(r.children).filter((c) => c.rtype === 'device').map((c) => c.rid));
			const mine = lights.filter((l) => deviceIds.has(ownerOf(l)));
			const lit = mine.filter((l) => (l.on as { on?: unknown } | undefined)?.on === true).length;
			const b = (group?.dimming as { brightness?: unknown } | undefined)?.brightness;
			return {
				id: r.id as string,
				name: nameOf(r) || 'Pièce',
				groupId: typeof groupId === 'string' && mine.length ? groupId : null,
				on: lit > 0,
				brightness: typeof b === 'number' && Number.isFinite(b) ? Math.round(Math.min(100, Math.max(0, b))) : null,
				lightsOn: lit,
				lights: mine.length
			};
		})
		.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
	const home = groups.find((g) => (g.owner as Ref | undefined)?.rtype === 'bridge_home');
	const sensors = list(res.temperature).flatMap((t): ClimateSensor[] => {
		const report = (t.temperature as { temperature_report?: { temperature?: unknown; changed?: unknown } } | undefined)?.temperature_report;
		const at = typeof report?.changed === 'string' ? Date.parse(report.changed) : NaN;
		if (typeof t.id !== 'string' || t.enabled === false || typeof report?.temperature !== 'number' || !Number.isFinite(at) || report.temperature < -40 || report.temperature > 70) return [];
		const device = devices.get(ownerOf(t));
		const product = (device?.product_data as { product_name?: unknown } | undefined)?.product_name;
		const level = battery.get(ownerOf(t));
		return [
			{
				id: `${HUE_PREFIX}${t.id}`,
				name: (device && nameOf(device)) || 'Capteur Hue',
				type: typeof product === 'string' ? product : 'Hue motion sensor',
				temperature: Math.round(report.temperature * 10) / 10,
				humidity: null,
				battery: typeof level === 'number' && level >= 0 && level <= 100 ? level : null,
				at,
				outdoor: typeof product === 'string' && /outdoor/i.test(product)
			}
		];
	});
	return { rooms, homeGroupId: typeof home?.id === 'string' ? home.id : null, sensors };
}

/** Application key of a pairing answer, or the reason it failed (« link »: button not pressed). */
export function pairingAnswer(body: unknown): { key: string } | { error: 'link' | 'refused'; message: string } {
	const first = Array.isArray(body) ? (body[0] as { success?: { username?: unknown }; error?: { type?: unknown; description?: unknown } }) : null;
	if (typeof first?.success?.username === 'string' && first.success.username) return { key: first.success.username };
	if (first?.error?.type === 101) return { error: 'link', message: 'Appuie sur le bouton rond du pont Hue, puis clique sur Relier dans les 30 secondes.' };
	return { error: 'refused', message: typeof first?.error?.description === 'string' ? `Pont Hue : ${first.error.description}.` : 'Réponse du pont Hue illisible.' };
}
