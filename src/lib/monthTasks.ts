import { txKey } from './categories';
import { signedAmount } from './data';
import { merchantLabel } from './merchant';
import { recurringExpenses, type RecurringExpense } from './lucca';
import type { ExpenseReport, MatchedLine } from './portage';
import type { Transaction } from './types';

/**
 * « À faire ce mois » (#292–#294), pure: the admin tasks of the month gathered from the portage,
 * Lucca, ameli and backup data, the professional purchases still to declare and the monthly
 * remote-work allowance.
 */

const fold = (s: string) => s.trim().toLowerCase();
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86_400_000);
export const isTelework = (nature: string): boolean => /t[ée]l[ée]travail/i.test(nature);

/** Share of a merchant's purchases already declared from which its other purchases count as professional. */
const PRO_SHARE = 0.5;
const PRO_DAYS = 60;

/**
 * Card purchases of the last 60 days at a merchant whose purchases were mostly declared in
 * expense reports (half or more), not matched to any expense line, not ignored: the ones to
 * declare. Merchants bought from privately as well (a big online shop…) stay out.
 */
export function proPurchases(txs: readonly Transaction[], matches: ReadonlyMap<string, readonly MatchedLine[]>, ignored: ReadonlySet<string>, today: string): Transaction[] {
	const matched = new Set<string>();
	const declared = new Map<string, number>();
	for (const lines of matches.values())
		for (const r of lines) {
			if (!r.tx) continue;
			matched.add(txKey(r.tx));
			const m = fold(merchantLabel(r.tx.remittance_information));
			if (m) declared.set(m, (declared.get(m) ?? 0) + 1);
		}
	const bought = new Map<string, number>();
	const debits = txs.filter((t) => t.booking_date && signedAmount(t) < 0 && t.source !== 'portage' && t.source !== 'cash');
	for (const t of debits) {
		const m = fold(merchantLabel(t.remittance_information));
		if (declared.has(m)) bought.set(m, (bought.get(m) ?? 0) + 1);
	}
	return debits
		.filter((t) => {
			const m = fold(merchantLabel(t.remittance_information));
			const age = daysBetween(today, t.booking_date);
			return declared.has(m) && declared.get(m)! / bought.get(m)! >= PRO_SHARE && age >= 0 && age <= PRO_DAYS && !matched.has(txKey(t)) && !ignored.has(txKey(t));
		})
		.sort((a, b) => b.booking_date.localeCompare(a.booking_date));
}

/** The remote-work line of the month is in an expense report (PDF or Lucca claim) or waits as a Lucca draft. */
export const teleworkDeclared = (notes: readonly ExpenseReport[], month: string, drafts: readonly { date: string; nature?: string }[] = []): boolean =>
	notes.some((n) => n.lignes.some((l) => isTelework(l.nature) && l.date.slice(0, 7) === month)) || drafts.some((d) => !!d.nature && isTelework(d.nature) && d.date.slice(0, 7) === month);

/** What the remote-work draft reuses: the latest recurring line of that nature, null when there is none. */
export const teleworkPreset = (notes: readonly ExpenseReport[]): RecurringExpense | null => recurringExpenses(notes, 10).find((r) => isTelework(r.nature)) ?? null;

export type TaskAction = { kind: 'go'; href: string } | { kind: 'external'; href: string } | { kind: 'telework' } | { kind: 'backup' } | { kind: 'import' };

export interface MonthTask {
	id: string;
	label: string;
	detail?: string;
	action: TaskAction;
	/** The app sees it done by itself (no tick needed). */
	auto: boolean;
	/** Amount this task sets aside for the income tax, and its income year, recorded when ticked. */
	setAside?: { amount: number; year: number };
}

