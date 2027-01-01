/**
 * Whether the money flows are drawn on the « Carte » plane (#233). Kept in this browser's
 * localStorage, outside the `budget:` namespace: those keys are mirrored into the shared database,
 * and showing the ribbons is a choice of one screen.
 */

export const FLOWS_KEY = 'carte:flows';

function stored(): boolean {
	try {
		return localStorage.getItem(FLOWS_KEY) !== '0';
	} catch {
		return true;
	}
}

const flows = $state({ shown: typeof localStorage === 'undefined' ? true : stored() });

export function flowsShown(): boolean {
	return flows.shown;
}

export function toggleFlows(): void {
	flows.shown = !flows.shown;
	try {
		localStorage.setItem(FLOWS_KEY, flows.shown ? '1' : '0');
	} catch {
	}
}
