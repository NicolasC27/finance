import { formatDateShort, formatEUR } from './format';
import { addDays, daysBetween, type ScheduleItem } from './schedule';

/**
 * Money expected on the account, as schedule deadlines (pure, testable): the pay month after month
 * and the yearly energy settlements. A pay is kind `income`, never a charge; a settlement is an
 * income when it is a refund and a debit when it is a balance to pay.
 */

export interface PayDate {
	date: string;
	/** Net known from the payslip (or the usual income); missing: the latest one, shown « ≈ ». */
	amount?: number;
	/** The date comes from a document and the bank pays on it. */
	exact: boolean;
	/** A cut already decided on that pay, taken off the usual amount (a savings plan match). */
	less?: { amount: number; why: string };
}

export interface PaySource {
	label: string;
	href: string;
	dates: readonly PayDate[];
	/** Amount carried to the dates without their own (the latest net paid). */
	usual: number;
	/** Why the carried amount, for the tooltip. */
	usualNote: string;
}

/** One pay deadline per expected date from `from` on, the dates without an amount at the usual one (« ≈ »). */
export function payItems(pay: PaySource | null, from: string, to: string): ScheduleItem[] {
	if (!pay) return [];
	return pay.dates
		.filter((d) => d.date >= from && d.date <= to)
		.map((d) => ({
			id: `pay:${d.date}`,
			date: d.date,
			kind: 'income' as const,
			categoryId: 'revenus' as const,
			label: pay.label,
			amount: d.amount ?? Math.max(0, Math.round((pay.usual - (d.less?.amount ?? 0)) * 100) / 100),
			href: pay.href,
			series: 'pay',
			cadence: 'mensuelle' as const,
			confidence: d.exact ? ('haute' as const) : ('moyenne' as const),
			...(d.exact ? {} : { doubt: 'Date à quelques jours près' }),
			...(d.amount === undefined ? { estimate: `≈ ${pay.usualNote}${d.less ? `, moins ${formatEUR(d.less.amount)} : ${d.less.why}` : ''}` } : {})
		}));
}

export interface SettlementSource {
	energy: 'gas' | 'elec';
	/** Cost minus what the instalments cover: positive to pay, negative refunded. */
	balance: number;
	due: string;
	from: string;
	to: string;
	cost: number;
	planned: number;
}

/** Days around its date in which a one-off supplier operation shows the settlement already made. */
export const SETTLED_WINDOW = 45;
/** Days a settlement not seen on the statements stays listed after its date. */
export const SETTLEMENT_GRACE = 15;

/**
 * Yearly energy settlement as a deadline on its date (`from` once gone by): a refund lands, a balance
 * to pay leaves. None under a euro, once a one-off supplier operation within SETTLED_WINDOW days of
 * its date shows it made, or SETTLEMENT_GRACE days after its date.
 */
export function settlementItem(s: SettlementSource | null, oneOffDates: readonly string[], from: string): ScheduleItem | null {
	if (!s || Math.abs(s.balance) < 1 || s.due < addDays(from, -SETTLEMENT_GRACE)) return null;
	if (oneOffDates.some((d) => Math.abs(daysBetween(d, s.due)) <= SETTLED_WINDOW)) return null;
	const refund = s.balance < 0;
	const name = s.energy === 'gas' ? 'gaz' : 'électricité';
	return {
		id: `settle:${s.energy}:${s.due}`,
		date: s.due < from ? from : s.due,
		kind: refund ? 'income' : 'debit',
		categoryId: 'energie',
		label: `Régularisation ${name}`,
		amount: Math.abs(s.balance),
		href: '/energie',
		confidence: 'moyenne',
		doubt: 'Date à quelques jours près : la facture annuelle, puis le délai de la dernière régularisation',
		estimate: `≈ ${refund ? 'remboursement' : 'à payer'} : du ${formatDateShort(s.from)} au ${formatDateShort(s.to)}, coût ≈ ${formatEUR(s.cost)} pour ${formatEUR(s.planned)} de mensualités`
	};
}
