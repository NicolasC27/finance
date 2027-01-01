import type { CategoryId, Transaction } from './types';
import { isComputedEntry, isPending, signedAmount } from './data';
import { categorize, type MerchantCategoryMap } from './categories';
import { subcategorize } from './subcategories';
import { cleanLabel } from './format';
import { merchantLabel } from './merchant';
import { flowKind } from './flow';
import { CASH_RE, normalizeLabel } from './forecast';
import { daysBetween, isLoanLabel, sameAmountNearDate, samePrice, seriesDate, usualDayOfMonth, VARIABLE_SUBS, type ScheduleItem } from './schedule';

/**
 * New subscription seen twice only (pure, testable): a recurring debit enters the schedule from
 * its third occurrence (forecast.detectRecurring), but two debits of one label at the same price
 * about a month apart already announce the next one. It is shown as a tentative deadline, muted
 * below the 80 % reliability bar and counted in no total, until the third debit makes it a series.
 */

export interface NewSubscription {
	/** Grouping key (normalizeLabel): the series key it takes at its third debit. */
	key: string;
	label: string;
	categoryId: CategoryId;
	subId: string | null;
	/** Amount of the last debit (positive €). */
	amount: number;
	firstDate: string;
	lastDate: string;
	/** Expected third debit: one month after the last, on the usual day, a business day. */
	nextDate: string;
}

/** Days between the two debits of a monthly subscription. */
export const PAIR_GAP = { min: 26, max: 35 } as const;

/** The second debit is at most this many days before the reference day. */
export const PAIR_RECENT_DAYS = 40;

/** Window the two debits must be alone in: an older habit at the same merchant is no new subscription. */
const ALONE_DAYS = 400;

/** Tooltip reason of a tentative deadline. */
export const PAIR_DOUBT = 'Deux prélèvements seulement : à confirmer au prochain';

/**
 * Pairs of debits that look like a new monthly subscription on `refIso`: one normalised label with
 * exactly two debits over the last ALONE_DAYS, PAIR_GAP days apart, at the same price (within
 * 1 %), the last one within PAIR_RECENT_DAYS; an expense, never a variable subcategory (groceries,
 * fuel…) nor a cash withdrawal; its key not in `known` (the series already detected).
 */
export function detectNewSubscriptions(txs: readonly Transaction[], known: ReadonlySet<string>, refIso: string, overrides?: Record<string, CategoryId>, merchantMap?: MerchantCategoryMap): NewSubscription[] {
	const groups = new Map<string, Transaction[]>();
	for (const tx of txs) {
		if (isPending(tx) || isComputedEntry(tx) || tx.booking_date > refIso || daysBetween(tx.booking_date, refIso) > ALONE_DAYS) continue;
		const key = normalizeLabel(tx);
		if (!key || known.has(key)) continue;
		groups.set(key, [...(groups.get(key) ?? []), tx]);
	}
	const out: NewSubscription[] = [];
	for (const [key, list] of groups) {
		if (list.length !== 2 || list.some((t) => t.credit_debit_indicator !== 'DBIT')) continue;
		const [a, b] = [...list].sort((x, y) => x.booking_date.localeCompare(y.booking_date)) as [Transaction, Transaction];
		const gap = daysBetween(a.booking_date, b.booking_date);
		if (gap < PAIR_GAP.min || gap > PAIR_GAP.max || daysBetween(b.booking_date, refIso) > PAIR_RECENT_DAYS) continue;
		const amount = Math.abs(signedAmount(b));
		if (!samePrice(Math.abs(signedAmount(a)), amount)) continue;
		if (CASH_RE.test(b.remittance_information.join(' ').toUpperCase().trim())) continue;
		const categoryId = categorize(b, overrides, undefined, merchantMap);
		const subId = subcategorize(b, overrides, undefined, merchantMap);
		if (flowKind(categoryId) !== 'expense' || VARIABLE_SUBS.has(subId ?? '')) continue;
		out.push({
			key,
			label: merchantLabel(b.remittance_information) || cleanLabel(b.remittance_information),
			categoryId,
			subId,
			amount: Math.round(amount * 100) / 100,
			firstDate: a.booking_date,
			lastDate: b.booking_date,
			nextDate: seriesDate(b.booking_date, usualDayOfMonth([a.booking_date, b.booking_date]), 'mensuelle', 1)
		});
	}
	return out.sort((x, y) => x.nextDate.localeCompare(y.nextDate) || x.label.localeCompare(y.label, 'fr'));
}

/**
 * The tentative deadline of each new subscription whose expected debit falls between `from` and
 * `to`: low confidence (isDoubtful), `tentative`, and dropped when a deadline of `schedule` already
 * stands for it (its series, or a precise source at the same amount within 4 days: a payment in
 * several times, a loan instalment, a tax balance).
 */
export function newSubscriptionItems(subs: readonly NewSubscription[], from: string, to: string, schedule: readonly ScheduleItem[] = []): ScheduleItem[] {
	const out: ScheduleItem[] = [];
	for (const s of subs) {
		if (s.nextDate < from || s.nextDate > to) continue;
		const kind = s.categoryId === 'impots' ? ('tax' as const) : isLoanLabel(s.label) ? ('loan' as const) : ('debit' as const);
		const item: ScheduleItem = { id: `debit:${s.key}:${s.nextDate}`, date: s.nextDate, kind, categoryId: s.categoryId, label: s.label, detail: 'mensuelle', amount: s.amount, href: '/budget', confidence: 'faible', doubt: PAIR_DOUBT, series: `debit:${s.key}`, cadence: 'mensuelle', seen: { amount: s.amount, date: s.lastDate, count: 2 }, tentative: true };
		if (!schedule.some((i) => i.series === item.series || (!i.id.startsWith('debit:') && sameAmountNearDate(item, i)))) out.push(item);
	}
	return out;
}
