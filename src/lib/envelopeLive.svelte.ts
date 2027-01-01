import { setBudget, budgetState } from './budget.svelte';
import { formatEUR } from './format';
import { showToast } from './ui.svelte';
import type { CategoryId } from './types';

/**
 * What the Budget table shares between its rows while something is being set: the change under way
 * (a drag or a typed amount; `to` when it is a transfer with another envelope) and the proposed
 * amounts of « Proposer mes budgets ».
 */

export interface EnvelopeChange {
	id: CategoryId;
	delta: number;
	to: CategoryId | null;
}

export const envelopeLive = $state<{ change: EnvelopeChange | null; proposal: Partial<Record<CategoryId, number>> | null }>({ change: null, proposal: null });

/** Takes one line out of the proposal, which ends with its last line. */
export function dropProposed(id: CategoryId): void {
	if (!envelopeLive.proposal || envelopeLive.proposal[id] === undefined) return;
	const rest = { ...envelopeLive.proposal };
	delete rest[id];
	envelopeLive.proposal = Object.keys(rest).length > 0 ? rest : null;
}

/** Validates every proposed line, with one toast whose « Annuler » restores them all. */
export function acceptProposal(): void {
	const proposal = envelopeLive.proposal;
	if (!proposal) return;
	const entries = Object.entries(proposal) as [CategoryId, number][];
	const before = entries.map(([id]) => [id, budgetState.budgets[id] ?? 0] as const);
	for (const [id, amount] of entries) setBudget(id, amount);
	envelopeLive.proposal = null;
	showToast(`${entries.length} enveloppe${entries.length > 1 ? 's' : ''} mise${entries.length > 1 ? 's' : ''} à jour`, 'Annuler', () => {
		for (const [id, amount] of before) setBudget(id, amount);
	});
}

/** Moves `amount` from one envelope to the other, with one toast whose « Annuler » restores both. */
export function transferBudget(from: { id: CategoryId; label: string; before: number }, to: { id: CategoryId; label: string; before: number }, amount: number): void {
	setBudget(from.id, from.before - amount);
	setBudget(to.id, to.before + amount);
	showToast(`${from.label} → ${to.label} : ${formatEUR(amount)}`, 'Annuler', () => {
		setBudget(from.id, from.before);
		setBudget(to.id, to.before);
	});
}