export interface TaskInput {
	today: string;
	portage: boolean;
	imports: { month: string; payslip?: boolean; statement?: boolean }[];
	confirm: { id: string; month: string; count: number }[];
	luccaCreated: { id: string; month: string }[];
	telework: { preset: boolean; declared: boolean } | null;
	pro: number;
	ameli: { active: boolean; readAt?: string };
	/** Cloud copy: its last upload, and the last write of the encrypted backup (ms) it should follow. */
	cloud: { target: string; lastAt: string; error: string; folderAt: number } | null;
	luccaUrl: string;
	ameliUrl: string;
	/** Months of the Krak statements already imported (YYYY-MM); null when Krak is not used. */
	krak?: { months: readonly string[] } | null;
	/**
	 * Savings plans of the portage company (#428): last day of the payment window open today for an
	 * eligible user, and the match ceiling left on each plan this year; null when no payment can start.
	 */
	savingsPlan?: { windowTo: string; left: readonly { label: string; amount: number }[]; format: (n: number) => string } | null;
	/** Voluntary payment of noted savings plan payments to wire this month (#431): the amount and the days the employer asks for. */
	savingsWire?: { amount: number; from: string; to: string; format: (n: number) => string } | null;
	/** The yearly gift vouchers form applies (portage company benefit, form due by 15 November). */
	giftVouchers?: boolean;
	/** Amount the income tax estimate leaves to pay for income year `year`; `format` shows or hides the figures. */
	taxDue?: { amount: number; year: number; saved: number; format: (n: number) => string } | null;
}

/** Month `k` months after a YYYY-MM month. */
const shiftMonth = (m: string, k: number) => {
	const [y, mo] = m.split('-').map(Number) as [number, number];
	const d = new Date(Date.UTC(y, mo - 1 + k, 1));
	return d.toISOString().slice(0, 7);
};

/**
 * Krak statements to import (#310): every month after the last one imported up to last month (the
 * statement of a month comes out once it is over), at most 3. Krak spends reach the app only
 * through these PDFs (the Kraken API does not see them).
 */
export function krakMissing(months: readonly string[], today: string): string[] {
	if (!months.length) return [];
	const last = [...months].sort().at(-1)!;
	const due = shiftMonth(today.slice(0, 7), -1);
	const out: string[] = [];
	for (let m = shiftMonth(last, 1); m <= due; m = shiftMonth(m, 1)) out.push(m);
	return out.slice(-3);
}

const monthName = (m: string) => new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(new Date(`${m}-15T12:00:00Z`));

const dayName = (iso: string) => new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

/** The gift vouchers form of the portage company is due each year by this day (month and day, two digits). */
const GIFT_VOUCHERS = { month: '11', lastDay: '15' } as const;

/** Months left to set money aside before the September settlement of income year `year`, this one included; 0 or less once it has begun. */
export function monthsBeforeSettlement(today: string, year: number): number {
	const [y, m] = today.split('-').map(Number) as [number, number];
	return (year + 1 - y) * 12 + 9 - m;
}

