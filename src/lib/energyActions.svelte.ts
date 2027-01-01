import { persistJson } from './storage';
import { ACTIONS_KEY, sanitizeActions, type EnergyActions } from './energyActions';

/** Ticked insights of Énergie (runes store, persisted in `budget:energy-actions`). */

function load(): EnergyActions {
	try {
		return sanitizeActions(JSON.parse(localStorage.getItem(ACTIONS_KEY) ?? '{}'));
	} catch {
		return {};
	}
}

export const energyActions = $state<{ list: EnergyActions }>({ list: typeof localStorage === 'undefined' ? {} : load() });

/** Ticks an insight (today, its text, the standby it measured) or unticks it. */
export function toggleAction(id: string, tick: { at: string; text: string; baseline: number | null } | null): void {
	const next = { ...energyActions.list };
	if (tick) next[id] = tick;
	else delete next[id];
	energyActions.list = next;
	persistJson(ACTIONS_KEY, next);
}
