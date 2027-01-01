import { addDays, type Reading } from './linky';
import { expectedGas, type HeatingSignature } from './gasUses';
import type { EnergyInsight } from './energyInsights';

/**
 * This month's energy spend, estimated: the days already read count as they are; the past days not
 * read yet go through the model at their measured temperature, the coming days at the 7-day forecast
 * and then at the seasonal normal (mean of the same calendar days in the past years, ±3 days). The
 * model is the heating signature when it is reliable, else the mean of the last four weeks. The
 * range redoes the days at the normal 2 °C warmer and colder.
 */

export interface MonthForecast {
	month: string;
	kwh: number;
	low: number;
	high: number;
	readDays: number;
	forecastDays: number;
	normalDays: number;
}

/** Degrees the range moves the days beyond the forecast. */
const SPREAD = 2;
/** Past years a seasonal normal needs for a day. */
const NORMAL_MIN_YEARS = 2;

/** Mean temperature of the same calendar day (±3 days) in earlier years; null under NORMAL_MIN_YEARS. */
export function normalTemperature(temps: Readonly<Record<string, number>>, day: string): number | null {
	const year = Number(day.slice(0, 4));
	const values: number[] = [];
	const years = new Set<number>();
	for (let back = 1; back <= 5; back++) {
		const same = `${year - back}${day.slice(4)}`;
		for (let k = -3; k <= 3; k++) {
			const t = temps[addDays(same, k)];
			if (t === undefined) continue;
			values.push(t);
			years.add(year - back);
		}
	}
	return years.size >= NORMAL_MIN_YEARS ? values.reduce((s, t) => s + t, 0) / values.length : null;
}

/**
 * kWh of the month of `today` (read days + forecast + normals), with a low/high range; null when a
 * coming day has neither a forecast nor a normal, or under a week of readings in the last four.
 */
export function monthForecast(readings: readonly Reading[], temps: Readonly<Record<string, number>>, forecast: Readonly<Record<string, { t: number }>>, sig: HeatingSignature | null, today: string): MonthForecast | null {
	const month = today.slice(0, 7);
	const byDay = new Map(readings);
	const recent = readings.filter(([d]) => d >= addDays(today, -28) && d < today).map(([, wh]) => wh / 1000);
	if (recent.length < 7) return null;
	const flat = recent.reduce((s, k) => s + k, 0) / recent.length;
	const model = (t: number) => (sig ? expectedGas(sig, t) : flat);
	let kwh = 0;
	let low = 0;
	let high = 0;
	let readDays = 0;
	let forecastDays = 0;
	let normalDays = 0;
	for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
		const wh = byDay.get(d);
		if (wh !== undefined && d < today) {
			kwh += wh / 1000;
			low += wh / 1000;
			high += wh / 1000;
			readDays++;
			continue;
		}
		const f = d < today ? temps[d] : forecast[d]?.t;
		if (f !== undefined) {
			const k = model(f);
			kwh += k;
			low += k;
			high += k;
			forecastDays++;
			continue;
		}
		const n = normalTemperature(temps, d);
		if (n === null) return null;
		kwh += model(n);
		low += model(n + SPREAD);
		high += model(n - SPREAD);
		normalDays++;
	}
	return { month, kwh, low: Math.min(low, high), high: Math.max(low, high), readDays, forecastDays, normalDays };
}

/** « Novembre : ≈ 95 € (85–110 €) » for gas and electricity together, an estimate; none without a forecast. */
export function spendInsight(
	gas: MonthForecast | null,
	elec: MonthForecast | null,
	prices: { gas: number | null; gasMonthly: number; elec: number; elecMonthly: number },
	fmt: { month: (m: string) => string; money: (n: number) => string }
): EnergyInsight[] {
	const parts = [elec ? { f: elec, price: prices.elec, sub: prices.elecMonthly, name: 'élec.' } : null, gas && prices.gas ? { f: gas, price: prices.gas, sub: prices.gasMonthly, name: 'gaz' } : null].filter(
		(p): p is { f: MonthForecast; price: number; sub: number; name: string } => !!p
	);
	if (!parts.length) return [];
	const total = (pick: (f: MonthForecast) => number) => parts.reduce((s, p) => s + pick(p.f) * p.price + p.sub, 0);
	const mid = total((f) => f.kwh);
	const lo = total((f) => f.low);
	const hi = total((f) => f.high);
	const f = parts[0]!.f;
	const range = hi - lo >= 2 ? ` (${fmt.money(lo)}–${fmt.money(hi)})` : '';
	const detail = parts
		.map((p) => `${p.name} : ${Math.round(p.f.kwh).toLocaleString('fr-FR')} kWh (${p.f.readDays} j relevés, ${p.f.forecastDays} j de prévision, ${p.f.normalDays} j à la normale de saison)`)
		.join(' ; ');
	return [
		{
			id: 'month-spend',
			tone: 'info',
			text: `${fmt.month(f.month)} : ≈ ${fmt.money(mid)}${range}`,
			detail: `Estimation, abonnements compris. ${detail}. Fourchette : jours après la prévision 2 °C plus doux ou plus froids que la normale.`
		}
	];
}
