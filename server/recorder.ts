import { addPoints, closeHours, sanitizeArchive, sanitizeRecent, toPoint, type ClimatePoint, type RecentClimate } from '../src/lib/climate.ts';
import { addPlugReadings, sanitizePlugLog, sanitizePlugs, type PlugReading } from '../src/lib/meross.ts';
import { isRunning, sanitizeMiele, trackCycles, type MieleDevice } from '../src/lib/miele.ts';
import type { ClimateSensor } from '../src/lib/switchbot.ts';

/**
 * Home readings recorded by the local server while it runs, app open or not, so the history used by
 * the analyses has no hole when no tab is open: the plugs' power and daily counters
 * (`budget:maison-plugs`), the room sensors (SwitchBot and Hue, `budget:maison-climate-recent` and
 * the hourly `budget:maison-climate`) every five minutes, the Miele cycles (`budget:miele`) every
 * minute while one runs. These keys are written by the server only; the app reads them back with
 * the last readings (`snapshot`). The I/O comes in as `deps` (tests).
 */

export const RECORD_KEYS = {
	settings: 'budget:maison',
	plugs: 'budget:maison-plugs',
	recent: 'budget:maison-climate-recent',
	archive: 'budget:maison-climate',
	miele: 'budget:miele'
} as const;
export const RECORD_INTERVAL_MS = 60_000;
/** Plugs and sensors are read at this pace (the SwitchBot cache lasts 4½ minutes). */
export const SLOW_MS = 5 * 60_000;
const MIELE_CYCLES_KEPT = 2000;

export interface RecorderDeps {
	read(key: string): string | null;
	write(key: string, value: string): void;
	/** Readings of the listed plugs; null without a Meross account. */
	plugs(targets: { uuid: string; ip: string | null; channel: number }[], now: number): Promise<PlugReading[] | null>;
	/** SwitchBot sensors and their recent points; null without an account. */
	switchbot(now: number): Promise<{ sensors: ClimateSensor[]; recent: RecentClimate; calls: number } | null>;
	/** Hue sensors; null without a bridge. */
	hue(): Promise<ClimateSensor[] | null>;
	/** Miele appliances; null without an account. */
	miele(): Promise<MieleDevice[] | null>;
}

export type RecordSource = 'meross' | 'switchbot' | 'hue' | 'miele';

/** The last readings, for the app's live view; `pass` grows each time the histories may have changed. */
export interface RecorderSnapshot {
	at: number;
	pass: number;
	plugs: PlugReading[];
	sensors: ClimateSensor[];
	hueSensors: ClimateSensor[];
	devices: MieleDevice[];
	calls: number;
	/** Whether each account is linked, as of its last reading (absent: not read yet). */
	linked: Partial<Record<RecordSource, boolean>>;
	/** Last failure of each source, with the server's code (« auth », « no-account »…). */
	errors: Partial<Record<RecordSource, { message: string; code: string }>>;
}

/** What a pass reads: everything due (`false`), everything now (`true`), or only Miele now. */
export type RecordForce = boolean | 'miele';

