import { addDays, type Reading } from './linky';
import { expectedGas, waterFactors, type HeatingSignature } from './gasUses';
import type { EnergyInsight } from './energyInsights';

/**
 * Holidays and abnormal days of the Énergie page (« Repères »). During a trip, the gas heating is
 * set against what the heating signature expects at home for the same temperatures (and against a
 * frost-protection set point), the electricity against the home's standby; abnormal days are the
 * gas days far above the signature for their temperature and the electricity days far above the
 * same weekdays around them, trips left out.
 */

/** An absence from home (a holiday period), ISO bounds inclusive. */
export interface Absence {
	label: string;
	start: string;
	end: string;
}

/** Indoor degrees the frost-protection mode takes off the usual set point (about 19 → 8 °C). */
export const FROST_DROP = 11;
/** Share of the usual hot water gas still burnt while away (a tank or boiler kept warm, no draws, no cooking). */
const IDLE_WATER_SHARE = 0.25;
/** Expected heating (kWh) under which a trip says nothing about the heating (a summer trip). */
const MIN_EXPECTED_HEATING = 15;
/** Heating while away over the expected one: from this share it ran as usual, under LOW_RATIO it was turned down. */
const HIGH_RATIO = 0.6;
const LOW_RATIO = 0.35;
/** Electricity while away is « left on » above this multiple of the standby and at least this many kWh a day over it. */
const ELEC_LEFT_RATIO = 1.5;
const ELEC_LEFT_KWH = 1;
/** Robust standard deviations beyond which a day is abnormal, and the smallest excess kept (kWh). */
const SIGMAS = 3;
const MIN_GAS_EXCESS = 5;
const MIN_ELEC_EXCESS = 2;
/** Days on each side whose median residual is the local level of a gas day. */
const LOCAL_DAYS = 3;
/** Same weekdays looked at on each side of an electricity day, and the fewest needed. */
const WEEKS_AROUND = 4;
const MIN_NEIGHBOURS = 4;

/** How the energy behaved during one absence. */
export interface AbsenceReport {
	absence: Absence;
	/** Days of the absence with a gas reading and a temperature. */
	gasDays: number;
	/** Gas heating while away (kWh): the gas over the idle hot water. */
	heating: number;
	/** Heating the signature expects at home for those temperatures (kWh). */
	expectedHeating: number;
	/** Heating with the frost-protection set point (FROST_DROP degrees lower) for those temperatures (kWh). */
	frostHeating: number;
	/** Days of the absence with an electricity reading. */
	elecDays: number;
	/** Electricity while away (kWh). */
	elec: number;
	/** Usual electricity a day in the two weeks before leaving (kWh), null without enough days. */
	homePerDay: number | null;
}

