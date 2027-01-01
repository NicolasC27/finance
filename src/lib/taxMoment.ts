/**
 * What the income tax page asks of the user right now (#416), by where today stands in the life
 * of an income year: adjust the withholding while enough months are left, use what expires on
 * 31 December, file the return, read the notice. Pure and testable.
 */

export type FiscalPhase = 'before' | 'rate' | 'yearEnd' | 'wait' | 'return' | 'notice' | 'settlement' | 'over';

/** Where `today` stands for the income year `year`: the year itself, then the year after. */
export function fiscalPhase(year: number, today: string): FiscalPhase {
	const next = year + 1;
	if (today < `${year}-01-01`) return 'before';
	if (today < `${year}-11-01`) return 'rate';
	if (today <= `${year}-12-31`) return 'yearEnd';
	if (today < `${next}-04-01`) return 'wait';
	if (today <= `${next}-06-30`) return 'return';
	if (today < `${next}-09-01`) return 'notice';
	if (today <= `${next}-12-31`) return 'settlement';
	return 'over';
}

/** Fewest months still to be paid for a new withholding rate to land in time (it applies after one to two months). */
export const RATE_CHANGE_MIN_MONTHS = 3;

/** A PER payment is only pointed at from this bracket on: below, the tax saved now is about what the exit will cost. */
export const PER_MIN_RATE = 30;

/** Fewest euros of room worth a line. */
const LEVER_MIN = 20;

export interface YearEndInput {
	/** Payment that empties the current bracket, its rate and the tax it saves; null when none applies. */
	per: { amount: number; rate: number; saved: number } | null;
	/** Home help of the year: payments seen, their real cost and the cap of the credit. */
	homeHelp: { operations: number; cost: number; cap: number };
	/** Crypto disposals of the year: exempt so far, their total, and the exemption threshold; null without any. */
	crypto: { exempt: boolean; proceeds: number; threshold: number } | null;
}

export type YearEndLever = { id: 'per'; amount: number; rate: number; saved: number } | { id: 'homeHelp'; amount: number } | { id: 'crypto'; amount: number };

/**
 * What expires on 31 December, each with the room left: a PER payment in the 30 % bracket or
 * above, home help spending still under the cap of the 50 % credit (only when some was paid this
 * year), crypto sales still possible under the exemption threshold (only while exempt).
 */
export function yearEndLevers(i: YearEndInput): YearEndLever[] {
	const out: YearEndLever[] = [];
	if (i.per && i.per.rate >= PER_MIN_RATE && i.per.amount >= LEVER_MIN && i.per.saved > 0) out.push({ id: 'per', amount: Math.round(i.per.amount), rate: i.per.rate, saved: Math.round(i.per.saved) });
	const helpRoom = Math.round(i.homeHelp.cap - i.homeHelp.cost);
	if (i.homeHelp.operations > 0 && helpRoom >= LEVER_MIN) out.push({ id: 'homeHelp', amount: helpRoom });
	const cryptoRoom = i.crypto ? Math.floor(i.crypto.threshold - i.crypto.proceeds) : 0;
	if (i.crypto?.exempt && cryptoRoom >= LEVER_MIN) out.push({ id: 'crypto', amount: cryptoRoom });
	return out;
}

/** Days from `today` to 31 December of its year, today not counted. */
export function daysLeftInYear(today: string): number {
	const end = Date.UTC(Number(today.slice(0, 4)), 11, 31);
	const now = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1, Number(today.slice(8, 10)));
	return Math.round((end - now) / 86_400_000);
}
