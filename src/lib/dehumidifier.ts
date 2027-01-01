/**
 * Dehumidifier rule (pure module, shared by the server that runs it and the app that edits it,
 * testable with tsx): a Meross plug switched from a SwitchBot room's humidity with hysteresis.
 * On at `onAt` %RH or more, off at `offAt` or less (offAt < onAt), each state held at least its
 * minimum time (the compressor needs it), optionally only during off-peak hours, and a manual
 * override for a while. The rules live in `budget:maison-rules` (edited in the app, read by the
 * server); every switch is logged in `budget:maison-log` (written by the server only).
 */

export interface RuleOverride {
	on: boolean;
	/** End of the override (ms since the epoch). */
	until: number;
}

export interface DehumidifierRule {
	id: string;
	enabled: boolean;
	sensorId: string;
	plugUuid: string;
	onAt: number;
	offAt: number;
	minOnMin: number;
	minOffMin: number;
	offPeakOnly: boolean;
	/** Off-peak half hours [start, end[ (0–48, wrapping past midnight), copied from Énergie when saved. */
	offPeak: [number, number];
	override: RuleOverride | null;
}

export type Reason = 'humid' | 'dry' | 'override' | 'override-end' | 'peak' | 'stale' | 'manual' | 'outside' | 'band' | 'min-on' | 'min-off' | 'disabled' | 'no-reading' | 'wait-off-peak';

export interface Decision {
	/** New plug state, or null to leave it as it is. */
	switchTo: boolean | null;
	reason: Reason;
}

export interface DecisionInput {
	humidity: number | null;
	/** Time of the humidity reading (ms). */
	humidityAt: number | null;
	plugOn: boolean;
	/** Last time the plug changed state (ms), null when unknown. */
	lastSwitchAt: number | null;
	now: number;
}

export interface SwitchLogEntry {
	at: number;
	plug: string;
	rule: string | null;
	on: boolean;
	humidity: number | null;
	reason: Reason;
}

export interface AutomationLog {
	entries: SwitchLogEntry[];
	/** Last known switch of each plug: what the minimum durations count from. */
	last: Record<string, { on: boolean; at: number }>;
	/**
	 * Overrides seen in force, by rule: the plug state before it and its end. When it ends on a
	 * paused rule, the plug goes back to that state (once); on an active rule the rule takes over.
	 */
	held: Record<string, { before: boolean; until: number }>;
}

/** A reading older than this no longer drives the plug. */
export const STALE_MIN = 20;
export const OVERRIDE_MS = 2 * 3_600_000;
const MAX_ENTRIES = 500;

export const DEFAULT_OFF_PEAK_SLOTS: [number, number] = [44, 12];

/** Words of each reason, for the log and the tooltips. */
export function reasonLabel(reason: Reason, rule?: Pick<DehumidifierRule, 'onAt' | 'offAt' | 'minOnMin' | 'minOffMin'>): string {
	switch (reason) {
		case 'humid':
			return rule ? `humidité ≥ ${rule.onAt} %` : 'trop humide';
		case 'dry':
			return rule ? `humidité ≤ ${rule.offAt} %` : 'assez sec';
		case 'override':
			return 'forcé à la main';
		case 'override-end':
			return 'fin du forçage, état d’avant';
		case 'peak':
			return 'fin des heures creuses';
		case 'stale':
			return `capteur muet depuis ${STALE_MIN} min`;
		case 'manual':
			return 'à la main dans l’app';
		case 'outside':
			return 'changé hors de l’app';
		case 'band':
			return rule ? `entre ${rule.offAt} et ${rule.onAt} % : on laisse` : 'dans la plage';
		case 'min-on':
			return rule ? `allumé depuis moins de ${rule.minOnMin} min` : 'durée minimale allumé';
		case 'min-off':
			return rule ? `éteint depuis moins de ${rule.minOffMin} min` : 'durée minimale éteint';
		case 'disabled':
			return 'règle en pause';
		case 'no-reading':
			return 'pas de mesure récente';
		case 'wait-off-peak':
			return 'attend les heures creuses';
	}
}

/** Whether a time falls in an off-peak range of half hours (local clock). */
export function isOffPeakAt(now: number, [start, end]: [number, number]): boolean {
	const d = new Date(now);
	const slot = d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0);
	return start <= end ? slot >= start && slot < end : slot >= start || slot < end;
}

/** What to do now. Pure: the server calls it every minute with what it just read. */
export function decide(rule: DehumidifierRule, s: DecisionInput): Decision {
	const elapsed = (min: number) => s.lastSwitchAt === null || s.now - s.lastSwitchAt >= min * 60_000;
	const keep = (reason: Reason): Decision => ({ switchTo: null, reason });
	if (rule.override && rule.override.until > s.now) return { switchTo: s.plugOn === rule.override.on ? null : rule.override.on, reason: 'override' };
	if (!rule.enabled) return keep('disabled');
	if (s.humidity === null || s.humidityAt === null || s.now - s.humidityAt > STALE_MIN * 60_000) return s.plugOn && elapsed(rule.minOnMin) ? { switchTo: false, reason: 'stale' } : keep('no-reading');
	if (rule.offPeakOnly && !isOffPeakAt(s.now, rule.offPeak)) {
		if (!s.plugOn) return keep('wait-off-peak');
		return elapsed(rule.minOnMin) ? { switchTo: false, reason: 'peak' } : keep('min-on');
	}
	if (s.plugOn) {
		if (s.humidity > rule.offAt) return keep('band');
		return elapsed(rule.minOnMin) ? { switchTo: false, reason: 'dry' } : keep('min-on');
	}
	if (s.humidity < rule.onAt) return keep('band');
	return elapsed(rule.minOffMin) ? { switchTo: true, reason: 'humid' } : keep('min-off');
}

