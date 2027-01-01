/**
 * Names the calculator understands (#441, #443): values of the app and the portage conversions,
 * each with the label and the hint shown in the list. Pure; `calculatorNames.svelte.ts` fills them
 * from the app.
 */

import { plainName, type CalcScope } from './calculator';

export interface CalcName {
	name: string;
	label: string;
	/** A value of the app… */
	value?: number;
	/** …or a conversion of one number, written `name(x)`. */
	fn?: (x: number) => number;
	/** Where it comes from, for the tooltip. */
	hint?: string;
}

/** A value kept only when the app has it. */
export function named(name: string, label: string, value: number | null | undefined, hint?: string): CalcName[] {
	return value !== null && value !== undefined && Number.isFinite(value) ? [{ name, label, value: Math.round(value * 100) / 100, ...(hint ? { hint } : {}) }] : [];
}

export interface PortageShares {
	/** Shares of the turnover taken before the salary: management fee, activity charges, reserve. */
	fees: number;
	charges: number;
	reserve: number;
	/** Net before income tax per € of salary cost, and the withholding rate (%). */
	netBeforeTax: number;
	pasRate: number;
}

const cents = (n: number) => Math.round(n * 100) / 100;

export const PORTAGE_NAMES = ['net', 'ca', 'jours'] as const;

/**
 * Portage conversions at the shares of the newest statement and payslip: `net(x)` the net pay
 * before income tax a turnover gives, `ca(x)` the turnover a net pay needs, `jours(x)` the days of
 * work a spend costs at the net daily pay after withholding. Empty without the shares; `jours`
 * needs the daily rate.
 */
export function portageConversions(shares: PortageShares | null, dailyRate: number | undefined): CalcName[] {
	if (!shares) return [];
	const perEuro = (1 - shares.fees - shares.charges - shares.reserve) * shares.netBeforeTax;
	if (!(perEuro > 0)) return [];
	const out: CalcName[] = [
		{ name: 'net', label: 'Salaire net pour un chiffre d’affaires', fn: (x) => cents(x * perEuro), hint: 'Net avant impôt, aux parts de ton dernier compte d’activité et de ta dernière fiche de paie' },
		{ name: 'ca', label: 'Chiffre d’affaires pour un salaire net', fn: (x) => cents(x / perEuro), hint: 'L’inverse de net( )' }
	];
	const netDay = (dailyRate ?? 0) * perEuro * (1 - shares.pasRate / 100);
	if (netDay > 0) out.push({ name: 'jours', label: 'Jours de travail pour une dépense', fn: (x) => cents(x / netDay), hint: 'Au net d’une journée, après prélèvement à la source' });
	return out;
}

/** The scope a list of names gives the calculator; `missing` says why a known conversion is not there. */
export function scopeOf(names: readonly CalcName[], missing: Record<string, string> = {}): CalcScope {
	const scope: CalcScope = { values: {}, functions: {}, missing: {} };
	for (const n of names) {
		if (n.fn) scope.functions[plainName(n.name)] = n.fn;
		else if (n.value !== undefined) scope.values[plainName(n.name)] = n.value;
	}
	for (const [name, why] of Object.entries(missing)) if (!(name in scope.functions) && !(name in scope.values)) scope.missing![name] = why;
	return scope;
}
