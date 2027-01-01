import { addDays, addMonths, daysBetween, type Reading } from './linky';

/**
 * Consumption calendar of the Énergie page (pure): daily kWh laid out in bands of 52 weeks back from
 * the latest reading, columns = weeks (Monday first), rows = weekdays. Bands are exactly 364 days
 * apart, so a cell sits under the same weekday of the year before and a column reads across years.
 * Colour steps, the outline of the selected period and the weekday profile of each band live here
 * too.
 */

/** Weeks per band (364 days: the same weekday a year before sits right under). */
export const BAND_WEEKS = 52;
/** Colour steps of the scale. */
export const STEPS = 5;

/** Weekday row of an ISO day: 0 = Monday … 6 = Sunday. */
export function weekdayOf(day: string): number {
	return (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
}

/** Monday of the week of `day`. */
export const mondayOf = (day: string): string => addDays(day, -weekdayOf(day));

export interface CalendarCell {
	day: string;
	col: number;
	row: number;
	/** Wh of the day; null without reading. */
	wh: number | null;
}

export interface CalendarBand {
	/** Monday of the band's first week (columns count from it). */
	start: string;
	/** First day shown (the start, or a later day of that week for a year band). */
	first: string;
	/** Columns of the band. */
	weeks: number;
	/** Day after the band's last day (or after the latest day for the newest band). */
	end: string;
	cells: CalendarCell[];
	/** Mean kWh of each weekday row over the band's read days (null: none). */
	weekdays: (number | null)[];
}

/**
 * Bands of 52 weeks, newest first: the newest ends with the week of `lastDay` (days after it are left
 * out), each older one 364 days before; as many as reach back to `firstDay`, `max` at most.
 */
export function calendarBands(readings: readonly Reading[], firstDay: string, lastDay: string, max: number): CalendarBand[] {
	if (!firstDay || !lastDay || firstDay > lastDay || max < 1) return [];
	const wh = new Map(readings);
	const top = addDays(mondayOf(lastDay), 7 - BAND_WEEKS * 7);
	const bands: CalendarBand[] = [];
	for (let b = 0; b < max; b++) {
		const start = addDays(top, -b * BAND_WEEKS * 7);
		if (b > 0 && firstDay >= addDays(start, BAND_WEEKS * 7)) break;
		const end = b === 0 ? addDays(lastDay, 1) : addDays(start, BAND_WEEKS * 7);
		const cells: CalendarCell[] = [];
		for (let i = 0, day = start; day < end; i++, day = addDays(start, i)) cells.push({ day, col: Math.floor(i / 7), row: i % 7, wh: wh.get(day) ?? null });
		bands.push({ start, first: start, end, weeks: BAND_WEEKS, cells, weekdays: weekdayMeans(cells) });
	}
	return bands;
}

/** Mean kWh of each weekday row over the read cells (null: none). */
function weekdayMeans(cells: readonly CalendarCell[]): (number | null)[] {
	const sums = Array.from({ length: 7 }, () => ({ wh: 0, n: 0 }));
	for (const c of cells) {
		if (c.wh === null) continue;
		sums[c.row]!.wh += c.wh;
		sums[c.row]!.n++;
	}
	return sums.map((s) => (s.n ? s.wh / s.n / 1000 : null));
}

/**
 * One band over the days [from, to] (a contract or calendar year): columns from the Monday of
 * `from`, days before `from` left out, days after the latest reading kept as blank cells (the rest
 * of the year to come).
 */
export function yearBand(readings: readonly Reading[], from: string, to: string): CalendarBand | null {
	if (!from || !to || from > to) return null;
	const wh = new Map(readings);
	const start = mondayOf(from);
	const end = addDays(to, 1);
	const cells: CalendarCell[] = [];
	for (let i = daysBetween(start, from), day = from; day < end; i++, day = addDays(start, i)) cells.push({ day, col: Math.floor(i / 7), row: i % 7, wh: wh.get(day) ?? null });
	return { start, first: from, end, weeks: Math.ceil(daysBetween(start, end) / 7), cells, weekdays: weekdayMeans(cells) };
}

/** A year the calendar can show: a contract year, a calendar year, the last twelve months, or every band. */
export interface CalendarYear {
	id: string;
	kind: 'contract' | 'calendar' | 'last' | 'all';
	/** Short name in the picker. */
	label: string;
	/** Inclusive ISO days (empty for `all`). */
	from: string;
	to: string;
}

/**
 * Start of the contract year that holds `day`: the latest anniversary of `since` on or before it
 * (`since` itself when `day` comes first).
 */
export function contractYearStart(since: string, day: string): string {
	if (day <= since) return since;
	let years = Number(day.slice(0, 4)) - Number(since.slice(0, 4));
	while (years > 0 && addMonths(since, 12 * years) > day) years--;
	return addMonths(since, 12 * years);
}

const shortYears = (from: string, to: string) => (from.slice(0, 4) === to.slice(0, 4) ? from.slice(0, 4) : `${from.slice(2, 4)}–${to.slice(2, 4)}`);

/**
 * Years offered by the calendar's picker, the default first: the contract years from `contractStart`
 * (the current one, then each year before while it meets the readings), the calendar years with
 * readings (newest first), the last twelve months and every band. Without a contract start the last
 * twelve months come first.
 */
export function calendarYears(firstDay: string, lastDay: string, contractStart: string | null, contractName = 'Année de régul'): CalendarYear[] {
	if (!firstDay || !lastDay || firstDay > lastDay) return [];
	const out: CalendarYear[] = [];
	if (contractStart) {
		for (let k = 0; k < 10; k++) {
			const from = addMonths(contractStart, -12 * k);
			const to = addDays(addMonths(contractStart, 12 - 12 * k), -1);
			if (k > 0 && (to < firstDay || from > lastDay)) break;
			out.push({ id: `contract:${k}`, kind: 'contract', label: `${contractName} ${shortYears(from, to)}`, from, to });
		}
	}
	const last: CalendarYear = { id: 'last', kind: 'last', label: '12 derniers mois', from: addDays(lastDay, -364), to: lastDay };
	if (!contractStart) out.push(last);
	for (let y = Number(lastDay.slice(0, 4)); y >= Number(firstDay.slice(0, 4)); y--) out.push({ id: `year:${y}`, kind: 'calendar', label: String(y), from: `${y}-01-01`, to: `${y}-12-31` });
	if (contractStart) out.push(last);
	out.push({ id: 'all', kind: 'all', label: 'Trois ans', from: '', to: '' });
	return out;
}

/** Round upper bound of a scale: 1, 1.5, 2, 2.5, 3, 4, 5, 6 or 8 times a power of ten, at least `n`. */
export function niceCeil(n: number): number {
	if (!(n > 0)) return 1;
	const p = 10 ** Math.floor(Math.log10(n));
	return ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * p >= n - 1e-9) ?? 10) * p;
}