const median = (v: readonly number[]): number => {
	const s = [...v].sort((a, b) => a - b);
	const m = s.length >> 1;
	return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/** Standard deviation read from the median absolute deviation (robust to the outliers themselves). */
function robustSigma(values: readonly number[]): number {
	if (!values.length) return 0;
	const m = median(values);
	return 1.4826 * median(values.map((v) => Math.abs(v - m)));
}

/** Whether a day falls in one of the absences. */
export function isAway(day: string, absences: readonly Absence[]): boolean {
	return absences.some((a) => day >= a.start && day <= a.end);
}

/** Gas a day the signature expects at home (kWh) for a mean temperature and a hot water factor. */

/** Days after its end a trip stays among the page's insights. */
export const TRIP_SHOWN_DAYS = 30;

/**
 * Energy of each absence ending in the `keepDays` days before `today` and started before it: gas
 * heating against the signature (when there is one), electricity and the usual level before leaving.
 */
export function absenceReports(
	absences: readonly Absence[],
	elec: readonly Reading[],
	gas: readonly Reading[],
	temps: Readonly<Record<string, number>>,
	sig: HeatingSignature | null,
	today: string,
	keepDays = 365
): AbsenceReport[] {
	const yearAgo = addDays(today, -keepDays);
	const elecBy = new Map(elec.map(([d, wh]) => [d, wh / 1000]));
	const gasDays = gas.filter(([d]) => temps[d] !== undefined).map(([d]) => d);
	const factors = sig ? waterFactors(gasDays, temps) : new Map<string, number>();
	const out: AbsenceReport[] = [];
	for (const absence of absences) {
		if (absence.end < yearAgo || absence.start >= today) continue;
		let heating = 0;
		let expectedHeating = 0;
		let frostHeating = 0;
		let n = 0;
		if (sig) {
			for (const [day, wh] of gas) {
				const t = temps[day];
				if (day < absence.start || day > absence.end || t === undefined) continue;
				const idle = IDLE_WATER_SHARE * sig.water * (sig.gasWater ? (factors.get(day) ?? 1) : 1);
				heating += Math.max(0, wh / 1000 - idle);
				expectedHeating += sig.slope * Math.max(0, sig.threshold - t);
				frostHeating += sig.slope * Math.max(0, sig.threshold - FROST_DROP - t);
				n++;
			}
		}
		let elecKwh = 0;
		let elecDays = 0;
		for (let day = absence.start; day <= absence.end && day < today; day = addDays(day, 1)) {
			const v = elecBy.get(day);
			if (v === undefined) continue;
			elecKwh += v;
			elecDays++;
		}
		const before: number[] = [];
		for (let k = 1; k <= 14; k++) {
			const day = addDays(absence.start, -k);
			const v = elecBy.get(day);
			if (v !== undefined && !isAway(day, absences)) before.push(v);
		}
		if (!n && !elecDays) continue;
		out.push({ absence, gasDays: n, heating, expectedHeating, frostHeating, elecDays, elec: elecKwh, homePerDay: before.length >= 7 ? median(before) : null });
	}
	return out;
}

/** A day far above its expected energy. */
export interface AbnormalDay {
	day: string;
	energy: 'gas' | 'elec';
	/** Energy of the day and the one expected (kWh). */
	kwh: number;
	expected: number;
	/** kwh − expected. */
	excess: number;
}

/**
 * Gas days between `from` and `to` (inclusive) far above the signature for their temperature. The
 * residual of each day is taken against the median residual of the days within LOCAL_DAYS around
 * it (a slow drift, a thermostat moved for a week, is not a day apart), then scaled by the expected
 * gas (the spread grows with the heating); a day beyond SIGMAS robust standard deviations of those
 * scaled gaps, the absences left out, and MIN_GAS_EXCESS kWh over, is abnormal. Largest excess first.
 */
export function abnormalGasDays(
	gas: readonly Reading[],
	temps: Readonly<Record<string, number>>,
	sig: HeatingSignature,
	absences: readonly Absence[],
	from: string,
	to: string
): AbnormalDay[] {
	const days = gas.filter(([d]) => temps[d] !== undefined && !isAway(d, absences));
	const factors = waterFactors(
		days.map(([d]) => d),
		temps
	);
	const residual = new Map(days.map(([day, wh]) => [day, wh / 1000 - expectedGas(sig, temps[day]!, factors.get(day) ?? 1)]));
	const rows = days.map(([day, wh]) => {
		const around: number[] = [];
		for (let k = -LOCAL_DAYS; k <= LOCAL_DAYS; k++) {
			const r = k ? residual.get(addDays(day, k)) : undefined;
			if (r !== undefined) around.push(r);
		}
		const local = around.length >= 3 ? median(around) : 0;
		const expected = Math.max(0, wh / 1000 - residual.get(day)! + local);
		const excess = wh / 1000 - expected;
		return { row: { day, energy: 'gas' as const, kwh: wh / 1000, expected, excess }, scaled: excess / Math.max(expected, MIN_GAS_EXCESS) };
	});
	const limit = SIGMAS * robustSigma(rows.map((r) => r.scaled));
	return rows
		.filter(({ row, scaled }) => row.day >= from && row.day <= to && scaled > limit && row.excess > MIN_GAS_EXCESS)
		.map(({ row }) => row)
		.sort((a, b) => b.excess - a.excess);
}

/**
 * Electricity days between `from` and `to` (inclusive) far above the median of the same weekday
 * over the WEEKS_AROUND weeks on each side (absences left out): beyond SIGMAS robust standard
 * deviations of those gaps, MIN_ELEC_EXCESS kWh and half the usual day; the largest excess first.
 */
export function abnormalElecDays(elec: readonly Reading[], absences: readonly Absence[], from: string, to: string): AbnormalDay[] {
	const by = new Map(elec.map(([d, wh]) => [d, wh / 1000]));
	const rows: AbnormalDay[] = [];
	for (const [day, wh] of elec) {
		if (day < from || day > to || isAway(day, absences)) continue;
		const around: number[] = [];
		for (let w = -WEEKS_AROUND; w <= WEEKS_AROUND; w++) {
			if (!w) continue;
			const d = addDays(day, 7 * w);
			const v = by.get(d);
			if (v !== undefined && !isAway(d, absences)) around.push(v);
		}
		if (around.length < MIN_NEIGHBOURS) continue;
		const expected = median(around);
		rows.push({ day, energy: 'elec', kwh: wh / 1000, expected, excess: wh / 1000 - expected });
	}
	const limit = Math.max(MIN_ELEC_EXCESS, SIGMAS * robustSigma(rows.map((r) => r.excess)));
	return rows.filter((r) => r.excess > limit && r.excess > 0.5 * r.expected).sort((a, b) => b.excess - a.excess);
}

/** Formatters of the page (euros as the page shows them, a short day). */
export interface InsightFormat {
	money: (euros: number) => string;
	day: (iso: string) => string;
}

const MONTH = new Intl.DateTimeFormat('fr-FR', { month: 'long', timeZone: 'UTC' });
const kwhText = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} kWh`;
const perDay = (n: number) => `${(Math.round(n * 10) / 10).toLocaleString('fr-FR')} kWh/j`;

/** « tes vacances de février » for an unnamed period, else « « Ski » (février) ». */
function absenceName(a: Absence): string {
	const month = MONTH.format(new Date(`${a.start}T12:00:00Z`));
	return a.label.trim() && a.label.trim() !== 'Vacances' ? `« ${a.label.trim()} » (${month})` : `tes vacances de ${month}`;
}

/**
 * One insight per absence: the heating when the signature expected some (warn when it ran as at
 * home, with the frost-protection saving as stake; good when it was turned down), then the
 * electricity when it stayed well above the standby (`standbyKwhDay`, kWh a day).
 */
export function absenceInsights(
	reports: readonly AbsenceReport[],
	standbyKwhDay: number | null,
	gasPrice: number | null,
	elecPrice: number,
	fmt: InsightFormat
): EnergyInsight[] {
	const out: EnergyInsight[] = [];
	for (const r of reports) {
		const name = absenceName(r.absence);
		const id = r.absence.start;
		if (r.gasDays && r.expectedHeating >= MIN_EXPECTED_HEATING) {
			const ratio = r.heating / r.expectedHeating;
			const savable = Math.max(0, r.heating - r.frostHeating);
			const saved = Math.max(0, r.expectedHeating - r.heating);
			const detail = `${r.gasDays} j absents : chauffage au gaz ≈ ${kwhText(r.heating)} (gaz du jour moins l’eau chaude maintenue au chaud), contre ≈ ${kwhText(r.expectedHeating)} attendus à la maison par la signature de chauffage aux mêmes températures, ≈ ${kwhText(r.frostHeating)} en mode hors-gel (consigne ${FROST_DROP} °C plus basse).`;
			if (ratio >= HIGH_RATIO)
				out.push({ id: `trip-heat-${id}`, once: true, tone: 'warn', text: `${name} : chauffage ≈ ${kwhText(r.heating)} en ton absence, hors-gel ?`, detail: `${detail} En jeu : ce que le hors-gel aurait évité.`, ...(gasPrice ? { euros: savable * gasPrice } : {}) });
			else if (ratio <= LOW_RATIO)
				out.push({ id: `trip-heat-${id}`, once: true, tone: 'good', text: `${name} : chauffage au ralenti, ≈ ${kwhText(saved)} évités`, detail: `${detail} En jeu : ce que la baisse a évité.`, ...(gasPrice ? { euros: saved * gasPrice } : {}) });
			else
				out.push({ id: `trip-heat-${id}`, once: true, tone: 'info', text: `${name} : chauffage à ${Math.round(ratio * 100)} % en ton absence`, detail: `${detail} En jeu : ce que le hors-gel aurait évité.`, ...(gasPrice ? { euros: savable * gasPrice } : {}) });
		}
		if (standbyKwhDay && r.elecDays >= 2) {
			const day = r.elec / r.elecDays;
			const over = day - standbyKwhDay;
			if (day > ELEC_LEFT_RATIO * standbyKwhDay && over >= ELEC_LEFT_KWH)
				out.push({
					id: `trip-elec-${id}`,
					once: true,
					tone: 'warn',
					text: `${name} : +${kwhText(over * r.elecDays)} d’élec. en ton absence`,
					detail: `${r.elecDays} j absents : ${kwhText(r.elec)} d’électricité${r.homePerDay !== null ? `, contre ${perDay(r.homePerDay)} les deux semaines avant le départ` : ''}. La veille vient de la demi-heure la plus basse des journées de la courbe : un appareil oublié (chauffe-eau, radiateur, déshumidificateur) ou un congélateur gourmand.`,
					euros: over * r.elecDays * elecPrice
				});
		}
	}
	return out;
}

/** The worst 1–3 abnormal days (gas and electricity together, by euros at stake) as one warning; none when there is none. */
export function abnormalInsight(gasDays: readonly AbnormalDay[], elecDays: readonly AbnormalDay[], gasPrice: number | null, elecPrice: number, fmt: InsightFormat): EnergyInsight[] {
	const price = (d: AbnormalDay) => (d.energy === 'gas' ? gasPrice : elecPrice);
	const worst = [...gasDays, ...elecDays].sort((a, b) => b.excess * (price(b) ?? 0.1) - a.excess * (price(a) ?? 0.1) || b.excess - a.excess).slice(0, 3);
	if (!worst.length) return [];
	const total = gasDays.length + elecDays.length;
	const part = (d: AbnormalDay) => `${fmt.day(d.day)} ${d.energy === 'gas' ? 'gaz' : 'élec.'} +${kwhText(d.excess)}`;
	const lines = worst.map((d) => `${fmt.day(d.day)} : ${d.energy === 'gas' ? 'gaz' : 'électricité'} ${kwhText(d.kwh)} pour ≈ ${kwhText(d.expected)} attendus`);
	return [
		{
			id: 'abnormal-days',
			once: true,
			tone: 'warn',
			text: `${total > 1 ? 'Jours anormaux' : 'Jour anormal'} : ${worst.map(part).join(', ')}`,
			euros: worst.reduce((s, d) => s + d.excess * (price(d) ?? 0), 0),
			detail: `${lines.join(' ; ')}. Gaz : attendu par la signature de chauffage à la température du jour ; électricité : médiane des mêmes jours de la semaine sur ${WEEKS_AROUND} semaines de chaque côté. Retenus au-delà de ${SIGMAS} écarts-types (vacances exclues)${total > worst.length ? ` ; ${total} jours en tout sur la période` : ''}.`
		}
	];
}
