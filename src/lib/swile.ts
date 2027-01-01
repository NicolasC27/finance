import type { PortageData, VoucherCredit, VoucherSpend } from './portage';

/**
 * Swile card (pure, testable): the wallets and operations the server reads from Swile's employee
 * API, normalised, then merged into the portage data. Meal-voucher payments become the detailed
 * Swile meals, culture-wallet payments and credits the culture vouchers. Only the part each
 * wallet paid counts: the part paid with the bank card is already on the bank statement, and a
 * declined payment moved no money. Imported entries carry an `sw:` id; a hand-typed entry with
 * the same day and amount (same amount within CREDIT_MATCH_DAYS for a credit) gives way to it.
 */

export type SwileWalletKind = 'meal' | 'culture';

export interface SwileWallet {
	kind: SwileWalletKind;
	label: string;
	/** Balance (€). */
	balance: number;
	/** What the card can still pay today (€), the daily cap applied. */
	today?: number;
	expireOn?: string;
}

export interface SwileOperation {
	/** Operation id and wallet: one operation can draw on two wallets. */
	id: string;
	date: string;
	name: string;
	wallet: SwileWalletKind;
	/** Signed amount drawn on (negative) or credited to (positive) that wallet (€). */
	amount: number;
	kind: 'payment' | 'refund' | 'credit';
}

export interface SwileSync {
	at: string;
	/** Oldest day the imported operations cover: from then on the meals are the real ones. */
	from: string;
	wallets: SwileWallet[];
	/** Meal-voucher credits (day and €): they date the payslip's titres-restaurant. */
	credits?: { date: string; amount: number }[];
}

/** Days after the end of its pay month within which Swile credits a month's titres-restaurant. */
export const CREDIT_AFTER_DAYS = 45;

/** Day Swile credited a pay month's titres-restaurant worth `value`: the first meal credit of that amount from the month's last days to CREDIT_AFTER_DAYS after it. */
export function creditDay(credits: readonly { date: string; amount: number }[] | undefined, monthEnd: string, value: number): string | null {
	const hit = (credits ?? []).filter((c) => Math.abs(c.amount - value) < 0.01 && dayGap(monthEnd, c.date) >= -5 && dayGap(monthEnd, c.date) <= CREDIT_AFTER_DAYS).sort((a, b) => a.date.localeCompare(b.date))[0];
	return hit?.date ?? null;
}

export const IMPORTED_PREFIX = 'sw:';
export const CREDIT_MATCH_DAYS = 45;

const r2 = (n: number) => Math.round(n * 100) / 100;
const dayGap = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function walletKind(type: unknown, subType: unknown): SwileWalletKind | null {
	if (type === 'meal_voucher' || type === 'Wallets::MealVoucherWallet') return 'meal';
	if ((type === 'gift' || type === 'Wallets::GiftWallet') && (subType === 'CULTURE' || subType === undefined)) return 'culture';
	return null;
}

/** Wallets of `get-wallets`: meal vouchers and culture only, archived ones left out. Null when the answer is not the expected one. */
export function parseWallets(body: unknown): SwileWallet[] | null {
	if (!isRecord(body) || !Array.isArray(body.wallets)) return null;
	const out: SwileWallet[] = [];
	for (const w of body.wallets) {
		if (!isRecord(w) || w.archivedAt) continue;
		const kind = walletKind(w.type, w.subType ?? w.giftType);
		const balance = isRecord(w.balance) ? num(w.balance.value) : undefined;
		if (!kind || balance === undefined) continue;
		const today = isRecord(w.dailyAvailableBalance) ? num(w.dailyAvailableBalance.value) : undefined;
		const expireOn = str(w.expireOn)?.slice(0, 10);
		out.push({ kind, label: kind === 'meal' ? 'Titres-restaurant' : 'Culture', balance: r2(balance), ...(kind === 'meal' && today !== undefined ? { today: r2(today) } : {}), ...(expireOn ? { expireOn } : {}) });
	}
	return out;
}

export interface OperationsPage {
	operations: SwileOperation[];
	/** Cursor of the next (older) page, null on the last one. */
	next: string | null;
	/** Day of the oldest operation on the page. */
	oldest: string | null;
}

