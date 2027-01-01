import { LOCAL_HEADERS, describeFailure, fetchLocal, serverError } from './localApi';
import { persistJson } from './storage';
import { todayIso } from './rangeCalendar';
import { undoable } from './undo.svelte';
import { reminderMail, swapAmount, validResalePercent, type CultureFormMail, type CultureRequest } from './cultureRequest';
import { RESALE_RATE } from './shareBudget';

/**
 * Culture voucher request in the browser (#391): the last request (one per month, with the text
 * the user wrote, kept with the other budget data), and the form being prepared, which stays in
 * this tab's memory.
 */

const KEY = 'budget:culture-request';
const RESALE_KEY = 'budget:culture-resale-percent';
const DEFAULT_RESALE_PERCENT = Math.round(RESALE_RATE * 100);

export interface CultureFormDraft extends CultureFormMail {
	amount: number;
	pdf: string;
	thumb: string;
	defaultSubject: string;
	defaultBody: string;
	reminder: boolean;
}

function load(): CultureRequest | null {
	if (typeof localStorage === 'undefined') return null;
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as CultureRequest | null;
		if (!v || typeof v.month !== 'string') return null;
		const draft = v.draft && typeof v.draft.subject === 'string' && typeof v.draft.body === 'string' ? { subject: v.draft.subject, body: v.draft.body } : null;
		return { month: v.month, amount: typeof v.amount === 'number' ? v.amount : null, sentOn: typeof v.sentOn === 'string' ? v.sentOn : null, draft, ...(typeof v.remindedOn === 'string' ? { remindedOn: v.remindedOn } : {}) };
	} catch {
		return null;
	}
}

function loadResalePercent(): number {
	if (typeof localStorage === 'undefined') return DEFAULT_RESALE_PERCENT;
	try {
		return validResalePercent(JSON.parse(localStorage.getItem(RESALE_KEY) ?? 'null'), DEFAULT_RESALE_PERCENT);
	} catch {
		return DEFAULT_RESALE_PERCENT;
	}
}

export const cultureRequest = $state({
	last: load(),
	resalePercent: loadResalePercent(),
	available: false,
	canSend: false,
	busy: false,
	error: '',
	preview: null as CultureFormDraft | null,
	composing: false
});

undoable(KEY, () => (cultureRequest.last = load()));
undoable(RESALE_KEY, () => (cultureRequest.resalePercent = loadResalePercent()));

/** Remembers the price chosen for the simulation; it changes nothing on the Ardoise. */
export function setCultureResalePercent(value: number): void {
	cultureRequest.resalePercent = validResalePercent(value, cultureRequest.resalePercent);
	persistJson(RESALE_KEY, cultureRequest.resalePercent);
}

export const isDraftEdited = (d: CultureFormDraft): boolean => d.subject !== d.defaultSubject || d.body !== d.defaultBody;

export async function loadCultureFormStatus(): Promise<void> {
	try {
		const status = await fetchLocal<{ available: boolean; canSend: boolean }>('/__portage/culture-form/status');
		cultureRequest.available = status.available;
		cultureRequest.canSend = status.canSend;
	} catch {
		cultureRequest.available = false;
	}
}

function record(next: CultureRequest | null): void {
	cultureRequest.last = next;
	persistJson(KEY, next);
}

async function post<T>(path: string, payload: Record<string, unknown>): Promise<T | null> {
	cultureRequest.busy = true;
	cultureRequest.error = '';
	try {
		const res = await fetch(path, { method: 'POST', headers: { ...LOCAL_HEADERS, 'content-type': 'application/json' }, cache: 'no-store', body: JSON.stringify(payload) });
		const body = (await res.json().catch(() => ({}))) as T & { error?: unknown; message?: unknown };
		if (!res.ok) throw new Error(serverError(body, res.status));
		return body;
	} catch (e) {
		cultureRequest.error = describeFailure(e);
		return null;
	} finally {
		cultureRequest.busy = false;
	}
}

