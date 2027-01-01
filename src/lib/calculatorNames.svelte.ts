/**
 * The calculator's names filled from the app (#441, #443): balance, budget left, monthly averages,
 * next pay, and from the Portage module the daily rate, the reserve and the conversions. Read only
 * while the calculator is open.
 */

import type { CalcScope } from './calculator';
import { named, portageConversions, PORTAGE_NAMES, scopeOf, type CalcName } from './calculatorNames';
import { getCurrentBalance, monthFigures } from './islands.svelte';
import { isModuleActive } from './modules.svelte';
import { monthRates } from './monthRoom';
import { reserveTotal } from './portage';
import { getSalaryPerCost, portageState } from './portage.svelte';
import { getBudgetAverages } from './projectionBase.svelte';
import { getExpectedPay } from './schedule.svelte';
import { todayIso } from './rangeCalendar';

/** Every name the app can fill today, the most used first. */
export function calcNames(): CalcName[] {
	const averages = getBudgetAverages();
	const out: CalcName[] = [
		...named('solde', 'Solde du compte courant', getCurrentBalance()),
		...named('reste', 'Reste du budget du mois', monthFigures(todayIso().slice(0, 7)).left?.left),
		...named('paie', 'Prochaine paie attendue', getExpectedPay()?.amount),
		...named('revenus', 'Revenus par mois, en moyenne', averages.months > 0 ? averages.income : null, `Moyenne sur ${averages.months} mois`),
		...named('depenses', 'Dépenses par mois, en moyenne', averages.months > 0 ? averages.expenses : null, `Moyenne sur ${averages.months} mois`)
	];
	if (!isModuleActive('portage')) return out;
	const data = portageState.data;
	const statement = [...(data.compte?.mois ?? [])].filter((m) => (m.ca ?? 0) > 0).sort((a, b) => b.mois.localeCompare(a.mois))[0];
	const rates = monthRates(statement);
	const ratio = getSalaryPerCost();
	out.push(...named('tjm', 'Tarif journalier', data.compte?.tjm), ...named('reserve', 'Réserve sur ton compte d’activité', data.compte ? reserveTotal(data.compte).total : null));
	out.push(...portageConversions(rates && ratio ? { ...rates, netBeforeTax: ratio.netBeforeTax, pasRate: ratio.pasRate } : null, data.compte?.tjm));
	return out;
}

/** Scope of the calculator; a portage conversion that cannot be filled says what to import. */
export function calcScope(names: readonly CalcName[] = calcNames()): CalcScope {
	return scopeOf(names, Object.fromEntries(PORTAGE_NAMES.map((n) => [n, `${n}( ) a besoin d’un compte d’activité et d’une fiche de paie du même mois`])));
}
