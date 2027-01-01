import { parseDailyMeans, parseForecast, parsePlaces, type Place, type Weather } from '../src/lib/weather.ts';
import { addDays, daysBetween } from '../src/lib/linky.ts';
import { parseWeekForecast, type DayForecast } from '../src/lib/weekAhead.ts';

/**
 * Weather through the local server, so the browser never calls another site. Two calls leave,
 * both without key or account: the town name typed in Réglages goes to the Open-Meteo geocoder
 * (to find the place), then only the coordinates of the chosen place go to the forecast API.
 * Forecasts are cached 20 minutes and kept as a fallback when Open-Meteo fails; calls time out
 * after 8 seconds.
 */

const GEOCODING = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
/** Days the forecast API reaches back; older days come from the archive, which overlaps it by a week. */
const RECENT_DAYS = 92;
const OVERLAP_DAYS = 7;
const DAYS_CACHE_MS = 6 * 3_600_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Longest range asked at once (about three years and a half). */
const MAX_RANGE_DAYS = 1300;
const TIMEOUT_MS = 8_000;
const CACHE_MS = 20 * 60_000;
const CACHE_MAX = 50;

const cache = new Map<string, { at: number; weather: Weather }>();
const daysCache = new Map<string, { at: number; days: Record<string, number> }>();
const WEEK_CACHE_MS = 60 * 60_000;
const weekCache = new Map<string, { at: number; days: Record<string, DayForecast> }>();

const COORDINATE = /^-?\d{1,3}(\.\d+)?$/;

/** Latitude and longitude read from a query string (decimal numbers only), rounded to 2 decimals (about 1 km). */
export function cleanCoordinates(lat: unknown, lon: unknown): { lat: number; lon: number } | null {
	if (typeof lat !== 'string' || typeof lon !== 'string' || !COORDINATE.test(lat.trim()) || !COORDINATE.test(lon.trim())) return null;
	const la = Number(lat);
	const lo = Number(lon);
	if (Math.abs(la) > 90 || Math.abs(lo) > 180) return null;
	return { lat: Math.round(la * 100) / 100, lon: Math.round(lo * 100) / 100 };
}

async function getJson(url: string): Promise<unknown> {
	const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
	if (!res.ok) throw new Error(`Open-Meteo : HTTP ${res.status}`);
	return res.json();
}

/** Up to five places matching a town name, in French. */
export async function searchPlaces(query: string): Promise<Place[]> {
	const url = `${GEOCODING}?name=${encodeURIComponent(query)}&count=5&language=fr&format=json`;
	return parsePlaces(await getJson(url));
}

/** Current weather and the day's range at a place: from the cache when fresh, from Open-Meteo otherwise, the stale entry when that fails. */
export async function weatherAt(lat: number, lon: number, now = Date.now()): Promise<Weather> {
	const key = `${lat},${lon}`;
	const hit = cache.get(key);
	if (hit && now - hit.at < CACHE_MS) return hit.weather;
	const url = `${FORECAST}?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=auto&forecast_days=1`;
	let weather: Weather | null;
	try {
		weather = parseForecast(await getJson(url));
	} catch (e) {
		if (hit) return hit.weather;
		throw e;
	}
	if (!weather) {
		if (hit) return hit.weather;
		throw new Error('Open-Meteo : réponse incomplète');
	}
	cache.delete(key);
	cache.set(key, { at: now, weather });
	while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
	return weather;
}

/** Start and end days of a forward range of MAX_RANGE_DAYS at most, or null. */
export function cleanDayRange(start: unknown, end: unknown): { start: string; end: string } | null {
	if (typeof start !== 'string' || typeof end !== 'string' || !ISO_DAY.test(start) || !ISO_DAY.test(end)) return null;
	const span = daysBetween(start, end);
	return span >= 0 && span <= MAX_RANGE_DAYS ? { start, end } : null;
}

/**
 * Daily mean temperatures (°C) of [start, end] at a place: the last RECENT_DAYS from the forecast
 * API (past days), older ones from the archive, both asked at once and overlapping by a week so no
 * day falls between them whatever the time zone; cached 6 hours. Days Open-Meteo has not got yet are
 * missing from the answer.
 */
export async function dailyTemperatures(lat: number, lon: number, start: string, end: string, now = Date.now()): Promise<Record<string, number>> {
	const key = `${lat},${lon},${start},${end}`;
	const hit = daysCache.get(key);
	if (hit && now - hit.at < DAYS_CACHE_MS) return hit.days;
	const today = new Date(now).toISOString().slice(0, 10);
	const recentFrom = addDays(today, -RECENT_DAYS);
	const archiveEnd = addDays(recentFrom, OVERLAP_DAYS);
	const [archive, recent] = await Promise.all([
		start < recentFrom ? getJson(`${ARCHIVE}?latitude=${lat}&longitude=${lon}&start_date=${start}&end_date=${end < archiveEnd ? end : archiveEnd}&daily=temperature_2m_mean&timezone=auto`) : null,
		end >= recentFrom ? getJson(`${FORECAST}?latitude=${lat}&longitude=${lon}&daily=temperature_2m_mean&past_days=${RECENT_DAYS}&forecast_days=1&timezone=auto`) : null
	]);
	const days: Record<string, number> = {};
	for (const [d, t] of Object.entries({ ...parseDailyMeans(archive), ...parseDailyMeans(recent) })) if (d >= start && d <= end) days[d] = t;
	daysCache.delete(key);
	daysCache.set(key, { at: now, days });
	while (daysCache.size > CACHE_MAX) daysCache.delete(daysCache.keys().next().value!);
	return days;
}

/**
 * Daily mean temperature and rain of the next 7 days (today first) at a place, for the gas of the
 * coming week and a dry day to hang the laundry: cached an hour, the stale entry when Open-Meteo fails.
 */
export async function weekForecast(lat: number, lon: number, now = Date.now()): Promise<Record<string, DayForecast>> {
	const key = `${lat},${lon}`;
	const hit = weekCache.get(key);
	if (hit && now - hit.at < WEEK_CACHE_MS) return hit.days;
	let days: Record<string, DayForecast>;
	try {
		days = parseWeekForecast(await getJson(`${FORECAST}?latitude=${lat}&longitude=${lon}&daily=temperature_2m_mean,precipitation_sum&forecast_days=7&timezone=auto`));
	} catch (e) {
		if (hit) return hit.days;
		throw e;
	}
	if (!Object.keys(days).length) {
		if (hit) return hit.days;
		throw new Error('Open-Meteo : réponse incomplète');
	}
	weekCache.delete(key);
	weekCache.set(key, { at: now, days });
	while (weekCache.size > CACHE_MAX) weekCache.delete(weekCache.keys().next().value!);
	return days;
}