/** A new rule with the defaults: on at 60 %, off at 50 %, 20 minutes each way. */
export function newRule(id: string, sensorId: string, plugUuid: string, offPeak: [number, number] = DEFAULT_OFF_PEAK_SLOTS): DehumidifierRule {
	return { id, enabled: true, sensorId, plugUuid, onAt: 60, offAt: 50, minOnMin: 20, minOffMin: 20, offPeakOnly: false, offPeak, override: null };
}

const int = (x: unknown, min: number, max: number, fallback: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(min, Math.round(x))) : fallback);
const id = (x: unknown): x is string => typeof x === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(x);

/** Stored rules, invalid ones dropped and thresholds kept apart (offAt at least 2 % under onAt). */
export function sanitizeRules(raw: unknown): DehumidifierRule[] {
	if (!Array.isArray(raw)) return [];
	const out: DehumidifierRule[] = [];
	for (const x of raw) {
		const o = (x ?? {}) as Record<string, unknown>;
		if (!id(o.id) || !id(o.sensorId) || !id(o.plugUuid) || out.some((r) => r.id === o.id)) continue;
		const onAt = int(o.onAt, 30, 95, 60);
		const offAt = Math.min(int(o.offAt, 25, 93, 50), onAt - 2);
		const hp = Array.isArray(o.offPeak) && o.offPeak.length === 2 && o.offPeak.every((v) => Number.isInteger(v) && v >= 0 && v <= 48) ? ([o.offPeak[0], o.offPeak[1]] as [number, number]) : DEFAULT_OFF_PEAK_SLOTS;
		const ov = o.override as { on?: unknown; until?: unknown } | null | undefined;
		out.push({
			id: o.id,
			enabled: o.enabled !== false,
			sensorId: o.sensorId,
			plugUuid: o.plugUuid,
			onAt,
			offAt,
			minOnMin: int(o.minOnMin, 0, 240, 20),
			minOffMin: int(o.minOffMin, 0, 240, 20),
			offPeakOnly: o.offPeakOnly === true,
			offPeak: hp,
			override: ov && typeof ov.on === 'boolean' && typeof ov.until === 'number' && Number.isFinite(ov.until) ? { on: ov.on, until: ov.until } : null
		});
	}
	return out;
}

const REASONS: ReadonlySet<string> = new Set(['humid', 'dry', 'override', 'override-end', 'peak', 'stale', 'manual', 'outside', 'band', 'min-on', 'min-off', 'disabled', 'no-reading', 'wait-off-peak']);

/** Stored switch log, invalid entries dropped. */
export function sanitizeLog(raw: unknown): AutomationLog {
	const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
	const entries = (Array.isArray(r.entries) ? r.entries : [])
		.map((x) => (x ?? {}) as Record<string, unknown>)
		.filter((e) => typeof e.at === 'number' && typeof e.plug === 'string' && typeof e.on === 'boolean' && typeof e.reason === 'string' && REASONS.has(e.reason))
		.map((e): SwitchLogEntry => ({ at: e.at as number, plug: e.plug as string, rule: typeof e.rule === 'string' ? e.rule : null, on: e.on as boolean, humidity: typeof e.humidity === 'number' ? e.humidity : null, reason: e.reason as Reason }))
		.slice(-MAX_ENTRIES);
	const last: AutomationLog['last'] = {};
	if (r.last && typeof r.last === 'object')
		for (const [plug, v] of Object.entries(r.last as Record<string, unknown>)) {
			const o = (v ?? {}) as { on?: unknown; at?: unknown };
			if (typeof o.on === 'boolean' && typeof o.at === 'number') last[plug] = { on: o.on, at: o.at };
		}
	const held: AutomationLog['held'] = {};
	if (r.held && typeof r.held === 'object')
		for (const [rule, v] of Object.entries(r.held as Record<string, unknown>)) {
			const o = (v ?? {}) as { before?: unknown; until?: unknown };
			if (typeof o.before === 'boolean' && typeof o.until === 'number') held[rule] = { before: o.before, until: o.until };
		}
	return { entries, last, held };
}

/** Log with one more switch (500 kept), the plug's last switch updated. */
export function appendLog(log: AutomationLog, e: SwitchLogEntry): AutomationLog {
	return { ...log, entries: [...log.entries, e].slice(-MAX_ENTRIES), last: { ...log.last, [e.plug]: { on: e.on, at: e.at } } };
}