/**
 * Top of the colour scale in kWh: the 98th percentile of the days (a heat wave or a party day does
 * not wash the year out), rounded up.
 */
export function scaleTop(kwh: readonly number[]): number {
	const sorted = kwh.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
	if (!sorted.length) return 1;
	return niceCeil(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))]!);
}

/**
 * Bottom of the colour scale in kWh: the 5th percentile of the days rounded down to a whole kWh,
 * so the usual days spread over every step instead of the few above zero; never above half of
 * `top` (the scale's top) when given.
 */
export function scaleBottom(kwh: readonly number[], top = Infinity): number {
	const sorted = kwh.filter((v) => Number.isFinite(v) && v >= 0).sort((a, b) => a - b);
	if (!sorted.length) return 0;
	return Math.min(Math.floor(sorted[Math.floor(sorted.length * 0.05)]!), top / 2);
}

/** Step (0 … STEPS - 1) of a day's kWh on a linear scale from `bottom` to `top`; the end steps hold anything beyond. */
export const stepOf = (kwh: number, top: number, bottom = 0): number => Math.max(0, Math.min(STEPS - 1, Math.floor(((kwh - bottom) / Math.max(1e-9, top - bottom)) * STEPS)));

/**
 * Outline of the days [from, to] inside a band, as polygon points in cell units (x = column,
 * y = row): the first week from its weekday down, full weeks, the last week down to its weekday.
 * Null when the range misses the band.
 */
export function rangeOutline(band: Pick<CalendarBand, 'start' | 'end'> & { first?: string }, from: string, to: string): [number, number][] | null {
	const last = addDays(band.end, -1);
	const first = band.first ?? band.start;
	const a = from > first ? from : first;
	const b = to < last ? to : last;
	if (a > b) return null;
	const ia = daysBetween(band.start, a);
	const ib = daysBetween(band.start, b);
	const [c0, r0, c1, r1] = [Math.floor(ia / 7), ia % 7, Math.floor(ib / 7), ib % 7];
	if (c0 === c1)
		return [
			[c0, r0],
			[c0 + 1, r0],
			[c0 + 1, r1 + 1],
			[c0, r1 + 1]
		];
	return [
		[c0, r0],
		[c0 + 1, r0],
		[c0 + 1, 0],
		[c1 + 1, 0],
		[c1 + 1, r1 + 1],
		[c1, r1 + 1],
		[c1, 7],
		[c0, 7]
	];
}

/**
 * Weekend days against weekdays over [from, to]: mean kWh of each and the change (null with fewer
 * than four days of either).
 */
export function weekendLift(readings: readonly Reading[], from: string, to: string): { weekday: number; weekend: number; change: number } | null {
	const sum = { week: 0, nw: 0, end: 0, ne: 0 };
	for (const [d, wh] of readings) {
		if (d < from || d > to) continue;
		if (weekdayOf(d) >= 5) {
			sum.end += wh;
			sum.ne++;
		} else {
			sum.week += wh;
			sum.nw++;
		}
	}
	if (sum.nw < 4 || sum.ne < 4) return null;
	const weekday = sum.week / sum.nw / 1000;
	const weekend = sum.end / sum.ne / 1000;
	return weekday > 0 ? { weekday, weekend, change: weekend / weekday - 1 } : null;
}

/** Share of the energy's colour mixed into the surface at each step, light to full, evenly spaced in lightness. */
const STEP_MIX = [10, 32, 56, 80, 100];

/**
 * Fill of a step: the energy's hue (theme accent for electricity, ink for gas) over the surface;
 * the last electricity step goes past the accent toward the ink so the darkest days stand out.
 */
export const stepColor = (energy: 'elec' | 'gas', step: number): string => {
	const k = Math.max(0, Math.min(STEPS - 1, step));
	if (energy === 'elec' && k === STEPS - 1) return 'color-mix(in oklab, var(--accent) 70%, var(--text))';
	return `color-mix(in oklab, ${energy === 'elec' ? 'var(--accent)' : 'var(--text)'} ${STEP_MIX[k]}%, var(--surface))`;
};
