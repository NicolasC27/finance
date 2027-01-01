import type { BilledMonth, ScheduledPayment } from './linky';
import type { PdfLine } from './pdfNatixis';

/**
 * Electricity or gas invoice (PDF text lines) → the contract and the bill (pure module, testable with tsx).
 * Read by labels common to French supplier invoices: « Facture … du », « Consommation <option> du …
 * au … <kWh> <€/kWh> », « Abonnement … <€/année> », « Accise » (formerly CSPE / TICFE), « Contribution
 * Tarifaire d'Acheminement », « TVA à taux normal / réduit », « Total facture TTC », the debit date
 * and the next invoice date, plus the « Vos consommations » table (billed kWh per period). The
 * taxed price of a kWh and the monthly subscription come out of these lines; when a price changes
 * inside the period (two Abonnement or Accise lines), the latest one is the tariff. Billed periods
 * are inclusive (« du 12/02 au 11/03 » = 28 days). A gas invoice (« Facture de gaz », PCE, gas excise)
 * usually covers a year of price changes: its kWh price is the latest line, and it adds the meter
 * index rows (kWh per reading period) and the instalment plan up to the next one.
 */

export interface InvoicePeriod {
	from: string;
	to: string;
	kwh: number;
}


export interface EnergyInvoice {
	/** Set on a gas invoice; electricity otherwise. */
	energy?: 'gas';
	supplier: string;
	number: string;
	/** Invoice date. */
	date: string;
	/** Day the amount is debited, when printed. */
	debitDate?: string;
	total: number;
	/** Billed period and kWh (all consumption lines). */
	from: string;
	to: string;
	kwh: number;
	/** Price of a kWh with excise and VAT. */
	kwhPrice: number;
	/** Subscription per month with CTA and VAT. */
	monthly: number;
	option?: string;
	power?: number;
	nextInvoice?: string;
	/** Supply price of a kWh excl. taxes per tariff option (latest line), to compare with the contract. */
	supplyHT: Record<string, number>;
	/** Subscription per year excl. taxes (latest line). */
	subscriptionYearHT?: number;
	/** Billed kWh per period printed on the invoice (last twelve months). */
	history: InvoicePeriod[];
	/** Gas: kWh per calendar month from the meter index rows. */
	months?: BilledMonth[];
	/** Instalments planned until the next invoice. */
	schedule?: ScheduledPayment[];
}

/** Contract or renewal annex: the agreed prices from a date. */
export interface EnergyContract {
	supplier: string;
	number: string;
	offer?: string;
	/** Day the prices below apply from. */
	since: string;
	option?: string;
	monthlyHT: number;
	monthlyTTC: number;
	/** kWh price per tariff option, excl. and incl. taxes. */
	kwh: Record<string, { ht: number; ttc: number }>;
	/** Yearly kWh and bill the supplier based its estimate on. */
	referenceKwh?: number;
	yearBudget?: number;
}

/** Tariff option key shared by invoices and contracts: base, hp, hc, Tempo colour (bleu-hp…), or the words lower-cased. */
export function optionKey(label: string): string {
	const l = label
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.toLowerCase()
		.trim();
	const colour = /\b(bleu|blanc|rouge)\b/.exec(l)?.[1];
	const period = /heures? pleines|\bhp\b/.test(l) ? 'hp' : /heures? creuses|\bhc\b/.test(l) ? 'hc' : '';
	if (colour) return period ? `${colour}-${period}` : colour;
	if (period) return period;
	if (/\bbase\b/.test(l)) return 'base';
	return l.replace(/\s+/g, ' ');
}

const SUPPLIERS: [RegExp, string][] = [
	[/alterna/i, 'Alterna énergie'],
	[/\bedf\b|edf\.fr/i, 'EDF'],
	[/engie/i, 'Engie'],
	[/totalenergies|total direct energie/i, 'TotalEnergies'],
	[/ekwateur/i, 'ekWateur'],
	[/octopus/i, 'Octopus Energy'],
	[/mint[- ]?[eé]nergie/i, 'Mint Énergie'],
	[/vattenfall/i, 'Vattenfall'],
	[/ilek/i, 'ilek'],
	[/plan[eè]te oui/i, 'Planète OUI'],
	[/enercoop/i, 'Enercoop'],
	[/ohm [eé]nergie/i, 'OHM Énergie']
];

