import { EMPTY_CRA_IDENTITY, EMPTY_CRA_MONTH, craFileName, type CraIdentity, type CraMonth } from './cra';
import { LOCAL_HEADERS, describeFailure, fetchLocal, serverError } from './localApi';
import { persistJson } from './storage';
import { undoable } from './undo.svelte';

/**
 * Activity report in the browser (#393): each month's days and the fields typed by the user, kept
 * with the other budget data. The private defaults and the signature come from the local server.
 */

const KEY = 'budget:cra';

interface StoredCra {
	identity: Partial<CraIdentity>;
	months: Record<string, CraMonth>;
}

function load(): StoredCra {
	const empty: StoredCra = { identity: {}, months: {} };
	if (typeof localStorage === 'undefined') return empty;
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<StoredCra> | null;
		return v && typeof v === 'object' ? { identity: v.identity ?? {}, months: v.months ?? {} } : empty;
	} catch {
		return empty;
	}
}

export const craState = $state({
	stored: load(),
	defaults: { ...EMPTY_CRA_IDENTITY },
	signature: '',
	loaded: false,
	busy: false,
	error: ''
});

undoable(KEY, () => (craState.stored = load()));

export const persistCra = (): void => void persistJson(KEY, craState.stored);

export const craMonth = (month: string): CraMonth => craState.stored.months[month] ?? EMPTY_CRA_MONTH;

/** Sets the month's days; a slide writes them once, when it ends. */
export function setCraMonth(month: string, next: CraMonth, save = true): void {
	craState.stored.months[month] = next;
	if (save) persistCra();
}

export function craIdentity(): CraIdentity {
	return { ...craState.defaults, ...craState.stored.identity };
}

export function setCraField(field: keyof CraIdentity, value: string): void {
	craState.stored.identity[field] = value;
	persistCra();
}

export async function loadCraSetup(): Promise<void> {
	try {
		const setup = await fetchLocal<{ identity: CraIdentity; signature: string }>('/__portage/cra/setup');
		craState.defaults = setup.identity;
		craState.signature = setup.signature;
	} catch (e) {
		craState.error = describeFailure(e);
	} finally {
		craState.loaded = true;
	}
}

/** Asks the local server for the PDF and downloads it. */
export async function downloadCraPdf(month: string, date: string): Promise<boolean> {
	craState.busy = true;
	craState.error = '';
	try {
		const identity = craIdentity();
		const res = await fetch('/__portage/cra/pdf', { method: 'POST', headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store', body: JSON.stringify({ month, date, identity, data: craMonth(month) }) });
		if (!res.ok) throw new Error(serverError(await res.json().catch(() => ({})), res.status));
		const url = URL.createObjectURL(await res.blob());
		const link = document.createElement('a');
		link.href = url;
		link.download = `${craFileName(month, identity.initials)}.pdf`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
		return true;
	} catch (e) {
		craState.error = describeFailure(e);
		return false;
	} finally {
		craState.busy = false;
	}
}
