import { persistJson } from './storage';

/** Which simulator the Simulateur page shows: the budget what-if or the portage one (savings plan). */
export type SimulatorView = 'budget' | 'portage';

/** Element id of the savings plan card, also the anchor of the links that open it. */
export const SAVINGS_PLAN_ANCHOR = 'plan-epargne';

export const simulatorView = $state<{ v: SimulatorView }>({ v: 'budget' });

/** Before a link lands on the Simulateur page: shows the view that holds its target (an anchor or a selector). */
export function prepareSimulator(target?: string): void {
	if (target?.includes(SAVINGS_PLAN_ANCHOR) || target?.includes('data-savings')) simulatorView.v = 'portage';
}

/** Reference cards of the savings plan simulator: open until folded with their « − » (kept between visits). */
export type SavingsFold = 'tax' | 'compare' | 'year';

const FOLDS_KEY = 'budget:simulator-folds';

function loadFolds(): Record<SavingsFold, boolean> {
	try {
		const v = JSON.parse(localStorage.getItem(FOLDS_KEY) ?? 'null') as Partial<Record<SavingsFold, boolean>> | null;
		return { tax: v?.tax !== false, compare: v?.compare !== false, year: v?.year !== false };
	} catch {
		return { tax: true, compare: true, year: true };
	}
}

export const savingsFolds = $state(loadFolds());

export function toggleSavingsFold(id: SavingsFold): void {
	savingsFolds[id] = !savingsFolds[id];
	persistJson(FOLDS_KEY, $state.snapshot(savingsFolds));
}
