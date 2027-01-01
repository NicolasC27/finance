import { LOCAL_HEADERS, describeFailure, fetchLocal, serverError } from './localApi';
import type { BiavInput, BiavMail } from './biav';

/**
 * AXA payment form 42d (#480), browser side: whether the private tool is there, the filled form
 * of the last preview (PDF, thumbnail, mail text the user may change) and its sending.
 */

export interface SavingsFormPreview extends BiavMail {
	pdf: string;
	thumb: string;
	/** The request the PDF was filled from: a send fills the same form again. */
	input: Omit<BiavInput, 'today'>;
	/** Hint of the number the form was filled with (null: boxes left blank). */
	nir: string | null;
}

export const savingsForm = $state({
	available: false,
	canSend: false,
	checked: false,
	busy: false,
	error: '',
	preview: null as SavingsFormPreview | null,
	sentOn: null as string | null,
	/** Hint of the social security number kept in the keyring (« se termine par 12 »), null when none (#481). */
	nir: null as string | null
});

export async function checkSavingsForm(): Promise<void> {
	if (savingsForm.checked) return;
	try {
		const status = await fetchLocal<{ available: boolean; canSend: boolean; nir?: string | null }>('/__portage/savings-form/status');
		savingsForm.available = status.available;
		savingsForm.canSend = status.canSend;
		savingsForm.nir = status.nir ?? null;
	} catch {
		savingsForm.available = false;
	}
	savingsForm.checked = true;
}

async function post<T>(path: string, payload: Record<string, unknown>, method = 'POST'): Promise<T | null> {
	savingsForm.busy = true;
	savingsForm.error = '';
	try {
		const res = await fetch(path, { method, headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store', body: JSON.stringify(payload) });
		const body = (await res.json().catch(() => ({}))) as T & { error?: unknown };
		if (!res.ok) throw new Error(serverError(body, res.status));
		return body;
	} catch (e) {
		savingsForm.error = describeFailure(e);
		return null;
	} finally {
		savingsForm.busy = false;
	}
}

let latest = 0;

/** Fills and signs the form; the mail text the user changed is kept. */
export async function prepareSavingsForm(input: Omit<BiavInput, 'today'>): Promise<boolean> {
	const pick = ++latest;
	const form = await post<BiavMail & { pdf: string; thumb: string }>('/__portage/savings-form/preview', { ...input });
	if (!form || pick !== latest) return false;
	const kept = savingsForm.preview;
	savingsForm.preview = { ...form, ...(kept ? { subject: kept.subject, body: kept.body } : {}), input, nir: savingsForm.nir };
	return true;
}

export function openSavingsForm(): void {
	if (!savingsForm.preview) return;
	const bytes = Uint8Array.from(atob(savingsForm.preview.pdf), (c) => c.charCodeAt(0));
	const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
	window.open(url, '_blank', 'noopener');
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Saves the filled PDF on the computer. */
export function downloadSavingsForm(fileName: string): void {
	if (!savingsForm.preview) return;
	const bytes = Uint8Array.from(atob(savingsForm.preview.pdf), (c) => c.charCodeAt(0));
	const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
	const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Mails the form as previewed, with its text as it stands; true once the mail has left. */
export async function sendSavingsForm(today: string): Promise<boolean> {
	const draft = savingsForm.preview;
	if (!draft || savingsForm.busy) return false;
	if (!(await post<{ ok: boolean }>('/__portage/savings-form/send', { ...draft.input, subject: draft.subject, body: draft.body }))) return false;
	savingsForm.sentOn = today;
	return true;
}

export function closeSavingsForm(): void {
	latest++;
	savingsForm.preview = null;
	savingsForm.error = '';
}

/** Checks the number and keeps it in the system keyring (never in the app data); true once saved. */
export async function saveNir(nir: string): Promise<boolean> {
	const r = await post<{ nir: string | null }>('/__portage/savings-form/nir', { nir }, 'PUT');
	if (!r) return false;
	savingsForm.nir = r.nir;
	return true;
}

export async function forgetNir(): Promise<void> {
	const r = await post<{ nir: null }>('/__portage/savings-form/nir', {}, 'DELETE');
	if (r) savingsForm.nir = null;
}
