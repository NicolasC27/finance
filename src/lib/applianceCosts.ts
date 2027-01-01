import { addDays, type Reading } from './linky';

/**
 * What each metered plug costs, from the daily energy the plug counts itself (Meross ConsumptionX,
 * kept in the plug log): measured, no estimate. Only complete days (before `today`) from
 * `today` − `APPLIANCE_DAYS` count; a plug needs `APPLIANCE_MIN_DAYS` of them.
 */

export const APPLIANCE_DAYS = 30;
export const APPLIANCE_MIN_DAYS = 7;
const MONTH_DAYS = 30.44;

export interface ApplianceCost {
	uuid: string;
	name: string;
	kwh: number;
	days: number;
	/** Cost of those days at `price`, and the same per month; null without a price. */
	euros: number | null;
	perMonth: number | null;
	/** Share of the home's electricity (Linky) over the days both counted; null without them. */
	share: number | null;
}

const inWindow = (d: string, today: string) => d >= addDays(today, -APPLIANCE_DAYS) && d < today;

export function applianceCosts(
	plugs: readonly { uuid: string; name: string }[],
	daily: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>,
	home: readonly Reading[],
	price: number | null,
	today: string
): ApplianceCost[] {
	const homeWh = new Map(home.map(([d, wh]) => [d, wh]));
	const rate = price !== null && price > 0 ? price : null;
	return plugs
		.flatMap((p): ApplianceCost[] => {
			const days = Object.entries(daily[p.uuid] ?? {})
				.filter(([d, wh]) => inWindow(d, today) && Number.isFinite(wh) && wh >= 0)
				.sort((a, b) => a[0].localeCompare(b[0]));
			if (days.length < APPLIANCE_MIN_DAYS) return [];
			const kwh = days.reduce((s, [, wh]) => s + wh, 0) / 1000;
			const both = days.filter(([d]) => homeWh.has(d));
			const homeKwh = both.reduce((s, [d]) => s + homeWh.get(d)!, 0) / 1000;
			const plugKwh = both.reduce((s, [, wh]) => s + wh, 0) / 1000;
			const euros = rate === null ? null : kwh * rate;
			return [
				{
					uuid: p.uuid,
					name: p.name,
					kwh,
					days: days.length,
					euros,
					perMonth: euros === null ? null : (euros / days.length) * MONTH_DAYS,
					share: both.length >= APPLIANCE_MIN_DAYS && homeKwh > 0 ? Math.min(1, plugKwh / homeKwh) : null
				}
			];
		})
		.sort((a, b) => b.kwh / b.days - a.kwh / a.days);
}

/**
 * Share of the home's electricity (Linky) drawn by all the plugs together, over the days of the
 * window every plug and the meter counted; null under APPLIANCE_MIN_DAYS such days or above 100 %.
 */
export function appliancesShare(
	plugs: readonly { uuid: string }[],
	daily: Readonly<Record<string, Readonly<Record<string, number>> | undefined>>,
	home: readonly Reading[],
	today: string
): { share: number; days: number } | null {
	if (!plugs.length) return null;
	let plugWh = 0;
	let homeWh = 0;
	let days = 0;
	for (const [d, wh] of home) {
		if (!inWindow(d, today)) continue;
		const each = plugs.map((p) => daily[p.uuid]?.[d]);
		if (!each.every((x) => typeof x === 'number' && Number.isFinite(x) && x >= 0)) continue;
		plugWh += (each as number[]).reduce((s, x) => s + x, 0);
		homeWh += wh;
		days++;
	}
	const share = homeWh > 0 ? plugWh / homeWh : null;
	return days >= APPLIANCE_MIN_DAYS && share !== null && share <= 1 ? { share, days } : null;
}
