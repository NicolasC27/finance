/**
 * Monthly request for culture vouchers (#391): the form must be sent between the 5th and the 15th
 * for the following month. Pure rules shared by the page and the local server.
 */

export const CULTURE_AMOUNTS = [250, 500, 750, 1000] as const;
export const REQUEST_FIRST_DAY = 5;
export const REQUEST_LAST_DAY = 15;
const SUBJECT_MAX = 200;
const BODY_MAX = 4000;
export const RESALE_MIN_PERCENT = 10;
export const RESALE_MAX_PERCENT = 100;
const USUAL_CREDIT_DAY = 20;
const LATE_AFTER_DAYS = 7;
const RECEIVED_SHOWN_DAYS = 10;
const TRACKED_DAYS = 75;
const USAGE_MIN_MONTHS = 3;
const EXPIRY_WARNING_DAYS = 90;

export interface CultureRequest {
	month: string;
	amount: number | null;
	sentOn: string | null;
	draft: { subject: string; body: string } | null;
	remindedOn?: string;
}

export interface VoucherMove {
	date: string;
	montant: number;
}

export type RequestTracking = { state: 'waiting'; expected: string } | { state: 'late'; expected: string } | { state: 'received'; date: string };

export interface CultureFormMail {
	to: string;
	subject: string;
	body: string;
}

export type RequestStage = 'hidden' | 'open' | 'done';

export const isCultureAmount = (v: unknown): v is (typeof CULTURE_AMOUNTS)[number] => CULTURE_AMOUNTS.some((a) => a === v);

export const inRequestWindow = (day: number): boolean => day >= REQUEST_FIRST_DAY && day <= REQUEST_LAST_DAY;

/** `done` once this month's request is recorded, whatever the day; else open only inside the window. */
export function requestStage(today: string, last: CultureRequest | null): RequestStage {
	if (last?.month === today.slice(0, 7)) return 'done';
	return inRequestWindow(Number(today.slice(8, 10))) ? 'open' : 'hidden';
}

/** The month the vouchers requested today are for. */
export function requestedMonth(today: string): string {
	const year = Number(today.slice(0, 4));
	const month = Number(today.slice(5, 7));
	return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
}

export const daysLeftToRequest = (today: string): number => REQUEST_LAST_DAY - Number(today.slice(8, 10));

/** A subject on one line and a text, both within reason, as a mail header and body need them. */
export function isValidMail(subject: unknown, body: unknown): boolean {
	if (typeof subject !== 'string' || typeof body !== 'string') return false;
	return subject.trim().length > 0 && subject.length <= SUBJECT_MAX && !/[\r\n]/.test(subject) && body.trim().length > 0 && body.length <= BODY_MAX;
}

const amountPattern = (amount: number) => new RegExp(`(?<![\\d])${String(amount).replace(/(\d)(\d{3})$/, '$1[\\s\\u00a0\\u202f]?$2')}(?![\\d])`);

export const mentionsAmount = (text: string, amount: number): boolean => amountPattern(amount).test(text);

/** The text with its first mention of one amount changed to the other. */
export const swapAmount = (text: string, from: number, to: number): string => text.replace(amountPattern(from), String(to));

/** First name read from an address like first.last@domain. */
export function recipientName(address: string): string {
	const first = address.split(/[.@]/)[0] ?? '';
	return first.charAt(0).toUpperCase() + first.slice(1);
}

const dayNumber = (iso: string): number => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86_400_000;

/** The usual day of the credits (their median), in the month the vouchers were requested for. */
export function expectedCreditDate(sentOn: string, credits: readonly VoucherMove[]): string {
	const month = requestedMonth(sentOn);
	const days = credits.map((c) => Number(c.date.slice(8, 10))).sort((a, b) => a - b);
	const usual = days.length ? days[Math.floor((days.length - 1) / 2)]! : USUAL_CREDIT_DAY;
	const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
	return `${month}-${String(Math.min(usual, last)).padStart(2, '0')}`;
}

