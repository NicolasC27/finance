import { isOutdoorType, type ClimateSensor } from './switchbot';
import { sanitizePlugs, type MerossDevice, type PlugInfo } from './meross';

export type { PlugInfo };

/**
 * Maison settings (`budget:maison`, pure module, testable with tsx): the sensors known from the
 * last SwitchBot poll (names, types, battery) and the Meross plugs of the account, so the page shows
 * them offline, and what the user decided about them (outdoor or not, the plug's IP on the home
 * network). Secrets never come here: they stay in the keyring. The server reads the plugs from
 * here to run the dehumidifier rule.
 */

export interface SensorInfo {
	id: string;
	name: string;
	type: string;
	/** Measures outdoors (left out of the indoor mean); the outdoor meter is marked so on first sight. */
	outdoor: boolean;
	battery: number | null;
}

export interface MaisonSettings {
	sensors: SensorInfo[];
	plugs: PlugInfo[];
}

export const EMPTY_SETTINGS: MaisonSettings = { sensors: [], plugs: [] };

const str = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 120;

/** Stored settings, invalid entries dropped. */
export function sanitizeSettings(raw: unknown): MaisonSettings {
	const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
	const sensors: SensorInfo[] = [];
	if (Array.isArray(r.sensors))
		for (const s of r.sensors) {
			const o = (s ?? {}) as Record<string, unknown>;
			if (!str(o.id) || sensors.some((x) => x.id === o.id)) continue;
			const type = str(o.type) ? o.type : '';
			sensors.push({
				id: o.id,
				name: str(o.name) ? o.name : o.id,
				type,
				outdoor: typeof o.outdoor === 'boolean' ? o.outdoor : isOutdoorType(type),
				battery: typeof o.battery === 'number' && o.battery >= 0 && o.battery <= 100 ? o.battery : null
			});
		}
	return { sensors, plugs: sanitizePlugs(r.plugs) };
}

/**
 * Plugs after a cloud list, merged by uuid: names, models and online state from Meross, the IP and
 * channel typed kept; a known plug missing from this answer stays (offline), dropped only when the
 * user removes it.
 */
export function mergePlugs(known: readonly PlugInfo[], listed: readonly MerossDevice[]): PlugInfo[] {
	const kept = known.map((k): PlugInfo => {
		const d = listed.find((x) => x.uuid === k.uuid);
		return d ? { ...k, name: d.name, type: d.type, online: d.online } : { ...k, online: false };
	});
	const added = listed.filter((d) => !known.some((k) => k.uuid === d.uuid)).map((d): PlugInfo => ({ uuid: d.uuid, name: d.name, type: d.type, online: d.online, ip: null, channel: 0 }));
	return [...kept, ...added];
}

/**
 * Sensors after a poll: names, types and battery from the API, the user's outdoor choice kept, a
 * sensor the account no longer lists dropped (its history stays).
 */
export function mergeSensors(known: readonly SensorInfo[], polled: readonly ClimateSensor[]): SensorInfo[] {
	return polled.map((p) => {
		const before = known.find((k) => k.id === p.id);
		return { id: p.id, name: p.name, type: p.type, outdoor: before ? before.outdoor : p.outdoor, battery: p.battery ?? before?.battery ?? null };
	});
}

/** Outdoor sensor ids. */
export const outdoorIds = (sensors: readonly SensorInfo[]): Set<string> => new Set(sensors.filter((s) => s.outdoor).map((s) => s.id));
