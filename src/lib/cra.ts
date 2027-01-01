import { frenchHolidays } from './schedule';

/**
 * Monthly activity report (#393): which half days were worked, the text form of the absences and
 * the document itself. A half day is `<day>m` (morning) or `<day>a` (afternoon). Pure: shared by
 * the page, for the live preview, and the local server, for the PDF.
 */

export interface CraMonth {
	off: string[];
	extra: string[];
	weekends: boolean;
}

export interface CraIdentity {
	name: string;
	initials: string;
	project: string;
	client: string;
	contactName: string;
	contactEmail: string;
}

export interface CraDay {
	day: number;
	iso: string;
	weekday: number;
	weekend: boolean;
	holiday: boolean;
	workable: boolean;
}

export interface CraDocument {
	month: string;
	data: CraMonth;
	date: string;
	identity: CraIdentity;
	signature: string;
}

export const EMPTY_CRA_MONTH: CraMonth = { off: [], extra: [], weekends: false };
export const EMPTY_CRA_IDENTITY: CraIdentity = { name: '', initials: '', project: '', client: '', contactName: '', contactEmail: '' };

const WEEKDAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi'];
const HALF_KEY = /^([1-9]|[12]\d|3[01])[ma]$/;
const TEXT_MAX = 200;

export const halvesOf = (day: number): [string, string] => [`${day}m`, `${day}a`];

export function monthDays(month: string): CraDay[] {
	const year = Number(month.slice(0, 4));
	const index = Number(month.slice(5, 7)) - 1;
	const holidays = frenchHolidays(year);
	const count = new Date(year, index + 1, 0).getDate();
	return Array.from({ length: count }, (_, i) => {
		const day = i + 1;
		const iso = `${month}-${String(day).padStart(2, '0')}`;
		const weekday = ((new Date(year, index, day).getDay() + 6) % 7) + 1;
		const weekend = weekday > 5;
		const holiday = holidays.has(iso);
		return { day, iso, weekday, weekend, holiday, workable: !weekend && !holiday };
	});
}

export function workedHalves(month: string, data: CraMonth): Set<string> {
	const off = new Set(data.off);
	const extra = new Set(data.weekends ? data.extra : []);
	const worked = new Set<string>();
	for (const d of monthDays(month)) {
		for (const half of halvesOf(d.day)) {
			if (d.workable ? !off.has(half) : extra.has(half)) worked.add(half);
		}
	}
	return worked;
}

export const workableCount = (month: string): number => monthDays(month).filter((d) => d.workable).length;

export const workedCount = (month: string, data: CraMonth): number => workedHalves(month, data).size / 2;

export const canEditDay = (day: CraDay, data: CraMonth): boolean => day.workable || data.weekends;

/** The month with these half days set as worked or not; days that cannot be edited are left alone. */
export function paintHalves(month: string, data: CraMonth, halves: readonly string[], worked: boolean): CraMonth {
	const days = new Map(monthDays(month).map((d) => [d.day, d]));
	const off = new Set(data.off);
	const extra = new Set(data.extra);
	for (const half of halves) {
		const day = days.get(parseInt(half, 10));
		if (!day || !canEditDay(day, data)) continue;
		const set = day.workable ? off : extra;
		if (day.workable === worked) set.delete(half);
		else set.add(half);
	}
	return { ...data, off: [...off], extra: [...extra] };
}

function normalizeAbsences(text: string): string {
	return text
		.toLowerCase()
		.replace(/\bdu\s+(\d{1,2})\s+au\s+(\d{1,2})\b/g, '$1-$2')
		.replace(/(\d{1,2})\s+(?:à|au)\s+(\d{1,2})/g, '$1-$2')
		.replace(/\s*(?:après[- ]midi|apres[- ]midi|aprem|aprèm)/g, 'a')
		.replace(/\s*matin(?:ée|s)?/g, 'm')
		.replace(/(\d)\s*-\s*(\d)/g, '$1-$2')
		.replace(/(?:^|\s)(?:et|sauf|tous|toutes|les|le|jours?)(?=\s|$)/g, ' ');
}

