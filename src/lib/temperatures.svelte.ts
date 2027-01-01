import { persistJson } from './storage';
import { describeFailure, fetchLocal } from './localApi';
import { addDays } from './linky';
import { weatherState } from './weather.svelte';
import { sanitizeForecastDays, type DayForecast } from './weekAhead';
import { firstMissingDay } from './weather';

/**
 * Daily mean outdoor temperatures of the place set in Météo, for the gas heating signature and the
 * temperature shown per day and month on Énergie. Kept in their own key, asked from the local server
 * (Open-Meteo) once a day: from the last known day a week back (from the first hole when an older
 * answer came back short; a day still missing once asked is skipped after), or the whole range
 * the first time or when the place changes.
 */

const KEY = 'budget:temperatures';
/** Days kept and asked at most (the server accepts about three years and a half). */
const KEEP_DAYS = 1200;

export interface TemperatureLog {
	lat: number;
	lon: number;
	/** Mean °C per day. */
	days: Record<string, number>;
	/** First day asked: the log covers the range from there even when Open-Meteo had no value for it. */
	from?: string;
	/** Day holes are looked for from: the ones before it are days Open-Meteo itself lacks. */
	checked?: string;
	syncedOn?: string;
}

const round = (n: number) => Math.round(n * 100) / 100;

function sanitize(raw: unknown): TemperatureLog | null {
	const r = raw as Partial<TemperatureLog> | null;
	if (!r || !Number.isFinite(r.lat) || !Number.isFinite(r.lon) || !r.days || typeof r.days !== 'object') return null;
	const days: Record<string, number> = {};
	for (const [d, t] of Object.entries(r.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(t) && Math.abs(t) < 60) days[d] = t;
	return { lat: r.lat!, lon: r.lon!, days, ...(typeof r.from === 'string' ? { from: r.from } : {}), ...(typeof r.checked === 'string' ? { checked: r.checked } : {}), ...(typeof r.syncedOn === 'string' ? { syncedOn: r.syncedOn } : {}) };
}

function load(): TemperatureLog | null {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY);
		return sanitize(raw ? JSON.parse(raw) : null);
	} catch {
		return null;
	}
}

export const temperatureState = $state({ log: load(), syncing: false, error: '' });

/** Temperatures of the current place (none when no place is set or the log is of another place). */
export function getTemperatures(): Record<string, number> {
	const place = weatherState.place;
	const log = temperatureState.log;
	return place && log && log.lat === round(place.lat) && log.lon === round(place.lon) ? log.days : {};
}

/** Sync asked while another runs (a place change, a new first day): run once it ends. */
let pending: { start: string; today: string } | null = null;

/** Brings the daily temperatures from `start` (or KEEP_DAYS back) to yesterday, once a day. */
export async function syncTemperatures(start: string, today: string): Promise<void> {
	const place = weatherState.place;
	if (!place) return;
	if (temperatureState.syncing) {
		pending = { start, today };
		return;
	}
	const lat = round(place.lat);
	const lon = round(place.lon);
	const log = temperatureState.log?.lat === lat && temperatureState.log.lon === lon ? temperatureState.log : null;
	const oldest = addDays(today, -KEEP_DAYS);
	const first = start < oldest ? oldest : start;
	const known = Object.keys(log?.days ?? {}).sort();
	const covered = !!log?.from && log.from <= first && known.length > 0;
	const since = log?.checked && log.checked > first ? log.checked : first;
	const hole = covered ? firstMissingDay(log!.days, since, addDays(known.at(-1)!, -8)) : null;
	if (log?.syncedOn === today && covered && !hole) return;
	const end = addDays(today, -1);
	const from = covered ? (hole ?? addDays(known.at(-1)!, -7)) : first;
	if (from > end) return;
	temperatureState.syncing = true;
	try {
		const body = await fetchLocal<{ days?: Record<string, number> }>(`/__weather/days?lat=${lat}&lon=${lon}&start=${from}&end=${end}`);
		const now = weatherState.place;
		if (now && round(now.lat) === lat && round(now.lon) === lon) {
			const days: Record<string, number> = {};
			for (const [d, t] of Object.entries({ ...(log?.days ?? {}), ...(body.days ?? {}) })) if (d >= oldest) days[d] = t;
			let checked = covered ? log!.checked : undefined;
			if (hole) {
				let d = hole;
				while (d < end && days[d] === undefined) d = addDays(d, 1);
				if (d !== hole && days[d] !== undefined) checked = d;
			}
			temperatureState.log = { lat, lon, days, from: covered ? log!.from! : first, ...(checked ? { checked } : {}), syncedOn: today };
			temperatureState.error = '';
			persistJson(KEY, temperatureState.log);
		}
	} catch (e) {
		temperatureState.error = describeFailure(e);
	} finally {
		temperatureState.syncing = false;
		const next = pending;
		pending = null;
		if (next) void syncTemperatures(next.start, next.today);
	}
}

const FORECAST_KEY = 'budget:temperature-forecast';
/** Age after which the week's forecast is asked again (Open-Meteo updates it every few hours). */
const FORECAST_MAX_AGE_MS = 3 * 3_600_000;

/** Mean °C and rain of the next 7 days at a place, as last asked (a cache: never undone nor restored). */
export interface TemperatureForecast {
	lat: number;
	lon: number;
	/** When it was asked (ms). */
	at: number;
	days: Record<string, DayForecast>;
}

function loadForecast(): TemperatureForecast | null {
	try {
		const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(FORECAST_KEY);
		const r = (raw ? JSON.parse(raw) : null) as Partial<TemperatureForecast> | null;
		if (!r || !Number.isFinite(r.lat) || !Number.isFinite(r.lon) || !Number.isFinite(r.at)) return null;
		return { lat: r.lat!, lon: r.lon!, at: r.at!, days: sanitizeForecastDays(r.days) };
	} catch {
		return null;
	}
}

export const forecastState = $state({ forecast: loadForecast(), syncing: false, error: '' });

/** The week's forecast of the current place (empty when none was asked there). */
export function getForecast(): Record<string, DayForecast> {
	const place = weatherState.place;
	const f = forecastState.forecast;
	return place && f && f.lat === round(place.lat) && f.lon === round(place.lon) ? f.days : {};
}

/** Asks the next 7 days' forecast when the stored one is older than three hours or of another place. */
export async function syncForecast(now = Date.now()): Promise<void> {
	const place = weatherState.place;
	if (!place || forecastState.syncing) return;
	const lat = round(place.lat);
	const lon = round(place.lon);
	const f = forecastState.forecast;
	if (f && f.lat === lat && f.lon === lon && now - f.at < FORECAST_MAX_AGE_MS) return;
	forecastState.syncing = true;
	try {
		const body = await fetchLocal<{ days?: unknown }>(`/__weather/week?lat=${lat}&lon=${lon}`);
		forecastState.forecast = { lat, lon, at: now, days: sanitizeForecastDays(body.days) };
		forecastState.error = '';
		persistJson(FORECAST_KEY, forecastState.forecast);
	} catch (e) {
		forecastState.error = describeFailure(e);
	} finally {
		forecastState.syncing = false;
	}
}
