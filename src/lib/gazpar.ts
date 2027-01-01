/**
 * Gazpar (GRDF gas meter) daily readings, from the two sources a household has (pure module, shared
 * by the local server and the app, import-free like linky.ts): the JSON of the GRDF customer area
 * (`/api/e-conso/pce/consommation/informatives`: per meter, `releves` with `journeeGaziere`,
 * `energieConsomme` in kWh, `volumeBrutConsomme` in m³) and the daily Excel export of that area
 * (a header block, then from the 10th row: date, start index, end index, m³, kWh, conversion
 * factor, temperature, reading type). Readings are kept as [day, Wh] like the Linky ones.
 */

export type GasReading = [day: string, wh: number];

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const FR_DAY = /^(\d{2})\/(\d{2})\/(\d{4})$/;

/** ISO day of a GRDF date: « 2026-10-25 », « 25/10/2026 » or an Excel serial number. */
export function gasDay(raw: unknown): string | null {
	if (typeof raw === 'number' && raw > 20000 && raw < 80000) return new Date(Date.UTC(1899, 11, 30) + Math.round(raw) * 86_400_000).toISOString().slice(0, 10);
	if (typeof raw !== 'string') return null;
	const s = raw.trim().slice(0, 10);
	if (DAY.test(s)) return s;
	const fr = FR_DAY.exec(s);
	if (fr) return `${fr[3]}-${fr[2]}-${fr[1]}`;
	const serial = Number(raw);
	return Number.isFinite(serial) && /^\d+(\.\d+)?$/.test(raw.trim()) ? gasDay(serial) : null;
}

const kwhOf = (raw: unknown): number | null => {
	const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw.replace(/\s/g, '').replace(',', '.')) : NaN;
	return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Sorted readings, the later value of a day winning. */
function tidy(list: GasReading[]): GasReading[] {
	return [...new Map(list)].sort((a, b) => a[0].localeCompare(b[0]));
}

/** Meters (PCE) of the customer area's `/api/e-conso/pce` answer. */
export function grdfMeters(body: unknown): string[] {
	if (!Array.isArray(body)) return [];
	return body.map((p) => (p && typeof p === 'object' ? (p as { idObject?: unknown }).idObject : undefined)).filter((id): id is string => typeof id === 'string' && /^\w{6,20}$/.test(id));
}

/** Daily readings of one meter in a consumption answer; days without energy are skipped. */
export function parseGrdfReleves(body: unknown, pce: string): GasReading[] {
	if (!body || typeof body !== 'object') return [];
	const meter = (body as Record<string, unknown>)[pce];
	const releves = meter && typeof meter === 'object' ? (meter as { releves?: unknown }).releves : undefined;
	if (!Array.isArray(releves)) return [];
	const out: GasReading[] = [];
	for (const r of releves) {
		if (!r || typeof r !== 'object') continue;
		const day = gasDay((r as { journeeGaziere?: unknown }).journeeGaziere);
		const kwh = kwhOf((r as { energieConsomme?: unknown }).energieConsomme);
		if (day && kwh !== null) out.push([day, Math.round(kwh * 1000)]);
	}
	return tidy(out);
}

/**
 * Daily readings of a GRDF Excel export (first sheet whose rows hold a date then indexes, m³ and
 * kWh): rows before the 10th are the header block; a row counts when its 2nd cell is a day and its
 * 6th a number. An error message when no such row exists.
 */
export function parseGrdfSheet(sheets: readonly { rows: string[][] }[]): GasReading[] | { error: string } {
	for (const sheet of sheets) {
		const out: GasReading[] = [];
		for (const row of sheet.rows.slice(9)) {
			const day = gasDay(row[1] ?? '');
			const kwh = kwhOf(row[5] ?? '');
			if (day && kwh !== null) out.push([day, Math.round(kwh * 1000)]);
		}
		if (out.length) return tidy(out);
	}
	return { error: 'pas un export GRDF de consommations quotidiennes (date en colonne B, kWh en colonne F à partir de la ligne 10)' };
}