/** Reads « 12 13 24a 27-31 », « du 12 au 16 », « vendredis », « 24 matin ». */
export function parseAbsences(text: string, month: string): { off: string[]; unknown: string[] } {
	const days = monthDays(month);
	const workable = new Set(days.filter((d) => d.workable).map((d) => d.day));
	const off = new Set<string>();
	const unknown: string[] = [];
	const mark = (day: number, part: string | undefined) => {
		if (!workable.has(day)) return;
		if (part !== 'a') off.add(`${day}m`);
		if (part !== 'm') off.add(`${day}a`);
	};
	for (const token of normalizeAbsences(text).split(/[\s,;+]+/).filter(Boolean)) {
		const range = token.match(/^(\d{1,2})(?:-(\d{1,2}))?([ma])?$/);
		const named = token.match(/^(lundi|mardi|mercredi|jeudi|vendredi)s?([ma])?$/);
		if (range) {
			const from = Number(range[1]);
			const to = Number(range[2] ?? range[1]);
			if (from < 1 || to > 31 || to < from) unknown.push(token);
			else for (let day = from; day <= to; day++) mark(day, range[3]);
		} else if (named) {
			const weekday = WEEKDAYS.indexOf(named[1]!) + 1;
			for (const d of days) if (d.weekday === weekday) mark(d.day, named[2]);
		} else {
			unknown.push(token);
		}
	}
	return { off: [...off], unknown };
}

/** The absences in their shortest form, days in a row joined across weekends and holidays. */
export function absencesText(month: string, data: CraMonth): string {
	const off = new Set(data.off);
	const tokens: string[] = [];
	let run: number[] = [];
	const flush = () => {
		if (run.length === 1) tokens.push(String(run[0]));
		if (run.length > 1) tokens.push(`${run[0]}-${run[run.length - 1]}`);
		run = [];
	};
	for (const d of monthDays(month).filter((x) => x.workable)) {
		const [morning, afternoon] = halvesOf(d.day);
		if (off.has(morning) && off.has(afternoon)) {
			run.push(d.day);
			continue;
		}
		flush();
		if (off.has(morning)) tokens.push(morning);
		if (off.has(afternoon)) tokens.push(afternoon);
	}
	flush();
	return tokens.join(' ');
}

const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

const localDate = (iso: string): Date => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

function dayLabel(iso: string): string {
	const date = localDate(iso);
	return `${capitalize(date.toLocaleDateString('fr', { weekday: 'long', day: 'numeric' }))} ${capitalize(date.toLocaleDateString('fr', { month: 'short' }))}`;
}

function weeksOf(month: string): CraDay[][] {
	const weeks: CraDay[][] = [];
	let week: CraDay[] = [];
	for (const d of monthDays(month)) {
		week.push(d);
		if (d.weekday === 7) {
			weeks.push(week);
			week = [];
		}
	}
	if (week.length > 0) weeks.push(week);
	return weeks;
}

const DOCUMENT_STYLE = `
:root { font-size: 12px; box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; line-height: 1.5; --grey: #f5f5f5; --blue: #b8cce4; --distance: 1.5rem; color: #000; background: #fff; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { display: flex; justify-content: center; margin: 0; }
.pdf { display: flex; flex-direction: column; width: 100%; }
header { text-align: center; margin-top: 1rem; }
header h1 { background-color: var(--grey); margin-block: var(--distance); }
header > div { font-weight: bolder; display: grid; grid-template-rows: 1fr 1fr 1fr 1fr; grid-template-columns: 1fr 1fr; grid-auto-flow: column; gap: var(--distance); }
header span { margin-inline: 2.5rem; background-color: var(--grey); }
header .project { background-color: var(--blue); }
main { margin-top: 3rem; }
.month { display: grid; grid-template-columns: 1fr 1fr; align-items: stretch; text-align: center; row-gap: 4rem; column-gap: 7rem; }
main.dense .month { row-gap: 1rem; }
.week { display: grid; grid-template-columns: 2fr 1fr 1fr; align-content: start; break-inside: avoid; }
.week > span:not(.day) { background-color: var(--grey); box-shadow: 0 0 0 1px var(--grey); font-weight: bolder; white-space: nowrap; }
.cell { box-shadow: 0 0 0 1px #000; border: 1px solid #000; min-height: 1.5em; }
.cell.on { font-weight: bolder; }
.day { text-align: start; }
.holiday { background: linear-gradient(175deg, rgba(255, 255, 255, 0.5) 0%, rgba(255, 144, 52, 0.5) 50%, rgba(255, 255, 255, 0.5) 100%), linear-gradient(-175deg, rgba(255, 255, 255, 0.75) 0%, rgba(255, 144, 52, 0.75) 50%, rgba(255, 255, 255, 0.75) 100%); }
.summary { display: flex; flex-direction: column; break-inside: avoid; }
.summary > span { margin-bottom: 1rem; }
.summary > span:nth-child(odd) { background-color: var(--grey); font-weight: bolder; }
footer { margin-top: 1rem; }
footer > div { display: grid; grid-template-rows: 2rem 8rem; grid-template-columns: 1fr 1fr 1fr; row-gap: 2rem; break-inside: avoid; }
footer > div > span { background-color: var(--grey); box-shadow: 0 0 0 1px var(--grey); font-weight: bolder; display: flex; flex-direction: column; justify-content: center; align-items: center; }
footer > div > div { display: flex; justify-content: center; align-items: center; border-bottom: 2px solid #000; }
.signature, .client_function { border-left: 2px solid #000; border-right: 2px solid #000; }
.signature img { max-width: 220px; max-height: 8rem; }
footer p { font-style: italic; width: 420px; text-align: center; margin: 0 auto; }
@page { size: A4; margin: 1cm; }
`;

