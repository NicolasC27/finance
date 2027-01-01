/**
 * Miele appliances (pure module, shared by the local server and the app): the 3rd Party API device
 * list read into a short state per appliance, and washing cycles logged from it. The API gives the
 * energy and water of a programme only while it runs (EcoFeedback, cumulative values), never a
 * history: a cycle is opened when an appliance starts running and closed, with its highest values,
 * when it stops.
 */

/** Status codes of the API (`state.status.value_raw`). */
export const MIELE_STATUS = { off: 1, on: 2, programmed: 3, waiting: 4, running: 5, pause: 6, end: 7, failure: 8, interrupted: 9, idle: 10, rinseHold: 11, service: 12, notConnected: 255 } as const;
/** Process actions of `PUT /devices/{id}/actions`. */
export const PROCESS_ACTION = { start: 1, stop: 2, pause: 3 } as const;
export type MieleAction = keyof typeof PROCESS_ACTION;

export interface MieleDevice {
	id: string;
	name: string;
	/** Appliance type, as the API words it (« Lave-linge »…). */
	type: string;
	status: number;
	statusLabel: string;
	program: string;
	phase: string;
	/** Minutes left and run so far; null when not given. */
	remaining: number | null;
	elapsed: number | null;
	/** EcoFeedback of the running programme: kWh and litres so far, and the forecast share (0–1). */
	kwh: number | null;
	liters: number | null;
	energyForecast: number | null;
	waterForecast: number | null;
	/** Process actions the appliance accepts now (start needs the remote start switched on at the machine). */
	actions: MieleAction[];
}

export interface MieleCycle {
	device: string;
	name: string;
	program: string;
	/** ISO date-times (local clock of the app). */
	start: string;
	end: string;
	kwh: number | null;
	liters: number | null;
	/** Found already finished (app closed during the run): its hours are a guess, its kWh are not. */
	approximate?: boolean;
}

/** A cycle still running: what is known so far, when it was last seen running and its expected end. */
export type OpenCycle = Omit<MieleCycle, 'end'> & { lastSeen?: string; eta?: string };

const RUNNING: ReadonlySet<number> = new Set([MIELE_STATUS.running, MIELE_STATUS.pause, MIELE_STATUS.rinseHold]);
/** States that say nothing about the programme (off the network, fault): an open cycle stays open. */
const UNKNOWN: ReadonlySet<number> = new Set([MIELE_STATUS.notConnected, MIELE_STATUS.failure, 0]);
export const isRunning = (d: Pick<MieleDevice, 'status'>): boolean => RUNNING.has(d.status);

/** A number of the API: null when absent or the « no value » marker (-32768). */
function value(x: unknown): number | null {
	const v = x && typeof x === 'object' ? (x as Record<string, unknown>).value : x;
	return typeof v === 'number' && Number.isFinite(v) && v !== -32768 ? v : null;
}

const label = (x: unknown): string => {
	if (!x || typeof x !== 'object') return '';
	const l = (x as Record<string, unknown>).value_localized;
	return typeof l === 'string' ? l : typeof l === 'number' ? String(l) : '';
};

const raw = (x: unknown): number | null => {
	const v = x && typeof x === 'object' ? (x as Record<string, unknown>).value_raw : null;
	return typeof v === 'number' && Number.isFinite(v) ? v : null;
};

/** Minutes of an [hours, minutes] pair; null when absent or zero-length markers. */
function minutes(x: unknown): number | null {
	if (!Array.isArray(x) || x.length < 2 || !x.every((n) => typeof n === 'number' && n >= 0)) return null;
	return x[0] * 60 + x[1];
}