export interface Recorder {
	/**
	 * One pass (plugs and sensors when SLOW_MS has passed or forced, Miele when due); a call arriving
	 * meanwhile shares it, or, when forced, runs right after it.
	 */
	run(now?: number, force?: RecordForce): Promise<void>;
	snapshot(): RecorderSnapshot;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function createRecorder(deps: RecorderDeps): Recorder {
	const snap: RecorderSnapshot = { at: 0, pass: 0, plugs: [], sensors: [], hueSensors: [], devices: [], calls: 0, linked: {}, errors: {} };
	let lastSlow = 0;
	let lastMiele = 0;
	let running: Promise<void> | null = null;

	const readJson = (key: string): unknown => {
		const raw = deps.read(key);
		if (raw === null) return null;
		try {
			return JSON.parse(raw);
		} catch {
			return null;
		}
	};
	const attempt = async <T>(source: RecordSource, task: () => Promise<T | null>): Promise<T | null> => {
		try {
			const out = await task();
			snap.linked[source] = out !== null;
			delete snap.errors[source];
			return out;
		} catch (e) {
			const code = e && typeof e === 'object' && typeof (e as { code?: unknown }).code === 'string' ? (e as { code: string }).code : '';
			snap.errors[source] = { message: message(e), code };
			return null;
		}
	};

	async function recordPlugs(now: number): Promise<void> {
		const plugs = sanitizePlugs((readJson(RECORD_KEYS.settings) as { plugs?: unknown } | null)?.plugs);
		if (!plugs.length) return;
		const readings = await attempt('meross', () => deps.plugs(plugs.map((p) => ({ uuid: p.uuid, ip: p.ip, channel: p.channel })), now));
		if (!readings) return;
		snap.plugs = readings;
		const log = addPlugReadings(sanitizePlugLog(readJson(RECORD_KEYS.plugs)), readings.filter((r) => !r.error), now);
		deps.write(RECORD_KEYS.plugs, JSON.stringify(log));
	}

	async function recordClimate(now: number): Promise<void> {
		const [sb, hue] = await Promise.all([attempt('switchbot', () => deps.switchbot(now)), attempt('hue', () => deps.hue())]);
		if (sb) {
			snap.sensors = sb.sensors;
			snap.calls = sb.calls;
		}
		if (hue) snap.hueSensors = hue.map((s) => ({ ...s, at: now }));
		if (!sb && !hue) return;
		const fresh: Record<string, ClimatePoint[]> = { ...(sb?.recent ?? {}) };
		for (const s of [...(sb?.sensors ?? []), ...snap.hueSensors.filter(() => !!hue)]) if (s.at > 0) fresh[s.id] = [...(fresh[s.id] ?? []), toPoint(s)];
		const recent = addPoints(sanitizeRecent(readJson(RECORD_KEYS.recent)), fresh, now);
		deps.write(RECORD_KEYS.recent, JSON.stringify(recent));
		const closed = closeHours(sanitizeArchive(readJson(RECORD_KEYS.archive)), recent, now);
		if (closed.changed) deps.write(RECORD_KEYS.archive, JSON.stringify(closed.archive));
	}

	async function recordMiele(now: number): Promise<void> {
		const devices = await attempt('miele', () => deps.miele());
		lastMiele = now;
		if (!devices) return;
		snap.devices = devices;
		const log = sanitizeMiele(readJson(RECORD_KEYS.miele));
		const { open, done } = trackCycles(log.open, devices, new Date(now), log.cycles);
		if (done.length || JSON.stringify(open) !== JSON.stringify(log.open)) deps.write(RECORD_KEYS.miele, JSON.stringify({ cycles: [...log.cycles, ...done].slice(-MIELE_CYCLES_KEPT), open }));
	}

	async function pass(now: number, force: RecordForce): Promise<void> {
		const slow = force === true || (force === false && now - lastSlow >= SLOW_MS - 5_000);
		if (slow) lastSlow = now;
		const miele = slow || force === 'miele' || snap.devices.some(isRunning) || now - lastMiele >= SLOW_MS - 5_000;
		await Promise.all([slow ? recordPlugs(now) : null, slow ? recordClimate(now) : null, miele ? recordMiele(now) : null]);
		snap.at = now;
		snap.pass++;
	}

	let forced: Promise<void> | null = null;
	let forcedKind: RecordForce = false;
	const start = (now: number, force: RecordForce) => {
		running = pass(now, force).finally(() => (running = null));
		return running;
	};

	return {
		run(now = Date.now(), force = false) {
			if (!running) return start(now, force);
			if (!force) return running;
			if (force === true || !forcedKind) forcedKind = force;
			forced ??= running.then(() => {
				const kind = forcedKind;
				forced = null;
				forcedKind = false;
				return start(Date.now(), kind);
			});
			return forced;
		},
		snapshot: () => structuredClone(snap)
	};
}
