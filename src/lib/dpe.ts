import { addDays, type HomeEquipment, type Reading } from './linky';
import type { HeatingSignature } from './gasUses';
import type { EnergyInsight } from './energyInsights';
import { DPE_CLASSES, type DpeClass } from './dpeRecord';

/**
 * The home against the DPE scale (diagnostic de performance énergétique, 2021 method): the real
 * gas and electricity of the last twelve months, per m², turned into the DPE's primary energy and
 * greenhouse gas and read on its classes; the heat loss per m² from the heating signature.
 *
 * Sources:
 * - classes: arrêté du 31 mars 2021 relatif au DPE (JORF 15 avril 2021), double threshold, the
 *   worse of energy (kWh EP/m²/an) and climate (kg CO₂eq/m²/an) gives the class; homes under 40 m²
 *   get raised thresholds since the arrêté du 25 mars 2024 (not applied here: the class is then a
 *   cautious one);
 * - electricity primary energy factor: 2.3 (2021 method), 1.9 from 1 January 2026 (arrêté du
 *   13 août 2025, JORF 26 août 2025), 1.7 from 1 January 2027 (arrêté du 19 août 2026); gas 1;
 * - emission factors (3CL-DPE 2021 annex): natural gas 0.227 kg CO₂eq/kWh PCI, electricity 0.079
 *   for heating and 0.065 for hot water; gas meters count PCS, PCI = PCS / 1.11 (GRDF).
 * The DPE counts five conventional uses (heating, hot water, cooling, lighting, auxiliaries) for a
 * standard occupancy at 19 °C: cooking and appliances are left out here too, lighting and
 * auxiliaries (a few kWh/m²) are not measured apart.
 */

export { DPE_CLASSES, type DpeClass } from './dpeRecord';

/** Upper bounds of classes A to F (G above): primary energy kWh/m²/an and kg CO₂eq/m²/an. */
const ENERGY_BOUNDS = [70, 110, 180, 250, 330, 420];
const CLIMATE_BOUNDS = [6, 11, 30, 50, 70, 100];
const PCS_PER_PCI = 1.11;
const GAS_CO2 = 0.227;
const ELEC_HEATING_CO2 = 0.079;
const ELEC_WATER_CO2 = 0.065;
/** Electric hot water a year per person (kWh), the usual order of magnitude of a storage heater. */
const ELEC_WATER_PER_PERSON = 800;
/** Fewest days of readings in the year for the benchmark, and of summer days for the electric base. */
const MIN_DAYS = 300;
const MIN_SUMMER_DAYS = 30;

/** Primary energy factor of electricity for a DPE made on `day` (ISO). */
export function electricityFactor(day: string): number {
	return day < '2026-01-01' ? 2.3 : day < '2027-01-01' ? 1.9 : 1.7;
}

/** Class of a primary energy (kWh EP/m²/an) and an emission (kg CO₂eq/m²/an): the worse of both. */
export function dpeClassOf(ep: number, ghg: number): DpeClass {
	const rank = (v: number, bounds: readonly number[]) => {
		const i = bounds.findIndex((b) => v <= b);
		return i < 0 ? 6 : i;
	};
	return DPE_CLASSES[Math.max(rank(ep, ENERGY_BOUNDS), rank(ghg, CLIMATE_BOUNDS))]!;
}

/** Energy of the last twelve months, split as the DPE needs it (kWh, scaled to 365 days). */
export interface EnergyYear {
	/** All the gas (PCS) and all the electricity. */
	gas: number;
	elec: number;
	/** Gas for heating and hot water (PCS), cooking taken off. */
	gasHeatWater: number;
	/** Electric heating (over the summer base) and electric hot water (estimated per person). */
	elecHeating: number;
	elecWater: number;
}

/**
 * The 365 days before `today`: gas and electricity totals (each scaled to the year, null under
 * MIN_DAYS readings of both when both meters exist), cooking gas from the signature taken off;
 * electric heating, when the home says so, is the electricity over the median summer day (June to
 * September), electric hot water ELEC_WATER_PER_PERSON a person.
 */