export function monthTasks(i: TaskInput): MonthTask[] {
	const out: MonthTask[] = [];
	const month = i.today.slice(0, 7);
	if (i.portage) {
		for (const t of i.imports) out.push({ id: `import-${t.month}`, label: `Importer les PDF de ${monthName(t.month)}`, detail: [t.payslip && 'fiche de paie', t.statement && 'compte d’activité'].filter(Boolean).join(', '), action: { kind: 'go', href: '/portage' }, auto: true });
		for (const t of i.confirm) out.push({ id: `confirm-${t.id}`, label: `Confirmer ${t.count} achat${t.count > 1 ? 's' : ''} de la note de ${monthName(t.month)}`, action: { kind: 'go', href: '/portage' }, auto: true });
		for (const m of i.luccaCreated) out.push({ id: `lucca-${m.id}`, label: `Valider la note de frais de ${monthName(m.month)} dans Lucca`, detail: 'créée mais pas encore envoyée', action: { kind: 'external', href: i.luccaUrl }, auto: true });
		if (i.telework && !i.telework.declared) out.push({ id: `telework-${month}`, label: `Déclarer le télétravail de ${monthName(month)}`, detail: i.telework.preset ? 'brouillon prêt : nature, montant et justificatif du mois dernier' : undefined, action: { kind: 'telework' }, auto: true });
		if (i.pro > 0) out.push({ id: `pro-${month}`, label: `${i.pro} achat${i.pro > 1 ? 's' : ''} pro à déclarer`, detail: 'des commerçants que tu déclares d’habitude', action: { kind: 'go', href: '/portage#a-declarer' }, auto: true });
	}
	if (i.ameli.active && (!i.ameli.readAt || daysBetween(i.today, i.ameli.readAt.slice(0, 10)) > 30)) out.push({ id: `ameli-${month}`, label: 'Ouvrir ameli pour mettre à jour la Santé', detail: i.ameli.readAt ? `rien reçu depuis le ${i.ameli.readAt.slice(8, 10)}/${i.ameli.readAt.slice(5, 7)}` : 'rien reçu pour l’instant', action: { kind: 'external', href: i.ameliUrl }, auto: true });
	for (const m of krakMissing(i.krak?.months ?? [], i.today)) out.push({ id: `krak-${m}`, label: `Importer le relevé Krak de ${monthName(m)}`, detail: 'PDF de l’appli Krak, déposé dans Imports', action: { kind: 'import' }, auto: true });
	const open = i.savingsPlan?.left.filter((l) => l.amount > 0) ?? [];
	if (i.savingsPlan && open.length) out.push({ id: `savings-${month}`, label: `Plan d’épargne : consignes d’abondement à donner avant le ${dayName(i.savingsPlan.windowTo)}`, detail: `abondement ${i.today.slice(0, 4)} restant : ${open.map((l) => `${l.label} ${i.savingsPlan!.format(l.amount)}`).join(', ')}`, action: { kind: 'go', href: '/simulateur#plan-epargne' }, auto: false });
	if (i.savingsWire && i.savingsWire.amount > 0 && i.today <= i.savingsWire.to) out.push({ id: `savings-wire-${month}`, label: `Plan d’épargne : virer ${i.savingsWire.format(i.savingsWire.amount)} entre le ${Number(i.savingsWire.from.slice(8, 10))} et le ${dayName(i.savingsWire.to)}`, detail: 'ton versement volontaire, après avoir renvoyé le bulletin signé (document 42d)', action: { kind: 'go', href: '/simulateur#plan-epargne' }, auto: false });
	if (i.giftVouchers && i.today.slice(5, 7) === GIFT_VOUCHERS.month && i.today.slice(8, 10) <= GIFT_VOUCHERS.lastDay) out.push({ id: `gift-${i.today.slice(0, 4)}`, label: `Chèques cadeaux : formulaire à renvoyer avant le ${Number(GIFT_VOUCHERS.lastDay)} novembre`, detail: 'crédités sur Swile début décembre', action: { kind: 'go', href: '/avantages' }, auto: false });
	const taxLeft = i.taxDue ? i.taxDue.amount - i.taxDue.saved : 0;
	const settlement = i.taxDue && taxLeft > 0 ? monthsBeforeSettlement(i.today, i.taxDue.year) : 0;
	if (i.taxDue && settlement > 0) {
		const amount = Math.ceil(taxLeft / settlement);
		const saved = i.taxDue.saved > 0 ? `, ${i.taxDue.format(i.taxDue.saved)} déjà de côté` : '';
		out.push({ id: `tax-${month}`, label: `Mettre ${i.taxDue.format(amount)} de côté pour l’impôt`, detail: `${i.taxDue.format(i.taxDue.amount)} à payer en septembre ${i.taxDue.year + 1}${saved}, sur ${settlement} mois`, action: { kind: 'go', href: '/impot' }, auto: false, setAside: { amount, year: i.taxDue.year } });
	}
	const behind = i.cloud && i.cloud.folderAt > 0 && i.cloud.folderAt - (i.cloud.lastAt ? Date.parse(i.cloud.lastAt) : 0) > 86_400_000;
	if (i.cloud?.target && (i.cloud.error || behind)) out.push({ id: `cloud-${month}`, label: 'Copie cloud de la sauvegarde en retard', detail: i.cloud.error || 'la sauvegarde a changé depuis plus d’un jour sans partir dans le cloud', action: { kind: 'backup' }, auto: true });
	return out;
}