let latestPick = 0;

function textFor(amount: number, form: CultureFormMail): CultureFormMail {
	const open = cultureRequest.preview?.reminder ? null : cultureRequest.preview;
	if (open && isDraftEdited(open)) return { to: form.to, subject: open.subject, body: swapAmount(open.body, open.amount, amount) };
	const saved = cultureRequest.last?.draft;
	if (!open && saved) return { to: form.to, subject: saved.subject, body: swapAmount(saved.body, cultureRequest.last?.amount ?? amount, amount) };
	return form;
}

/** Fills and signs the form for this amount; text the user changed is kept, with the new amount. */
export async function prepareCultureForm(amount: number): Promise<void> {
	const pick = ++latestPick;
	const form = await post<CultureFormMail & { pdf: string; thumb: string }>('/__portage/culture-form/preview', { amount });
	if (!form || pick !== latestPick) return;
	const text = textFor(amount, form);
	cultureRequest.preview = { ...form, ...text, amount, defaultSubject: form.subject, defaultBody: form.body, reminder: false };
	cultureRequest.composing = true;
}

/** Opens the follow-up mail of the last request, to read and change before sending. */
export async function prepareCultureReminder(sentLabel: string): Promise<void> {
	const amount = cultureRequest.last?.amount;
	if (!amount) return;
	const pick = ++latestPick;
	const form = await post<CultureFormMail & { pdf: string; thumb: string }>('/__portage/culture-form/preview', { amount });
	if (!form || pick !== latestPick) return;
	const mail = reminderMail(form, amount, sentLabel);
	cultureRequest.preview = { ...form, ...mail, amount, thumb: '', defaultSubject: mail.subject, defaultBody: mail.body, reminder: true };
	cultureRequest.composing = true;
}

export function resetCultureDraft(): void {
	const draft = cultureRequest.preview;
	if (!draft) return;
	draft.subject = draft.defaultSubject;
	draft.body = draft.defaultBody;
}

/** Closes the window and keeps the mail as it stands, for when it opens again. */
export function closeCultureComposer(): void {
	latestPick++;
	cultureRequest.composing = false;
	cultureRequest.error = '';
}

export function discardCultureForm(): void {
	latestPick++;
	cultureRequest.composing = false;
	cultureRequest.preview = null;
	cultureRequest.error = '';
}

export function openCultureForm(): void {
	if (!cultureRequest.preview) return;
	const bytes = Uint8Array.from(atob(cultureRequest.preview.pdf), (c) => c.charCodeAt(0));
	const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
	window.open(url, '_blank', 'noopener');
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Sends the previewed form with its text as it stands; true once the mail has left. */
export async function sendCultureForm(): Promise<boolean> {
	const draft = cultureRequest.preview;
	if (!draft || cultureRequest.busy) return false;
	const today = todayIso();
	if (!(await post<{ ok: boolean }>(`/__portage/culture-form/${draft.reminder ? 'remind' : 'send'}`, { amount: draft.amount, subject: draft.subject, body: draft.body }))) return false;
	if (draft.reminder) {
		if (cultureRequest.last) record({ ...cultureRequest.last, remindedOn: today });
		cultureRequest.composing = false;
		cultureRequest.preview = null;
		return true;
	}
	record({ month: today.slice(0, 7), amount: draft.amount, sentOn: today, draft: isDraftEdited(draft) ? { subject: draft.subject, body: draft.body } : null });
	cultureRequest.composing = false;
	cultureRequest.preview = null;
	return true;
}

/** Records the month without sending; returns the undo. */
export function markCultureRequestDone(): () => void {
	const before = cultureRequest.last;
	record({ month: todayIso().slice(0, 7), amount: before?.amount ?? null, sentOn: null, draft: before?.draft ?? null });
	discardCultureForm();
	return () => record(before);
}
