import { waterFactors, type HeatingSignature } from './gasUses';
import { isOffPeak, type StoredContract } from './linky';
import { expectedDay } from './weatherNormal';
import type { MieleCycle } from './miele';
import type { EnergyInsight } from './energyInsights';

/**
 * The coming week on Énergie: the heating gas (or electricity) the forecast temperatures call for
 * against the last seven days, the cheapest slot to run the laundry, and a dry mild day to hang it
 * out instead of the dryer.
 */

/** Mean °C and rain (mm, null when not given) of a forecast day. */
export interface DayForecast {
	t: number;
	rain: number | null;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const sum = (v: readonly number[]) => v.reduce((s, x) => s + x, 0);

/** Days of a forecast answer (`daily.time`, `temperature_2m_mean`, `precipitation_sum`), days without a temperature left out. */
export function parseWeekForecast(json: unknown): Record<string, DayForecast> {
	const d = (json as { daily?: { time?: unknown[]; temperature_2m_mean?: unknown[]; precipitation_sum?: unknown[] } } | null)?.daily;
	const out: Record<string, DayForecast> = {};
	if (!Array.isArray(d?.time) || !Array.isArray(d?.temperature_2m_mean)) return out;
	d.time.forEach((day, i) => {
		const t = num(d.temperature_2m_mean![i]);
		const rain = Array.isArray(d.precipitation_sum) ? num(d.precipitation_sum[i]) : null;
		if (typeof day === 'string' && ISO_DAY.test(day) && t !== null && Math.abs(t) < 60) out[day] = { t: Math.round(t * 10) / 10, rain: rain === null ? null : Math.round(rain * 10) / 10 };
	});
	return out;
}

/** Days of a stored forecast kept when well formed. */
export function sanitizeForecastDays(raw: unknown): Record<string, DayForecast> {
	const out: Record<string, DayForecast> = {};
	if (!raw || typeof raw !== 'object') return out;
	for (const [day, v] of Object.entries(raw as Record<string, unknown>)) {
		const f = v as Partial<DayForecast> | null;
		const t = num(f?.t);
		if (ISO_DAY.test(day) && t !== null && Math.abs(t) < 60) out[day] = { t, rain: num(f?.rain) };
	}
	return out;
}

export interface WeekAhead {
	/** Forecast days counted (today and after, up to 7). */
	days: number;
	/** kWh the signature expects over the forecast days. */
	next: number;
	/** kWh it expects for the last seven days' temperatures, scaled to the same number of days. */
	last: number;
	meanNext: number;
	meanLast: number;
	/** Heating kWh in each (the part over hot water and cooking). */
	heatingNext: number;
	heatingLast: number;
}

/**
 * The coming days (today on, 7 at most) against the 7 days before today, both through the heating
 * signature so only the weather differs (absences and thermostat changes are not foreseen). Null
 * under 5 known days on either side.
 */
export function weekAhead(sig: HeatingSignature, forecast: Readonly<Record<string, DayForecast>>, temps: Readonly<Record<string, number>>, today: string): WeekAhead | null {
	const coming = Object.keys(forecast)
		.filter((d) => d >= today)
		.sort()
		.slice(0, 7);
	const past = Object.keys(temps)
		.filter((d) => d < today)
		.sort()
		.slice(-7)
		.filter((d) => daysApart(d, today) <= 7);
	if (coming.length < 5 || past.length < 5) return null;
	const all: Record<string, number> = { ...temps };
	for (const d of coming) all[d] = forecast[d]!.t;
	const factors = waterFactors([...past, ...coming], all);
	const model = (d: string) => expectedDay(sig, all[d]!, factors.get(d));
	const heat = (d: string) => sig.slope * Math.max(0, sig.threshold - all[d]!);
	const scale = coming.length / past.length;
	return {
		days: coming.length,
		next: sum(coming.map(model)),
		last: sum(past.map(model)) * scale,
		meanNext: sum(coming.map((d) => all[d]!)) / coming.length,
		meanLast: sum(past.map((d) => all[d]!)) / past.length,
		heatingNext: sum(coming.map(heat)),
		heatingLast: sum(past.map(heat)) * scale
	};
}

function daysApart(a: string, b: string): number {
	return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
}

/** Euros under which the coming week reads as the last one. */
const WEEK_NOISE_EUROS = 1;

/**
 * Insight of the coming week: warn when the cold calls for more (« Froid annoncé : ≈ +9 € de gaz
 * cette semaine »), good when it calls for less, info when about the same; kWh without a price.
 * Null when neither week needs heating.
 */
/** kWh the signature expects on one forecast day, with the day's forecast mean °C; null without a forecast. */
export function dayAhead(sig: HeatingSignature, forecast: Readonly<Record<string, DayForecast>>, temps: Readonly<Record<string, number>>, day: string): { kwh: number; t: number } | null {
	const f = forecast[day];
	if (!f) return null;
	return { kwh: expectedDay(sig, f.t, waterFactors([day], { ...temps, [day]: f.t }).get(day)), t: f.t };
}

export function weekAheadInsight(energy: 'gas' | 'elec', w: WeekAhead, price: number | null, money: (n: number) => string): EnergyInsight | null {
	if (w.heatingNext < 1 && w.heatingLast < 1) return null;
	const what = energy === 'gas' ? 'de gaz' : 'd’électricité';
	const delta = w.next - w.last;
	const amount = (kwh: number, signed: boolean) => {
		const sign = signed ? (kwh > 0 ? '+' : '−') : '';
		return price ? `${sign}${money(Math.abs(kwh) * price)}` : `${sign}${Math.round(Math.abs(kwh)).toLocaleString('fr-FR')} kWh`;
	};
	const small = price ? Math.abs(delta) * price < WEEK_NOISE_EUROS : Math.abs(delta) < 0.05 * w.last;
	const tone = small ? 'info' : delta > 0 ? 'warn' : 'good';
	const text = small
		? `Cette semaine : ≈ ${amount(w.next, false)} ${what} attendus, comme la semaine passée`
		: `${delta > 0 ? 'Froid annoncé' : 'Redoux annoncé'} : ≈ ${amount(delta, true)} ${what} cette semaine`;
	const deg = (t: number) => `${t.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °C`;
	const kwh = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} kWh`;
	const detail = `Prévision Open-Meteo des ${w.days} prochains jours : ${deg(w.meanNext)} en moyenne contre ${deg(w.meanLast)} sur les 7 derniers. La signature ${energy === 'gas' ? 'du gaz' : 'de l’électricité'} attend ≈ ${kwh(w.next)} contre ≈ ${kwh(w.last)}${price ? ` (≈ ${money(w.next * price)} contre ${money(w.last * price)})` : ''}. Seule la météo change dans ce calcul : absences et thermostat n’y sont pas.`;
	return { id: `week-${energy}`, tone, text, detail };
}

/** Price option of the electricity contract, from its prices (contract, invoices) or its wording. */
export type PriceOption = 'base' | 'offpeak' | 'tempo' | 'unknown';

/** Base, off-peak (HP/HC), Tempo, or unknown, from the option keys (optionKey) and the option wording. */
export function priceOption(keys: readonly string[], wording = ''): PriceOption {
	if (keys.some((k) => /^(bleu|blanc|rouge)\b/.test(k)) || /tempo|ejp/i.test(wording)) return 'tempo';
	if (keys.includes('hc') || /creuse|hp\s*\/\s*hc/i.test(wording)) return 'offpeak';
	if (keys.includes('base') || /base/i.test(wording)) return 'base';
	return 'unknown';
}

/** Peak and off-peak kWh prices (TTC) of a contract, null when it has not both. */
export function offPeakPrices(contract: StoredContract | null | undefined): { peak: number; offPeak: number } | null {
	const hp = contract?.kwh.hp?.ttc;
	const hc = contract?.kwh.hc?.ttc;
	return hp && hc ? { peak: hp, offPeak: hc } : null;
}

const slotOf = (d: Date) => d.getHours() * 2 + (d.getMinutes() >= 30 ? 1 : 0);
const hourLabel = (slot: number) => `${Math.floor(slot / 2)} h${slot % 2 ? ' 30' : ''}`;

/** Typical kWh of a washing cycle (40 °C) and of a dryer cycle, without a measured one (ADEME orders of magnitude). */
export const WASH_KWH = 0.8;
export const DRY_KWH = 2.5;
const isDryer = (type: string) => /s[èe]che/i.test(type);
const isWasher = (type: string) => /lave-linge|lavante/i.test(type);

/** Median kWh of the logged cycles of the appliances matching `name` (null without any measured). */
function medianKwh(cycles: readonly MieleCycle[], names: ReadonlySet<string>): number | null {
	const v = cycles
		.filter((c) => names.has(c.name) && c.kwh !== null && c.kwh > 0)
		.map((c) => c.kwh!)
		.sort((a, b) => a - b);
	return v.length ? v[Math.floor(v.length / 2)]! : null;
}

export interface LaundryInput {
	option: PriceOption;
	/** Off-peak half-hour range [start, end) (isOffPeak). */
	range: [number, number];
	now: Date;
	/** Peak and off-peak prices (contract, else the regulated ones). */
	prices: { peak: number; offPeak: number };
	/** Appliances known (Miele): name and type wording. */
	appliances: readonly { name: string; type: string }[];
	cycles: readonly MieleCycle[];
	money: (n: number) => string;
}

/**
 * Best slot for the washer and dryer: off-peak hours (now when inside them, else from their start),
 * with what a cycle saves there and, from the logged cycles of the last year, the euros a year
 * moving the peak-hour ones would save; with a Base option, the hour does not change the price.
 * Null with Tempo (the day's colour matters more than the hour).
 */
export function laundryInsight({ option, range, now, prices, appliances, cycles, money }: LaundryInput): EnergyInsight | null {
	if (option === 'tempo') return null;
	const laundry = appliances.filter((a) => isWasher(a.type) || isDryer(a.type));
	const subject = laundry.length ? laundry.map((a) => a.name).join(' et ') : 'Lessive';
	if (option === 'base') return null;
	const [start, end] = range;
	const inside = isOffPeak(slotOf(now), range);
	const gap = prices.peak - prices.offPeak;
	const names = new Set(laundry.map((a) => a.name));
	const perCycle = sum(laundry.length ? laundry.map((a) => medianKwh(cycles, new Set([a.name])) ?? (isDryer(a.type) ? DRY_KWH : WASH_KWH)) : [WASH_KWH]);
	const yearAgo = now.getTime() - 365 * 86_400_000;
	const logged = cycles.filter((c) => names.has(c.name) && c.kwh !== null && Date.parse(c.start) >= yearAgo);
	const peakCycles = logged.filter((c) => !isOffPeak(slotOf(new Date(c.start)), range));
	const firstLogged = Math.min(...logged.map((c) => Date.parse(c.start)));
	const spanDays = logged.length ? Math.max(30, (now.getTime() - firstLogged) / 86_400_000) : 0;
	const yearly = logged.length >= 3 ? (sum(peakCycles.map((c) => c.kwh!)) * gap * 365) / spanDays : 0;
	const when = inside ? `c’est l’heure creuse jusqu’à ${hourLabel(end)}` : `attendre ${hourLabel(start)} (heures creuses jusqu’à ${hourLabel(end)})`;
	const hint = option === 'unknown' ? ' Option tarifaire inconnue : vaut si ton contrat est en heures creuses.' : '';
	const habit = logged.length >= 3 ? ` ${peakCycles.length} des ${logged.length} cycles relevés sur l’année ont tourné en heures pleines.` : '';
	return {
		id: 'laundry-slot',
		tone: 'info',
		text: `${subject} : ${when}`,
		detail: `En heures creuses le kWh coûte ${money(prices.offPeak)} contre ${money(prices.peak)} : ≈ ${money(perCycle * gap)} de moins par ${laundry.some((a) => isDryer(a.type)) && laundry.some((a) => isWasher(a.type)) ? 'lavage + séchage' : 'cycle'} (${perCycle.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kWh${logged.length ? ' mesurés' : ' typiques'}). Le départ différé finit le cycle avant ${hourLabel(end)}.${habit}${hint}`,
		...(yearly >= 1 ? { euros: yearly } : {})
	};
}

/** Rain (mm) under which a day counts as dry, and the mildest mean temperature worth hanging out. */
const DRY_RAIN = 0.5;
const HANG_MIN_T = 10;

/**
 * Dry and mild day of the coming week to hang the laundry out instead of the dryer (the warmest
 * dry one, today only before noon), with the dryer cycle it saves; null without a dryer or such a day.
 */
export function dryingDayInsight(forecast: Readonly<Record<string, DayForecast>>, now: Date, today: string, dryer: { name: string; kwh: number } | null, kwhPrice: number, money: (n: number) => string): EnergyInsight | null {
	if (!dryer) return null;
	const days = Object.entries(forecast)
		.filter(([d, f]) => (d > today || (d === today && now.getHours() < 12)) && f.rain !== null && f.rain < DRY_RAIN && f.t >= HANG_MIN_T)
		.sort((a, b) => b[1].t - a[1].t || a[0].localeCompare(b[0]));
	const best = days[0];
	if (!best) return null;
	const [day, f] = best;
	const name = day === today ? 'aujourd’hui' : new Date(`${day}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long' });
	return {
		id: 'drying-day',
		tone: 'info',
		text: `${dryer.name} : ${name} s’annonce sec et doux (${Math.round(f.t)} °C), étendre plutôt`,
		detail: `Prévision Open-Meteo : ${f.t.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} °C en moyenne et ${f.rain!.toLocaleString('fr-FR')} mm de pluie. Un cycle de séchage évité ≈ ${dryer.kwh.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} kWh, soit ≈ ${money(dryer.kwh * kwhPrice)}.`
	};
}

/** The dryer among the appliances (Miele) or answered in the home questionnaire, with its cycle kWh. */
export function dryerOf(appliances: readonly { name: string; type: string }[], cycles: readonly MieleCycle[], answered: boolean | undefined): { name: string; kwh: number } | null {
	const d = appliances.find((a) => isDryer(a.type));
	if (d) return { name: d.name, kwh: medianKwh(cycles, new Set([d.name])) ?? DRY_KWH };
	return answered ? { name: 'Sèche-linge', kwh: DRY_KWH } : null;
}
