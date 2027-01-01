import { STALE_AFTER_DAYS } from './totals';

/**
 * One alert at a time: everything that waits for the user is ranked, and only the first thing to
 * do is shown in amber (sidebar badge, page chip, « À faire » strip). The others keep their count
 * in a neutral tone and move up once the first is handled. Pure: the stores feed `rankAttention`
 * (attention.svelte.ts).
 */

export type AttentionKind = 'overdue' | 'forecast' | 'portage' | 'anomaly' | 'envelopes' | 'refunds' | 'sort' | 'dueSoon' | 'freshness' | 'cash' | 'report';

export interface AttentionInput {
	/** Expected direct debits that did not come out. */
	overdue: number;
	/** Day the projected balance goes below zero (balanceForecast.ts), null when it never does. */
	forecast: string | null;
	/** Alert on the withholding tax (Portage). */
	portage: boolean;
	/** Recurring debits whose last amount left their usual range, not acknowledged yet (anomaly.ts). */
	anomaly: number;
	/** Envelopes past their budget this month. */
	envelopes: number;
	/** Refunds overdue. */
	refunds: number;
	/** Operations waiting in « Autre ». */
	sort: number;
	/** Deadlines within 3 days. */
	dueSoon: number;
	/** Last bank operation older than STALE_AFTER_DAYS. */
	stale: boolean;
	/** Cash wallet not checked for 30 days. */
	cash: boolean;
	/** Report of the last closed month not read yet. */
	report: boolean;
}

export interface AttentionItem {
	kind: AttentionKind;
	/** Things of that kind (1 for a yes/no item). */
	count: number;
	/** Something to do (amber when first) rather than to read (accent, never amber). */
	act: boolean;
	/** Why it comes first, in words (tooltip of the amber item). */
	why: string;
}

/** Most urgent first: what costs money or blocks the figures before what can wait. */
export const ATTENTION_ORDER: readonly AttentionKind[] = ['overdue', 'forecast', 'portage', 'anomaly', 'envelopes', 'refunds', 'sort', 'dueSoon', 'freshness', 'cash', 'report'];

const WHY: Record<AttentionKind, string> = {
	overdue: 'un prélèvement attendu n’est pas passé : à vérifier avant tout',
	forecast: 'le solde prévu passe sous zéro dans les semaines qui viennent',
	portage: 'ton prélèvement à la source demande une action',
	anomaly: 'un prélèvement habituel a changé de montant',
	envelopes: 'une enveloppe est dépassée ce mois',
	refunds: 'un remboursement attendu est en retard',
	sort: 'des opérations attendent en « Autre » : les chiffres du mois sont incomplets',
	dueSoon: 'une échéance tombe d’ici 3 jours',
	freshness: `le relevé a plus de ${STALE_AFTER_DAYS} jours : les chiffres ne sont plus à jour`,
	cash: 'le porte-monnaie n’a pas été vérifié depuis 30 jours',
	report: 'le rapport du mois est prêt à lire'
};

/** Kinds that are read, not done: they never take the amber. */
const READ_ONLY: ReadonlySet<AttentionKind> = new Set(['report']);

function countOf(input: AttentionInput, kind: AttentionKind): number {
	switch (kind) {
		case 'overdue':
			return input.overdue;
		case 'forecast':
			return input.forecast ? 1 : 0;
		case 'portage':
			return input.portage ? 1 : 0;
		case 'anomaly':
			return input.anomaly;
		case 'envelopes':
			return input.envelopes;
		case 'refunds':
			return input.refunds;
		case 'sort':
			return input.sort;
		case 'dueSoon':
			return input.dueSoon;
		case 'freshness':
			return input.stale ? 1 : 0;
		case 'cash':
			return input.cash ? 1 : 0;
		case 'report':
			return input.report ? 1 : 0;
	}
}

/** Pending items in priority order, absent kinds left out. */
export function rankAttention(input: AttentionInput): AttentionItem[] {
	return ATTENTION_ORDER.flatMap((kind) => {
		const count = countOf(input, kind);
		return count > 0 ? [{ kind, count, act: !READ_ONLY.has(kind), why: WHY[kind] }] : [];
	});
}

/** The one thing to do now (first actionable item), null when nothing waits. */
export function attentionTop(items: readonly AttentionItem[]): AttentionItem | null {
	return items.find((i) => i.act) ?? null;
}

/**
 * Tone of a kind: amber for the first thing to do, accent for something to read, neutral for the
 * rest of the queue; null when the kind is not pending.
 */
export function attentionTone(items: readonly AttentionItem[], kind: AttentionKind): 'amber' | 'accent' | 'neutral' | null {
	const item = items.find((i) => i.kind === kind);
	if (!item) return null;
	if (!item.act) return 'accent';
	return attentionTop(items)?.kind === kind ? 'amber' : 'neutral';
}

/** Tooltip line of a pending kind: why it is first, or its place in the queue. */
export function attentionNote(items: readonly AttentionItem[], kind: AttentionKind): string | null {
	const index = items.findIndex((i) => i.kind === kind);
	if (index < 0) return null;
	const item = items[index]!;
	if (!item.act) return null;
	const top = attentionTop(items);
	if (top?.kind === kind) return `En premier : ${item.why}.`;
	const rank = items.filter((i) => i.act).findIndex((i) => i.kind === kind) + 1;
	return `${rank}e dans la file, après « ${top ? WHY[top.kind].split(' :')[0] : ''} ».`;
}