/** Where the last request stands: null when nothing was sent or the story is over. */
export function trackRequest(last: CultureRequest | null, credits: readonly VoucherMove[], today: string): RequestTracking | null {
	if (!last?.sentOn || last.amount === null) return null;
	const sentOn = last.sentOn;
	const received = credits.filter((c) => c.date >= sentOn && c.montant === last.amount).sort((a, b) => a.date.localeCompare(b.date))[0];
	if (received) return dayNumber(today) - dayNumber(received.date) > RECEIVED_SHOWN_DAYS ? null : { state: 'received', date: received.date };
	if (dayNumber(today) - dayNumber(sentOn) > TRACKED_DAYS) return null;
	const expected = expectedCreditDate(sentOn, credits.filter((c) => c.date < sentOn));
	return { state: dayNumber(today) > dayNumber(expected) + LATE_AFTER_DAYS ? 'late' : 'waiting', expected };
}

/** Average spent per complete month after the first one; null below three such months. */
export function monthlyVoucherUse(spends: readonly VoucherMove[], today: string): number | null {
	if (spends.length === 0) return null;
	const months = [...spends].map((s) => s.date.slice(0, 7)).sort();
	const toIndex = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
	const first = toIndex(months[0]!);
	const current = toIndex(today.slice(0, 7));
	const counted = current - first - 1;
	if (counted < USAGE_MIN_MONTHS) return null;
	const spent = spends.filter((s) => toIndex(s.date.slice(0, 7)) > first && toIndex(s.date.slice(0, 7)) < current).reduce((sum, s) => sum + s.montant, 0);
	return Math.round(spent / counted);
}

export const expiresSoon = (expireOn: string | null | undefined, today: string): boolean => !!expireOn && dayNumber(expireOn) - dayNumber(today) <= EXPIRY_WARNING_DAYS;

/** What vouchers passed on to someone bring, against the salary they replaced. */
export function resalePlan(sold: number, netRatio: number, rate: number): { received: number; gain: number } {
	const received = Math.round(sold * rate * 100) / 100;
	return { received, gain: Math.round((received - sold * netRatio) * 100) / 100 };
}

/** A resale price in whole percents within the allowed range, or the fallback. */
export function validResalePercent(value: unknown, fallback: number): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
	return Math.min(RESALE_MAX_PERCENT, Math.max(RESALE_MIN_PERCENT, Math.round(value)));
}

/** The follow-up mail, signed with the name that ends the usual text. */
export function reminderMail(form: CultureFormMail, amount: number, sentLabel: string): CultureFormMail {
	const name = form.body.trim().split('\n').at(-1) ?? '';
	return {
		to: form.to,
		subject: `Relance - ${form.subject}`,
		body: `Bonjour ${recipientName(form.to)},\n\nJe reviens vers vous au sujet de ma demande de Chèques Culture de ${amount} euros, envoyée le ${sentLabel}, que je n'ai pas encore reçus. Pourriez-vous me dire où elle en est ?\n\nCordialement,\n${name}`
	};
}

/** Reads what the form tool printed; null unless the form came out signed with a complete mail. */
export function parseToolOutput(stdout: string): (CultureFormMail & { pdf: string }) | null {
	const lines = stdout.split('\n');
	const value = (prefix: string) => lines.find((l) => l.startsWith(prefix))?.slice(prefix.length).trim() ?? '';
	const pdf = value('PDF : ');
	const to = value('À : ');
	const subject = value('Objet : ');
	const subjectAt = lines.findIndex((l) => l.startsWith('Objet : '));
	if (!pdf || !to || !subject || value('Signature : ') !== 'ajoutée') return null;
	const body = lines
		.slice(subjectAt + 1)
		.filter((l) => !l.startsWith('Mail envoyé à '))
		.join('\n')
		.trim();
	return body ? { pdf, to, subject, body } : null;
}