/** What goes inside <body>, also used to refresh the preview without reloading it. */
export function craBody(doc: CraDocument): string {
	const { month, data, identity } = doc;
	const worked = workedHalves(month, data);
	const heading = localDate(`${month}-01`).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
	const today = localDate(doc.date).toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
	const cell = (half: string) => `<span class="cell${worked.has(half) ? ' on' : ''}">${worked.has(half) ? 'x' : ''}</span>`;
	const weeks = weeksOf(month)
		.map((week) => week.filter((d) => data.weekends || !d.weekend))
		.filter((week) => week.length > 0)
		.map((week) => {
			const rows = week.map((d) => {
				const [morning, afternoon] = halvesOf(d.day);
				return `<span class="day${d.holiday ? ' holiday' : ''}">${dayLabel(d.iso)}</span>${cell(morning)}${cell(afternoon)}`;
			});
			return `<article class="week"><span>Date</span><span>Matin</span><span>Après-Midi</span>${rows.join('')}</article>`;
		});
	const contact = identity.contactName || identity.contactEmail ? ` à ${escapeHtml(identity.contactName)} ${identity.contactEmail ? `&lt;${escapeHtml(identity.contactEmail)}&gt;` : ''}` : '';
	return `<div class="pdf"><header><h1>Compte rendu d'activité ${escapeHtml(heading)}</h1><div><span>Code eTime</span><span>Nom du consultant</span><span>Nom du client</span><span>Date</span><span class="project">${escapeHtml(identity.project)}</span><span>${escapeHtml(identity.name)}</span><span>${escapeHtml(identity.client)}</span><span>${escapeHtml(today)}</span></div></header><main${data.weekends ? ' class="dense"' : ''}><div class="month">${weeks.join('')}<article class="summary"><span>Nombre de jours ouvrés dans le mois</span><span>${workableCount(month)} jours</span><span>Nombre de jours travaillés</span><span>${worked.size / 2} jours</span></article></div></main><footer><div><span>Signature Consultant</span><span>Signature et Tampon Client</span><span>Nom et fonction Signataire Client</span><div class="signature">${doc.signature ? `<img src="${escapeHtml(doc.signature)}" alt="signature du consultant" />` : ''}</div><div class="client_signature"></div><div class="client_function"></div></div><p>Merci de remplir ce document avant le dernier jour de chaque mois et de le transmettre${contact}</p></footer></div>`;
}

export function craHtml(doc: CraDocument): string {
	return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8" /><title>${escapeHtml(craFileName(doc.month, doc.identity.initials))}</title><style>${DOCUMENT_STYLE}@media screen { body { padding: 1cm; } }</style></head><body>${craBody(doc)}</body></html>`;
}

export function craFileName(month: string, initials: string): string {
	const clean = initials.replace(/[^\p{L}\p{N}]/gu, '');
	return `CRA-${month.slice(5, 7)}-${month.slice(0, 4)}${clean ? `-${clean}` : ''}`;
}

const isText = (v: unknown): v is string => typeof v === 'string' && v.length <= TEXT_MAX;

/** What the server accepts to print: anything else never reaches the browser that renders it. */
export function readCraRequest(body: Record<string, unknown>): Omit<CraDocument, 'signature'> | null {
	const { month, data, date, identity } = body;
	if (typeof month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return null;
	if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(localDate(date).getTime())) return null;
	const d = data as Partial<CraMonth> | null;
	const halves = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 62 && v.every((h) => typeof h === 'string' && HALF_KEY.test(h));
	if (!d || !halves(d.off) || !halves(d.extra) || typeof d.weekends !== 'boolean') return null;
	const who = identity as Partial<Record<keyof CraIdentity, unknown>> | null;
	if (!who || !Object.keys(EMPTY_CRA_IDENTITY).every((k) => isText(who[k as keyof CraIdentity]))) return null;
	return { month, date, data: { off: d.off, extra: d.extra, weekends: d.weekends }, identity: who as unknown as CraIdentity };
}
