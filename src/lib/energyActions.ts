/**
 * Insights ticked « fait » on Énergie (pure module, testable with tsx), kept in
 * `budget:energy-actions` by insight id: the day it was ticked, its text then (the insight may
 * vanish once acted on) and, for a standby insight, the night low it measured, so the saving since
 * can be measured from the next nights.
 */

export const ACTIONS_KEY = 'budget:energy-actions';
/** Nights after the tick needed to measure, and the smallest drop counted (W: night-to-night noise). */
export const ACTION_MIN_NIGHTS = 3;
export const ACTION_MIN_WATTS = 5;
/** Days a tick hides its insight: past them, the insight shows again if it still holds. */
export const ACTION_KEEP_DAYS = 60;

export interface EnergyAction {
	at: string;
	text: string;
	/** Standby (W) when ticked; null for an insight with nothing to measure. */
	baseline: number | null;
}

export type EnergyActions = Record<string, EnergyAction>;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function sanitizeActions(raw: unknown): EnergyActions {
	const out: EnergyActions = {};
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
	for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
		const o = (v ?? {}) as Record<string, unknown>;
		if (!id || id.length > 120 || typeof o.at !== 'string' || !DAY_RE.test(o.at) || typeof o.text !== 'string') continue;
		out[id] = { at: o.at, text: o.text.slice(0, 300), baseline: typeof o.baseline === 'number' && Number.isFinite(o.baseline) && o.baseline >= 0 ? o.baseline : null };
	}
	return out;
}

/** Whether a tick still hides its insight on `today`. */
export function actionHolds(action: EnergyAction | undefined, today: string): boolean {
	return !!action && Date.parse(`${today}T12:00:00Z`) - Date.parse(`${action.at}T12:00:00Z`) <= ACTION_KEEP_DAYS * 86_400_000;
}

export type ActionEffect =
	| { kind: 'wait'; nights: number }
	| { kind: 'none'; watts: number }
	| { kind: 'saved'; watts: number; euros: number; days: number };

/**
 * Standby saving since the tick: mean night low of the nights after it against the baseline, over
 * the days from the tick to the last night, at `price` €/kWh. Null without baseline or price.
 */
export function standbyEffect(action: EnergyAction, lows: readonly [day: string, watts: number][], price: number | null): ActionEffect | null {
	if (action.baseline === null || price === null || price <= 0) return null;
	const after = lows.filter(([d]) => d > action.at);
	if (after.length < ACTION_MIN_NIGHTS) return { kind: 'wait', nights: ACTION_MIN_NIGHTS - after.length };
	const mean = after.reduce((s, [, w]) => s + w, 0) / after.length;
	const watts = action.baseline - mean;
	if (watts < ACTION_MIN_WATTS) return { kind: 'none', watts };
	const days = Math.round((Date.parse(`${after.at(-1)![0]}T12:00:00Z`) - Date.parse(`${action.at}T12:00:00Z`)) / 86_400_000);
	return { kind: 'saved', watts, euros: (watts * 24 * days * price) / 1000, days };
}