const DATE = String.raw`(\d{2}\/\d{2}\/\d{4})`;
const SPACE = '[ \u00a0\u202f]';
const NUM = String.raw`(\d{1,3}(?:${SPACE}\d{3})*(?:,\d+)?)`;
const SIGNED = String.raw`([-−]?\d{1,3}(?:${SPACE}\d{3})*(?:,\d+)?)`;
/** A quantity, with or without thousands spaces (« 2 345 », « 9876 »). */
const QTY = String.raw`((?:\d{1,3}(?:${SPACE}\d{3})+|\d+)(?:,\d+)?)`;
const APOS = "['’]";

const iso = (d: string) => `${d.slice(6, 10)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;
const isoShort = (d: string) => `20${d.slice(6, 8)}-${d.slice(3, 5)}-${d.slice(0, 2)}`;
const num = (s: string) => Number(s.replace(/[\s\u00a0\u202f]/g, '').replace('−', '-').replace(',', '.'));
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;
const DAY_MS = 86_400_000;
const dayIndex = (isoDay: string) => Date.UTC(Number(isoDay.slice(0, 4)), Number(isoDay.slice(5, 7)) - 1, Number(isoDay.slice(8, 10))) / DAY_MS;
const dayOf = (index: number) => new Date(index * DAY_MS).toISOString().slice(0, 10);
/** Reduced VAT on subscriptions ended on this day (loi de finances 2025). */
const REDUCED_VAT_END = '2025-08-01';

/** Billed kWh per period from the « Vos consommations » table: a row of start days, a row of end days, a row of kWh. */
function readHistory(lines: PdfLine[]): InvoicePeriod[] {
	const isDates = (l: PdfLine) => l.items.length >= 2 && l.items.every((i) => /^\d{2}\/\d{2}\/\d{2}$/.test(i.str.trim()));
	for (let i = 0; i + 2 < lines.length; i++) {
		const [a, b, c] = [lines[i]!, lines[i + 1]!, lines[i + 2]!];
		if (!isDates(a) || !isDates(b) || a.items.length !== b.items.length) continue;
		const values = c.items.map((it) => it.str.trim());
		if (values.length !== a.items.length || !values.every((v) => /^\d[\d\s\u00a0\u202f]*$/.test(v))) continue;
		return a.items.map((it, k) => ({ from: isoShort(it.str.trim()), to: isoShort(b.items[k]!.str.trim()), kwh: num(values[k]!) }));
	}
	return [];
}

/**
 * Gas meter index rows (« Réel du <date> <index> Réel du <date> <index> <m3> <coefficient> <kWh> »)
 * summed per calendar month, each period spread evenly over its days (both ends included).
 */
function readIndexMonths(lines: PdfLine[]): BilledMonth[] {
	const row = new RegExp(String.raw`^[\p{L}-]+ du ${DATE} ${NUM} [\p{L}-]+ du ${DATE} ${NUM} (\d+) (\d+,\d+) ${QTY}$`, 'u');
	const by = new Map<string, BilledMonth>();
	for (const l of lines) {
		const m = row.exec(l.text.trim());
		if (!m) continue;
		const [a, b] = [dayIndex(iso(m[1]!)), dayIndex(iso(m[3]!))];
		if (b < a) continue;
		const perDay = num(m[7]!) / (b - a + 1);
		for (let d = a; d <= b; d++) {
			const month = dayOf(d).slice(0, 7);
			const e = by.get(month) ?? { month, kwh: 0, days: 0 };
			e.kwh += perDay;
			e.days++;
			by.set(month, e);
		}
	}
	return [...by.values()].sort((x, y) => x.month.localeCompare(y.month)).map((e) => ({ ...e, kwh: round(e.kwh, 1) }));
}

/** Instalment plan (« Votre nouvel échéancier » then rows « MM/AAAA <amount> € »). */
function readSchedule(flat: string): ScheduledPayment[] {
	const at = flat.search(/nouvel [ée]ch[ée]ancier|[ée]ch[ée]ancier de paiement|vos (?:prochaines )?mensualit[ée]s/i);
	if (at < 0) return [];
	const rows = [...flat.slice(at).matchAll(new RegExp(String.raw`(?<![\d/])(\d{2})\/(20\d{2}) ${NUM} ?€`, 'g'))];
	const out = rows.map((m) => ({ month: `${m[2]}-${m[1]}`, amount: num(m[3]!) })).filter((p) => p.amount > 0 && Number(p.month.slice(5)) <= 12);
	return out.length >= 2 ? out : [];
}

/** Reads an electricity or gas invoice; an error message when the lines are not one. */
export function readEnergyInvoice(pages: PdfLine[][]): EnergyInvoice | { error: string } {
	const lines = pages.flat();
	const text = lines.map((l) => l.text).join('\n');
	const flat = text.replace(/\s+/g, ' ');
	const gas = /Facture de gaz|\(PCE\)|Accise sur les gaz naturels|\bTICGN\b/i.test(flat);
	const date = new RegExp(String.raw`Facture(?: d${APOS}[ée]lectricit[ée]| de gaz)? du ${DATE}`, 'i').exec(flat)?.[1];
	const total = new RegExp(String.raw`Total facture TTC ${SIGNED} ?€`, 'i').exec(flat)?.[1];
	const consumption = [...text.matchAll(new RegExp(String.raw`^Consommation ([^\n]*?) ?du ${DATE} au ${DATE} ${QTY} kWh ${NUM} €\/kWh`, 'gim'))];
	if (!date || !total || !consumption.length) return { error: 'pas une facture d’électricité ou de gaz lisible (date, total ou ligne de consommation introuvable)' };

	const kwh = consumption.reduce((s, m) => s + num(m[4]!), 0);
	const byStart = [...consumption].sort((a, b) => iso(a[2]!).localeCompare(iso(b[2]!)));
	const supply = gas ? num(byStart.at(-1)![5]!) : consumption.reduce((s, m) => s + num(m[4]!) * num(m[5]!), 0) / (kwh || 1);
	const excises = [...text.matchAll(new RegExp(String.raw`^(?:Accise|CSPE|TICFE|TICGN|Contribution au service public)[^\n]*? ${QTY} kWh ${NUM} €\/kWh`, 'gim'))];
	const subscriptions = [...text.matchAll(new RegExp(String.raw`^Abonnement[^\n]*? (\d+) jour\(s\) ${NUM} €\/(ann[ée]e|an|mois)`, 'gim'))];
	const excise = excises.at(-1);
	const subscription = subscriptions.at(-1);
	const ctaTotal = [...text.matchAll(new RegExp(String.raw`^Contribution Tarifaire d${APOS}Acheminement[^\n]*? (\d+,\d{2})$`, 'gim'))].reduce((s, m) => s + num(m[1]!), 0);
	const normalVat = new RegExp(String.raw`TVA à taux normal ${NUM} ?€ ${NUM} ?%`, 'i').exec(flat);
	const reducedVat = new RegExp(String.raw`TVA à taux réduit ${NUM} ?€ ${NUM} ?%`, 'i').exec(flat);
	const vat = normalVat ? num(normalVat[2]!) / 100 : 0.2;
	const subscriptionFrom = subscription ? new RegExp(String.raw`du ${DATE}`).exec(subscription[0])?.[1] : undefined;
	const subVat = reducedVat && !(subscriptionFrom && iso(subscriptionFrom) >= REDUCED_VAT_END) ? num(reducedVat[2]!) / 100 : vat;
	const days = subscriptions.reduce((s, m) => s + Number(m[1]), 0);
	const perYear = subscription ? (/mois/i.test(subscription[3]!) ? num(subscription[2]!) * 12 : num(subscription[2]!)) : 0;
	const supplyHT: Record<string, number> = {};
	for (const m of byStart) supplyHT[optionKey(m[1] || 'base')] = num(m[5]!);
	const ctaPerMonth = ctaTotal && days ? (ctaTotal / days) * (365 / 12) : 0;

	const starts = consumption.map((m) => iso(m[2]!)).sort();
	const ends = consumption.map((m) => iso(m[3]!)).sort();
	const debit = new RegExp(String.raw`prélevé[^0-9]{0,80}${DATE}`, 'i').exec(flat)?.[1];
	const next = new RegExp(String.raw`prochaine facture[^0-9]{0,30}${DATE}`, 'i').exec(flat)?.[1];
	const number =
		/\b([A-Z]{2,5}\d{6,14})\b\s*-?\s*\(d[ée]tail/.exec(flat)?.[1] ?? /N°\s*(?:de )?facture\s*:?\s*([A-Z0-9-]{6,})/i.exec(flat)?.[1] ?? iso(date);
	const option = /Tarif\s*:\s*(Base|Heures? creuses|HP\s*\/\s*HC|Tempo|EJP)/i.exec(flat)?.[1];
	const power = /Puissance souscrite\s*:\s*(\d{1,2})\s*kVA/i.exec(flat)?.[1];

	const months = gas ? readIndexMonths(lines) : [];
	const schedule = readSchedule(flat);

	return {
		...(gas ? { energy: 'gas' as const } : {}),
		supplier: SUPPLIERS.find(([re]) => re.test(text))?.[1] ?? 'Fournisseur',
		number,
		date: iso(date),
		...(debit ? { debitDate: iso(debit) } : {}),
		total: num(total),
		from: starts[0]!,
		to: ends.at(-1)!,
		kwh,
		kwhPrice: round((supply + (excise ? num(excise[2]!) : 0)) * (1 + vat), 4),
		monthly: round((perYear / 12 + ctaPerMonth) * (1 + subVat), 2),
		...(option ? { option } : {}),
		...(power ? { power: Number(power) } : {}),
		...(next ? { nextInvoice: iso(next) } : {}),
		supplyHT,
		...(subscription ? { subscriptionYearHT: perYear } : {}),
		history: readHistory(lines),
		...(months.length ? { months } : {}),
		...(schedule.length ? { schedule } : {})
	};
}

/**
 * Contract or renewal annex (« Mes tarifs » grid): « Abonnement mensuel » and « kWh <option> » rows
 * with either two prices (excl. / incl. taxes) or four (before / after the change date, the later
 * pair kept), the date the prices apply from, the offer and the reference yearly consumption.
 */
export function readEnergyContract(pages: PdfLine[][]): EnergyContract | { error: string } {
	const lines = pages.flat();
	const text = lines.map((l) => l.text).join('\n');
	const flat = text.replace(/\s+/g, ' ');
	const PRICE = String.raw`(\d+,\d+) ?€`;
	const prices = (m: RegExpExecArray) => m.slice(2).filter(Boolean).map(num);
	const pair = (list: number[]) => (list.length >= 4 ? { ht: list[2]!, ttc: list[3]! } : { ht: list[0]!, ttc: list[1]! });
	const sub = new RegExp(String.raw`^Abonnement mensuel()(?: ${PRICE})(?: ${PRICE})(?: ${PRICE})?(?: ${PRICE})?`, 'im').exec(text);
	const kwhRows = [...text.matchAll(new RegExp(String.raw`^kWh ([^\d\n]+?) ${PRICE} ${PRICE}(?: ${PRICE} ${PRICE})?`, 'gim'))];
	const number = /Contrat n°\s*([A-Z0-9-]{5,})/i.exec(flat)?.[1];
	const since =
		new RegExp(String.raw`(?:renouvellement au|[AÀaà] partir du|[àa] compter du|Date d${APOS}effet\s*:?)\s*${DATE}`, 'i').exec(flat)?.[1] ??
		new RegExp(String.raw`Date de (?:début|souscription)\s*:?\s*${DATE}`, 'i').exec(flat)?.[1];
	if (!sub || !kwhRows.length || !since) return { error: 'pas un contrat d’électricité lisible (grille de prix ou date introuvable)' };
	const s = pair(prices(sub));
	const kwh: Record<string, { ht: number; ttc: number }> = {};
	for (const m of kwhRows) kwh[optionKey(m[1]!)] = pair(m.slice(2).filter(Boolean).map(num));
	const offer = /Votre contrat\s+([A-Z0-9][A-Z0-9-]{5,})/.exec(flat)?.[1];
	const option = /Option tarifaire\s*:\s*(Base|Heures? creuses|HP\s*\/\s*HC|Tempo|EJP)/i.exec(flat)?.[1];
	const reference = new RegExp(String.raw`Consommation annuelle de r[ée]f[ée]rence[^:]*:\s*${NUM} kWh`, 'i').exec(flat)?.[1];
	const budget = new RegExp(String.raw`Facture annuelle apr[èe]s [ée]volution\s*:\s*${NUM} ?€`, 'i').exec(flat)?.[1] ?? new RegExp(String.raw`Budget annuel[^:]*:\s*${NUM} ?€`, 'i').exec(flat)?.[1];
	return {
		supplier: SUPPLIERS.find(([re]) => re.test(text))?.[1] ?? 'Fournisseur',
		number: number ?? iso(since),
		...(offer ? { offer } : {}),
		since: iso(since),
		...(option ? { option } : {}),
		monthlyHT: s.ht,
		monthlyTTC: s.ttc,
		kwh,
		...(reference ? { referenceKwh: num(reference) } : {}),
		...(budget ? { yearBudget: num(budget) } : {})
	};
}
