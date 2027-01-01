/**
 * Sunrise and sunset of a day at a place (pure module, testable with tsx), in local clock hours of
 * the browser: the NOAA general solar position equations (fractional year, equation of time,
 * declination; zenith 90.833° for refraction and the sun's radius), within a few minutes in France.
 * Null near the poles when the sun stays up or down all day.
 */

const RAD = Math.PI / 180;

export function sunTimes(date: Date, lat: number, lon: number): { rise: number; set: number } | null {
	const dayOfYear = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(date.getFullYear(), 0, 1)) / 86_400_000) + 1;
	const g = ((2 * Math.PI) / 365) * (dayOfYear - 1);
	const eqMinutes = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
	const decl =
		0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
	const cosH = Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl)) - Math.tan(lat * RAD) * Math.tan(decl);
	if (cosH < -1 || cosH > 1) return null;
	const ha = Math.acos(cosH) / RAD;
	const offset = -date.getTimezoneOffset();
	const toHours = (utcMinutes: number) => ((((utcMinutes + offset) / 60) % 24) + 24) % 24;
	return { rise: toHours(720 - 4 * (lon + ha) - eqMinutes), set: toHours(720 - 4 * (lon - ha) - eqMinutes) };
}