/** Device list of `GET /devices` (object keyed by serial number) read into short states, by name. */
export function parseDevices(body: unknown, actions: Readonly<Record<string, unknown>> = {}): MieleDevice[] {
	if (!body || typeof body !== 'object') return [];
	const out: MieleDevice[] = [];
	for (const [id, d] of Object.entries(body as Record<string, unknown>)) {
		if (!d || typeof d !== 'object') continue;
		const ident = ((d as Record<string, unknown>).ident ?? {}) as Record<string, unknown>;
		const state = ((d as Record<string, unknown>).state ?? {}) as Record<string, unknown>;
		const eco = (state.ecoFeedback ?? {}) as Record<string, unknown>;
		const type = label(ident.type);
		const named = typeof ident.deviceName === 'string' && ident.deviceName.trim() ? ident.deviceName.trim() : '';
		const forecast = (x: unknown) => {
			const v = value(x);
			return v === null ? null : v > 1 ? v / 100 : v;
		};
		out.push({
			id,
			name: named || type || id,
			type,
			status: raw(state.status) ?? 0,
			statusLabel: label(state.status),
			program: label(state.ProgramID),
			phase: label(state.programPhase),
			remaining: minutes(state.remainingTime),
			elapsed: minutes(state.elapsedTime),
			kwh: value(eco.currentEnergyConsumption),
			liters: value(eco.currentWaterConsumption),
			energyForecast: forecast(eco.energyForecast),
			waterForecast: forecast(eco.waterForecast),
			actions: readActions(actions[id])
		});
	}
	return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Process actions offered by `GET /devices/{id}/actions`. */
export function readActions(body: unknown): MieleAction[] {
	const list = body && typeof body === 'object' ? (body as Record<string, unknown>).processAction : null;
	if (!Array.isArray(list)) return [];
	return (Object.keys(PROCESS_ACTION) as MieleAction[]).filter((a) => list.includes(PROCESS_ACTION[a]));
}

/**
 * Next cycle log from a fresh device list: a running appliance opens a cycle (started `elapsed`
 * minutes ago when known) or raises its values; an open cycle whose appliance stopped is closed with
 * the final EcoFeedback still shown at the end, at its expected end (last remaining time) or its
 * last sighting, never later than now; an appliance off the network or in fault keeps its cycle open.
 * An appliance found at « end » with its EcoFeedback and no cycle logged for it in the last day
 * (the app was closed during the run) is logged as an approximate cycle ending now.
 */
export function trackCycles(open: Readonly<Record<string, OpenCycle>>, devices: readonly MieleDevice[], now: Date, logged: readonly MieleCycle[] = []): { open: Record<string, OpenCycle>; done: MieleCycle[] } {
	const next: Record<string, OpenCycle> = {};
	const done: MieleCycle[] = [];
	const at = now.toISOString();
	const max = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : Math.max(a, b));
	for (const d of devices) {
		const was = open[d.id];
		if (isRunning(d)) {
			const start = was?.start ?? new Date(now.getTime() - (d.elapsed ?? 0) * 60_000).toISOString();
			const eta = d.remaining !== null ? new Date(now.getTime() + d.remaining * 60_000).toISOString() : was?.eta;
			next[d.id] = { device: d.id, name: d.name, program: d.program || was?.program || '', start, kwh: max(was?.kwh ?? null, d.kwh), liters: max(was?.liters ?? null, d.liters), lastSeen: at, ...(eta ? { eta } : {}) };
		} else if (was && UNKNOWN.has(d.status)) next[d.id] = was;
		else if (!was && d.status === MIELE_STATUS.end && d.kwh !== null && d.elapsed) {
			const dayAgo = new Date(now.getTime() - 86_400_000).toISOString();
			if (!logged.some((c) => c.device === d.id && c.end >= dayAgo))
				done.push({ device: d.id, name: d.name, program: d.program, start: new Date(now.getTime() - d.elapsed * 60_000).toISOString(), end: at, kwh: d.kwh, liters: d.liters, approximate: true });
		}
		else if (was) {
			const { lastSeen, eta, ...cycle } = was;
			const guess = eta ?? lastSeen ?? at;
			const end = guess > at ? at : guess < (lastSeen ?? cycle.start) ? (lastSeen ?? at) : guess;
			done.push({ ...cycle, kwh: max(cycle.kwh, d.kwh), liters: max(cycle.liters, d.liters), end });
		}
	}
	for (const [id, was] of Object.entries(open)) if (!devices.some((d) => d.id === id) && !next[id]) next[id] = was;
	return { open: next, done };
}

/** Stored log checked field by field. */
export function sanitizeMiele(rawLog: unknown): { cycles: MieleCycle[]; open: Record<string, OpenCycle> } {
	const r = (rawLog && typeof rawLog === 'object' ? rawLog : {}) as Record<string, unknown>;
	const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
	const cycle = (x: unknown): MieleCycle | null => {
		const c = x as Record<string, unknown> | null;
		if (!c || typeof c.device !== 'string' || typeof c.start !== 'string' || Number.isNaN(Date.parse(c.start))) return null;
		return {
			device: c.device,
			name: typeof c.name === 'string' ? c.name : c.device,
			program: typeof c.program === 'string' ? c.program : '',
			start: c.start,
			end: typeof c.end === 'string' && !Number.isNaN(Date.parse(c.end)) ? c.end : c.start,
			kwh: num(c.kwh),
			liters: num(c.liters),
			...(c.approximate === true ? { approximate: true } : {})
		};
	};
	const cycles = Array.isArray(r.cycles) ? r.cycles.map(cycle).filter((c): c is MieleCycle => !!c).slice(-2000) : [];
	const open: Record<string, OpenCycle> = {};
	if (r.open && typeof r.open === 'object')
		for (const [id, x] of Object.entries(r.open as Record<string, unknown>)) {
			const c = cycle(x);
			if (c) {
				const { end: _end, ...rest } = c;
				const o = x as Record<string, unknown>;
				const when = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : undefined);
				const lastSeen = when(o.lastSeen);
				const eta = when(o.eta);
				open[id] = { ...rest, ...(lastSeen ? { lastSeen } : {}), ...(eta ? { eta } : {}) };
			}
		}
	return { cycles, open };
}