export function energyYear(elec: readonly Reading[], gas: readonly Reading[], today: string, home: HomeEquipment | undefined, sig: HeatingSignature | null): EnergyYear | null {
	const from = addDays(today, -365);
	const inYear = (r: readonly Reading[]) => r.filter(([d]) => d >= from && d < today);
	const e = inYear(elec);
	const g = inYear(gas);
	if ((elec.length && e.length < MIN_DAYS) || (gas.length && g.length < MIN_DAYS) || (!e.length && !g.length)) return null;
	const total = (r: readonly Reading[]) => r.reduce((s, [, wh]) => s + wh / 1000, 0);
	const gasYear = g.length ? (total(g) * 365) / g.length : 0;
	const elecYear = e.length ? (total(e) * 365) / e.length : 0;
	let elecHeating = 0;
	if (home?.heating === 'electric') {
		const summer = e.filter(([d]) => d.slice(5, 7) >= '06' && d.slice(5, 7) <= '09').map(([, wh]) => wh / 1000).sort((a, b) => a - b);
		if (summer.length >= MIN_SUMMER_DAYS) {
			const base = summer[summer.length >> 1]!;
			elecHeating = (e.reduce((s, [, wh]) => s + Math.max(0, wh / 1000 - base), 0) * 365) / e.length;
		}
	}
	const elecWater = home?.hotWater === 'electric' ? ELEC_WATER_PER_PERSON * (home.persons ?? 2.2) : 0;
	return { gas: gasYear, elec: elecYear, gasHeatWater: Math.max(0, gasYear - (sig?.cooking ?? 0) * 365), elecHeating, elecWater: Math.min(elecWater, elecYear) };
}

/** The home on the DPE scale. */
export interface HomeBenchmark {
	/** All gas and electricity per m² (kWh final energy a year). */
	finalAll: number;
	/** The DPE uses per m²: final energy, primary energy and kg CO₂eq a year. */
	finalDpe: number;
	ep: number;
	ghg: number;
	cls: DpeClass;
	/** Electricity primary energy factor used. */
	factor: number;
}

/** A year of energy over a surface (m²) on the DPE scale of `day`; null without a surface. */
export function homeBenchmark(y: EnergyYear, surface: number, day: string): HomeBenchmark | null {
	if (!(surface > 0)) return null;
	const factor = electricityFactor(day);
	const gasPci = y.gasHeatWater / PCS_PER_PCI;
	const elecDpe = y.elecHeating + y.elecWater;
	const ep = (gasPci + elecDpe * factor) / surface;
	const ghg = (gasPci * GAS_CO2 + y.elecHeating * ELEC_HEATING_CO2 + y.elecWater * ELEC_WATER_CO2) / surface;
	return { finalAll: (y.gas + y.elec) / surface, finalDpe: (gasPci + elecDpe) / surface, ep, ghg, cls: dpeClassOf(ep, ghg), factor };
}

const n0 = (v: number) => Math.round(v).toLocaleString('fr-FR');
const n2 = (v: number) => (Math.round(v * 100) / 100).toLocaleString('fr-FR');

/**
 * Insights of the DPE benchmark: the class the real consumption earns against the declared one
 * (good when better, warn when worse), and the heat loss per m² when the heating is on gas.
 */
export function dpeInsights(y: EnergyYear | null, home: HomeEquipment | undefined, sig: HeatingSignature | null, today: string): EnergyInsight[] {
	const surface = home?.surface;
	if (!surface) return [];
	const out: EnergyInsight[] = [];
	const b = y ? homeBenchmark(y, surface, today) : null;
	if (b) {
		const declared = home?.dpeClass;
		const diff = declared ? DPE_CLASSES.indexOf(declared) - DPE_CLASSES.indexOf(b.cls) : 0;
		const text = `Conso réelle : tranche ${b.cls}${declared ? ` (DPE ${declared})` : ''} · ${n0(b.finalAll)} kWh/m²/an`;
		const parts = [
			`12 derniers mois sur ${n0(surface)} m² : ${n0(b.finalAll)} kWh/m² d’énergie en tout (gaz ${n0(y!.gas)} kWh, électricité ${n0(y!.elec)} kWh).`,
			`Usages du DPE (chauffage, eau chaude ; sans cuisson ni appareils, ni éclairage et ventilation) : ${n0(b.finalDpe)} kWh/m² d’énergie finale, le gaz compté en PCI (compteur ÷ 1,11).`,
			`Le DPE note l’énergie primaire : gaz × 1, électricité × ${n2(b.factor)} (coefficient ${today.slice(0, 4)}), soit ${n0(b.ep)} kWh EP/m²/an, et le climat : ${n0(b.ghg)} kg CO₂/m²/an ; la classe est la moins bonne des deux (A ≤ 70/6, B ≤ 110/11, C ≤ 180/30, D ≤ 250/50, E ≤ 330/70, F ≤ 420/100, G au-delà).`,
			home?.dpeKwhM2 ? `Ton DPE prévoit ${n0(home.dpeKwhM2)} kWh/m²/an d’énergie finale pour ces usages.` : '',
			surface < 40 ? 'Sous 40 m², le DPE officiel relève ses seuils (arrêté du 25 mars 2024) : la classe d’ici est prudente.' : '',
			'Le DPE suppose 19 °C et une occupation type : l’écart vient aussi de tes habitudes.'
		];
		out.push({ id: 'dpe-class', tone: !declared || diff === 0 ? 'info' : diff > 0 ? 'good' : 'warn', text, detail: parts.filter(Boolean).join(' ') });
	}
	return out;
}
