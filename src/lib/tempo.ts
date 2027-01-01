/**
 * Tempo day colours (pure module, shared by the local server and the app). A Tempo « day » runs
 * from 6 h to 6 h the next morning: peak hours 6 h–22 h, off-peak 22 h–6 h priced at the colour of
 * the day that started at 6 h. Colours come by season (1 September → 31 August) from
 * api-couleur-tempo.fr, a free public relay of RTE's published colours. Import-free: the local
 * server loads it directly.
 */

/** 1 blue, 2 white, 3 red (the codes of the source). */
export type TempoColour = 1 | 2 | 3;

/** First peak half hour (6 h) and first evening off-peak half hour (22 h) of a Tempo day. */
export const TEMPO_PEAK_FROM = 12;
export const TEMPO_PEAK_TO = 44;

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Season holding a day, as the source names it (« 2025-2026 » from 1 September 2025 to 31 August 2026). */
export function tempoSeason(day: string): string {
	const y = Number(day.slice(0, 4));
	return Number(day.slice(5, 7)) >= 9 ? `${y}-${y + 1}` : `${y - 1}-${y}`;
}

/** Seasons covering [start, end], oldest first. */
export function tempoSeasons(start: string, end: string): string[] {
	const first = Number(tempoSeason(start).slice(0, 4));
	const last = Number(tempoSeason(end).slice(0, 4));
	const out: string[] = [];
	for (let y = first; y <= last; y++) out.push(`${y}-${y + 1}`);
	return out;
}

/** Last day of a season (31 August of its second year). */
export const seasonEnd = (season: string): string => `${season.slice(5, 9)}-08-31`;

/** Known colours of a source answer (`[{ dateJour, codeJour }]`); days not decided yet (code 0) are left out. */
export function parseTempoDays(body: unknown): Record<string, TempoColour> {
	const out: Record<string, TempoColour> = {};
	if (!Array.isArray(body)) return out;
	for (const row of body) {
		if (!row || typeof row !== 'object') continue;
		const { dateJour, codeJour } = row as { dateJour?: unknown; codeJour?: unknown };
		if (typeof dateJour === 'string' && ISO_DAY.test(dateJour) && (codeJour === 1 || codeJour === 2 || codeJour === 3)) out[dateJour] = codeJour;
	}
	return out;
}
