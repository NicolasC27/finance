/**
 * SwitchBot Cloud API v1.1 bodies (pure module, shared by the server and the app, testable with
 * tsx): the device list and the status of a thermo-hygrometer, read as the app needs them. Only
 * measured values are kept (temperature, humidity, battery); nothing is guessed.
 * Reference: github.com/OpenWonderLabs/SwitchBotAPI (statusCode 100 = success).
 */

export interface SwitchbotDevice {
	id: string;
	name: string;
	/** Device type as the API words it (« Meter », « MeterPlus », « WoIOSensor », « Hub 2 »…). */
	type: string;
}

/** One reading of a sensor: °C, %RH and battery % as measured; `at` in ms since the epoch. */
export interface ClimateReading {
	id: string;
	temperature: number | null;
	humidity: number | null;
	battery: number | null;
	at: number;
}

/** A sensor with its latest reading, as the server hands it to the app. */
export type ClimateSensor = SwitchbotDevice & Omit<ClimateReading, 'id'> & { outdoor: boolean };

/** Types that measure temperature and humidity: meters, the outdoor meter, Hub 2 and Hub 3. */
const CLIMATE_TYPE = /meter|woiosensor|^hub ?[23]$/i;
/** The outdoor meter (IP65): marked outdoor without asking. */
const OUTDOOR_TYPE = /woiosensor|outdoor/i;

/** Whether a device type reports temperature and humidity. */
export const isClimateType = (type: string): boolean => CLIMATE_TYPE.test(type.trim());

/** Whether a device type is the outdoor meter. */
export const isOutdoorType = (type: string): boolean => OUTDOOR_TYPE.test(type);

/** Message of a body whose statusCode is not 100, null on success. */
export function switchbotFailure(body: unknown): string | null {
	const b = (body && typeof body === 'object' ? body : {}) as { statusCode?: unknown; message?: unknown };
	if (b.statusCode === 100) return null;
	const code = typeof b.statusCode === 'number' ? b.statusCode : 0;
	const known: Record<number, string> = { 151: 'type d’appareil non pris en charge', 152: 'appareil introuvable', 160: 'commande non prise en charge', 161: 'appareil hors ligne', 171: 'hub hors ligne', 190: 'erreur interne de l’appareil' };
	return known[code] ?? (typeof b.message === 'string' && b.message ? b.message : `réponse SwitchBot ${code || 'illisible'}`);
}

/** Climate devices of a GET /devices body (cloud service on), sorted by name. */
export function parseDeviceList(body: unknown): SwitchbotDevice[] {
	const list = (body as { body?: { deviceList?: unknown } } | null)?.body?.deviceList;
	if (!Array.isArray(list)) return [];
	const out: SwitchbotDevice[] = [];
	for (const d of list) {
		if (!d || typeof d !== 'object') continue;
		const { deviceId, deviceName, deviceType, enableCloudService } = d as Record<string, unknown>;
		if (typeof deviceId !== 'string' || typeof deviceType !== 'string' || !isClimateType(deviceType) || enableCloudService === false) continue;
		out.push({ id: deviceId, name: typeof deviceName === 'string' && deviceName.trim() ? deviceName.trim() : deviceId, type: deviceType });
	}
	return out.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

const finite = (x: unknown, min: number, max: number): number | null => (typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max ? x : null);

/** Reading of a GET /devices/{id}/status body; null when it carries neither temperature nor humidity. */
export function parseStatus(id: string, body: unknown, at: number): ClimateReading | null {
	if (switchbotFailure(body)) return null;
	const b = (body as { body?: Record<string, unknown> } | null)?.body;
	if (!b || typeof b !== 'object') return null;
	const temperature = finite(b.temperature, -40, 80);
	const humidity = finite(b.humidity, 0, 100);
	if (temperature === null && humidity === null) return null;
	return { id, temperature, humidity, battery: finite(b.battery, 0, 100), at };
}