/** One page of `list-user-operations`. Null when the answer is not the expected one. */
export function parseOperationsPage(body: unknown): OperationsPage | null {
	if (!isRecord(body) || !Array.isArray(body.items)) return null;
	const operations: SwileOperation[] = [];
	let oldest: string | null = null;
	for (const item of body.items) {
		if (!isRecord(item)) continue;
		const id = str(item.id);
		const date = str(item.date)?.slice(0, 10);
		if (!id || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
		if (!oldest || date < oldest) oldest = date;
		const credit = item.type === 'Operations::Emission';
		const parts = new Map<SwileWalletKind, number>();
		for (const t of Array.isArray(item.transactions) ? item.transactions : []) {
			if (!isRecord(t) || t.status === 'DECLINED' || t.status === 'CANCELED' || t.status === 'CANCELLED') continue;
			const wallet = isRecord(t.wallet) ? walletKind(t.wallet.type, t.wallet.subType ?? undefined) : walletKind(t.paymentMethod, undefined);
			const cents = isRecord(t.amount) ? num(t.amount.value) : undefined;
			if (!wallet || cents === undefined) continue;
			parts.set(wallet, (parts.get(wallet) ?? 0) + cents);
		}
		for (const [wallet, cents] of parts) {
			if (!cents) continue;
			const amount = r2(cents / 100);
			operations.push({ id: `${id}:${wallet}`, date, name: str(item.name) ?? 'Swile', wallet, amount, kind: credit ? 'credit' : amount < 0 ? 'payment' : 'refund' });
		}
	}
	const more = body.hasMore === true && typeof body.nextCursor === 'string' && body.nextCursor ? body.nextCursor : null;
	return { operations, next: more, oldest };
}

export interface SwileMerge {
	data: PortageData;
	/** Imported entries new to the data. */
	added: number;
	/** Hand-typed entries replaced by an imported one. */
	replaced: number;
}

const imported = (id: string) => id.startsWith(IMPORTED_PREFIX);

/** Drops the hand-typed entries one imported entry stands for (each hand entry at most once). */
function withoutTyped<T extends VoucherCredit>(list: readonly T[], incoming: readonly VoucherCredit[], same: (a: VoucherCredit, b: VoucherCredit) => boolean): { kept: T[]; replaced: number } {
	const gone = new Set<string>();
	for (const n of incoming) {
		const hit = list.find((x) => !imported(x.id) && !gone.has(x.id) && same(x, n));
		if (hit) gone.add(hit.id);
	}
	return { kept: list.filter((x) => !gone.has(x.id)), replaced: gone.size };
}

/** Puts the new imported entries in; `keep` carries over what the user changed on an entry already there. */
function upsert<T extends VoucherCredit>(list: readonly T[], incoming: readonly T[], keep: (old: T, next: T) => T = (_, next) => next): { list: T[]; added: number } {
	const byId = new Map(list.map((x) => [x.id, x]));
	let added = 0;
	for (const n of incoming) {
		const old = byId.get(n.id);
		if (!old) added++;
		byId.set(n.id, old ? keep(old, n) : n);
	}
	return { list: [...byId.values()].sort((a, b) => a.date.localeCompare(b.date)), added };
}

const keepCategory = (old: VoucherSpend, next: VoucherSpend): VoucherSpend => {
	const out: VoucherSpend = { ...next, categoryId: old.categoryId };
	if (old.subId) out.subId = old.subId;
	else delete out.subId;
	return out;
};

const sameDayAmount = (a: VoucherCredit, b: VoucherCredit) => a.date === b.date && Math.abs(a.montant - b.montant) < 0.005;
const sameCredit = (a: VoucherCredit, b: VoucherCredit) => Math.abs(a.montant - b.montant) < 0.005 && Math.abs(dayGap(a.date, b.date)) <= CREDIT_MATCH_DAYS;

/** Merges a Swile read into the portage data (meal credits stay with the payslip). */
export function mergeSwile(data: PortageData, wallets: readonly SwileWallet[], operations: readonly SwileOperation[], at: string): SwileMerge {
	const spend = (o: SwileOperation, categoryId: VoucherSpend['categoryId'], subId?: string): VoucherSpend => ({ id: IMPORTED_PREFIX + o.id, date: o.date, montant: r2(-o.amount), libelle: o.name, categoryId, ...(subId ? { subId } : {}) });
	const meals = operations.filter((o) => o.wallet === 'meal' && o.kind !== 'credit').map((o) => spend(o, 'alimentation', 'restaurants'));
	const cultureSpends = operations.filter((o) => o.wallet === 'culture' && o.kind !== 'credit').map((o) => spend(o, 'loisirs'));
	const cultureCredits: VoucherCredit[] = operations.filter((o) => o.wallet === 'culture' && o.kind === 'credit').map((o) => ({ id: IMPORTED_PREFIX + o.id, date: o.date, montant: r2(o.amount), libelle: o.name }));

	const m = withoutTyped(data.swile ?? [], meals, sameDayAmount);
	const cs = withoutTyped(data.cheques.depenses, cultureSpends, sameDayAmount);
	const cc = withoutTyped(data.cheques.credits, cultureCredits, sameCredit);
	const nm = upsert(m.kept, meals, keepCategory);
	const ns = upsert(cs.kept, cultureSpends, keepCategory);
	const nc = upsert(cc.kept, cultureCredits);

	const days = operations.map((o) => o.date).sort();
	const from = [data.swileSync?.from, days[0]].filter((d): d is string => !!d).sort()[0] ?? at.slice(0, 10);
	const credits = new Map((data.swileSync?.credits ?? []).map((c) => [`${c.date}:${c.amount}`, c]));
	for (const o of operations) if (o.wallet === 'meal' && o.kind === 'credit') credits.set(`${o.date}:${o.amount}`, { date: o.date, amount: o.amount });
	const creditList = [...credits.values()].sort((a, b) => a.date.localeCompare(b.date));
	return {
		data: { ...data, swile: nm.list, cheques: { credits: nc.list, depenses: ns.list }, swileSync: { at, from, wallets: [...wallets], ...(creditList.length ? { credits: creditList } : {}) } },
		added: nm.added + ns.added + nc.added,
		replaced: m.replaced + cs.replaced + cc.replaced
	};
}

/**
 * One kind of wallet as a whole. Swile opens a new culture wallet for each grant, each with its own
 * expiry: the balance of a kind is the sum of its wallets and its expiry the nearest one among those
 * still holding money. Null when no wallet of that kind was read.
 */
export function walletOfKind(wallets: readonly SwileWallet[] | undefined, kind: SwileWalletKind): SwileWallet | null {
	const parts = (wallets ?? []).filter((w) => w.kind === kind);
	if (parts.length === 0) return null;
	const caps = parts.filter((w) => w.today !== undefined);
	const expiries = parts
		.filter((w) => w.expireOn && w.balance > 0)
		.map((w) => w.expireOn!)
		.sort();
	return {
		kind,
		label: parts[0]!.label,
		balance: r2(parts.reduce((a, w) => a + w.balance, 0)),
		...(caps.length ? { today: r2(caps.reduce((a, w) => a + w.today!, 0)) } : {}),
		...(expiries[0] ? { expireOn: expiries[0] } : {})
	};
}

/** Days of meals the meal-voucher balance still pays at the daily cap. */
export function mealDaysLeft(balance: number, cap: number): number {
	return cap > 0 ? Math.floor(balance / cap + 1e-9) : 0;
}

const addDays = (iso: string, n: number): string => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Easter Sunday (Meeus/Jones/Butcher). */
function easter(y: number): string {
	const a = y % 19;
	const b = Math.floor(y / 100);
	const c = y % 100;
	const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
	const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
	const m = Math.floor((a + 11 * h + 22 * l) / 451);
	const month = Math.floor((h + l - 7 * m + 114) / 31);
	const day = ((h + l - 7 * m + 114) % 31) + 1;
	return `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/** French public holidays of a year. */
export function frenchHolidays(y: number): Set<string> {
	const e = easter(y);
	return new Set([...['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((d) => `${y}-${d}`), addDays(e, 1), addDays(e, 39), addDays(e, 50)]);
}

export function isWorkingDay(iso: string): boolean {
	const wd = new Date(`${iso}T12:00:00Z`).getUTCDay();
	return wd !== 0 && wd !== 6 && !frenchHolidays(Number(iso.slice(0, 4))).has(iso);
}

export interface MealMonthEnd {
	/** Working days left in the month (today counts while no meal was paid today). */
	workdays: number;
	perDay: number;
	/** Balance needed to reach the end of the month at that pace. */
	need: number;
	short: number;
}

/** Below this many meals in the window the pace means nothing, and the daily cap stands in for it. */
const PACE_MIN_MEALS = 3;
const PACE_DAYS = 28;

/**
 * Will the balance last until the end of the month (#379)? Pace: what was paid per working day over
 * the last four weeks, at most the daily cap. Null on the last working day once it is over.
 */
export function mealMonthEnd(spends: readonly { date: string; montant: number }[], balance: number, cap: number, today: string): MealMonthEnd | null {
	const monthEnd = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10);
	let workdays = 0;
	for (let d = spends.some((s) => s.date === today) ? addDays(today, 1) : today; d <= monthEnd; d = addDays(d, 1)) if (isWorkingDay(d)) workdays++;
	if (!workdays) return null;
	const from = addDays(today, -PACE_DAYS);
	const recent = spends.filter((s) => s.date >= from && s.date < today && s.montant > 0);
	let past = 0;
	for (let d = from; d < today; d = addDays(d, 1)) if (isWorkingDay(d)) past++;
	const pace = recent.length >= PACE_MIN_MEALS && past ? recent.reduce((s, m) => s + m.montant, 0) / past : cap;
	const perDay = Math.round(Math.min(pace, cap) * 100) / 100;
	const need = Math.round(perDay * workdays * 100) / 100;
	return { workdays, perDay, need, short: Math.max(0, Math.round((need - balance) * 100) / 100) };
}

/** True for an entry the Swile import brought (deleting it would only bring it back). */
export const isImportedSwile = (id: string): boolean => imported(id);
