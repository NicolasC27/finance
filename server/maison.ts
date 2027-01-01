import { appendLog, decide, sanitizeLog, sanitizeRules, type AutomationLog, type Reason } from '../src/lib/dehumidifier.ts';
import { sanitizePlugs } from '../src/lib/meross.ts';

/**
 * Dehumidifier automation, run by the local server every minute while it runs (app open or not):
 * reads the rules (`budget:maison-rules`) and the plugs' addresses (`budget:maison`) from the
 * encrypted store, the room humidity from SwitchBot (the server's 4½-minute cache, so one call per
 * 5 minutes a rule) and the plug state on the home network, applies `decide`, switches the plug and
 * logs every switch in `budget:maison-log`, a key only the server writes. A plug found in another
 * state than its last logged switch was changed outside the app (its button, the Meross app): that
 * is logged too, so the minimum durations count from it. A switch by hand from the app goes
 * through the same queue as the passes, so a pass never undoes it nor reads it as outside. An
 * override that ends on a paused rule puts the plug back as it was before (once, logged). The I/O
 * comes in as `deps` (tests).
 */

export const RULES_KEY = 'budget:maison-rules';
export const SETTINGS_KEY = 'budget:maison';
export const LOG_KEY = 'budget:maison-log';
export const AUTOMATION_INTERVAL_MS = 60_000;

export interface PlugAddress {
	uuid: string;
	ip: string | null;
	channel: number;
}

export interface AutomationDeps {
	read(key: string): string | null;
	write(key: string, value: string): void;
	humidity(sensorId: string, now: number): Promise<{ humidity: number; at: number } | null>;
	plugOn(plug: PlugAddress): Promise<boolean>;
	setPlug(plug: PlugAddress, on: boolean): Promise<void>;
}

/** What the last run saw and decided for a rule. */
export interface RuleStatus {
	rule: string;
	at: number;
	humidity: number | null;
	humidityAt: number | null;
	plugOn: boolean | null;
	reason: Reason | null;
	error: string;
}

export interface Automation {
	/**
	 * A pass over the rules, queued after the one in progress (which may have read older rules); calls
	 * arriving while one is waiting share it.
	 */
	run(now?: number): Promise<void>;
	/** Switches a plug by hand from the app, in the same queue as the passes, and logs it. */
	switchByHand(plug: PlugAddress, on: boolean, now?: number): Promise<void>;
	snapshot(): { log: AutomationLog; status: RuleStatus[] };
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function readJson(deps: AutomationDeps, key: string): unknown {
	const raw = deps.read(key);
	if (raw === null) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

export function createAutomation(deps: AutomationDeps): Automation {
	const status = new Map<string, RuleStatus>();
	let tail: Promise<void> = Promise.resolve();
	let waiting: Promise<void> | null = null;

	/** Runs tasks one after the other: a pass and a switch by hand never interleave. */
	const exclusive = (task: () => Promise<void>): Promise<void> => {
		const run = tail.then(task);
		tail = run.catch(() => undefined);
		return run;
	};

	const readLog = () => sanitizeLog(readJson(deps, LOG_KEY));

	async function pass(now: number): Promise<void> {
		const rules = sanitizeRules(readJson(deps, RULES_KEY));
		const plugs = sanitizePlugs((readJson(deps, SETTINGS_KEY) as { plugs?: unknown } | null)?.plugs);
		for (const id of status.keys()) if (!rules.some((r) => r.id === id)) status.delete(id);
		let log = readLog();
		const before = JSON.stringify(log);
		const held = Object.fromEntries(Object.entries(log.held).filter(([id]) => rules.some((r) => r.id === id)));
		log = { ...log, held };
		for (const rule of rules) {
			const st: RuleStatus = { rule: rule.id, at: now, humidity: null, humidityAt: null, plugOn: null, reason: null, error: '' };
			status.set(rule.id, st);
			const forced = rule.override && rule.override.until > now ? rule.override : null;
			const hold = log.held[rule.id];
			if (!rule.enabled && !forced && !hold) {
				st.reason = 'disabled';
				continue;
			}
			const p = plugs.find((x) => x.uuid === rule.plugUuid);
			if (!p) {
				st.error = 'Prise retirée de la page (⚙).';
				continue;
			}
			const plug: PlugAddress = { uuid: p.uuid, ip: p.ip, channel: p.channel };
			try {
				st.plugOn = await deps.plugOn(plug);
			} catch (e) {
				st.error = message(e);
				continue;
			}
			const last = log.last[plug.uuid];
			if (last && last.on !== st.plugOn) log = appendLog(log, { at: now, plug: plug.uuid, rule: rule.id, on: st.plugOn, humidity: null, reason: 'outside' });
			if (forced) log = { ...log, held: { ...log.held, [rule.id]: { before: hold?.before ?? st.plugOn, until: forced.until } } };
			else if (hold) {
				const { [rule.id]: _ended, ...rest } = log.held;
				log = { ...log, held: rest };
				if (!rule.enabled) {
					st.reason = 'override-end';
					if (st.plugOn === hold.before) continue;
					try {
						await deps.setPlug(plug, hold.before);
						st.plugOn = hold.before;
						log = appendLog(log, { at: now, plug: plug.uuid, rule: rule.id, on: hold.before, humidity: null, reason: 'override-end' });
					} catch (e) {
						st.error = message(e);
					}
					continue;
				}
			}
			try {
				const h = await deps.humidity(rule.sensorId, now);
				st.humidity = h?.humidity ?? null;
				st.humidityAt = h?.at ?? null;
			} catch (e) {
				st.error = message(e);
			}
			const d = decide(rule, { humidity: st.humidity, humidityAt: st.humidityAt, plugOn: st.plugOn, lastSwitchAt: log.last[plug.uuid]?.at ?? null, now });
			st.reason = d.reason;
			if (d.switchTo === null) continue;
			try {
				await deps.setPlug(plug, d.switchTo);
				st.plugOn = d.switchTo;
				log = appendLog(log, { at: now, plug: plug.uuid, rule: rule.id, on: d.switchTo, humidity: st.humidity, reason: d.reason });
			} catch (e) {
				st.error = message(e);
			}
		}
		if (JSON.stringify(log) !== before) deps.write(LOG_KEY, JSON.stringify(log));
	}

	return {
		run(now) {
			waiting ??= exclusive(() => {
				waiting = null;
				return pass(now ?? Date.now());
			});
			return waiting;
		},
		switchByHand(plug, on, now) {
			return exclusive(async () => {
				await deps.setPlug(plug, on);
				deps.write(LOG_KEY, JSON.stringify(appendLog(readLog(), { at: now ?? Date.now(), plug: plug.uuid, rule: null, on, humidity: null, reason: 'manual' })));
			});
		},
		snapshot() {
			return { log: readLog(), status: [...status.values()] };
		}
	};
}
