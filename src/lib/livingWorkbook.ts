import { colName, excelDay, parseRef, type Cell, type CfRule, type Chart, type RichCell, type Sheet } from './xlsxWrite';

/**
 * « Classeur vivant » (#304): the rescue workbook made of formulas. Every figure of the dashboard,
 * the month table and the simulator is a SUMIFS over the « Opérations » sheet (named ranges), so a
 * month picked in the dropdown or a row typed by hand recomputes everything, without the app.
 * Each formula also carries its result computed here, so any viewer shows the right figures even
 * before recalculating. Same flows as the app: income = the income category, transfers left out,
 * every other category is spending (a refund lowers it), operations outside the budget marked « non ».
 */

export interface LivingOp {
	date: string | null;
	valueDate: string | null;
	label: string;
	amount: number;
	category: string;
	subcategory: string | null;
	account: string | null;
	source: string | null;
	note: string | null;
	checked: boolean;
	/** Counted in the budget (false = internal transfer, cash withdrawal…). */
	budget: boolean;
}

export interface LivingInput {
	now: Date;
	ops: LivingOp[];
	/** Spending categories in display order (labels). */
	expenseCategories: string[];
	/** Monthly budget per category label. */
	budgets: Record<string, number>;
	incomeLabel: string;
	transferLabel: string;
	payslips: Cell[][];
	expenses: Cell[][];
	health: Cell[][] | null;
	monthsBack?: number;
}

export interface LivingWorkbook {
	sheets: Sheet[];
	names: { name: string; ref: string }[];
}

const DASH = 'Tableau de bord';
const OPS = 'Opérations';
const EXTRA_ROWS = 5000;

const pad = (n: number) => String(n).padStart(2, '0');
const ymOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
const shiftYm = (ym: string, k: number) => {
	const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + k, 1);
	return ymOf(d);
};
const monthDay = (ym: string) => excelDay(`${ym}-01`)!;
const q = (s: string) => `"${s.replace(/"/g, '""')}"`;
const r2 = (n: number) => Math.round(n * 100) / 100;
/** EDATE of a local day: same day `k` months later, clamped to the month's end. */
export function edate(d: Date, k: number): number {
	const y = d.getFullYear();
	const m = d.getMonth() + k;
	const last = new Date(y, m + 1, 0).getDate();
	const t = new Date(y, m, Math.min(d.getDate(), last));
	return excelDay(`${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`)!;
}
const quoteSheet = (s: string) => `'${s.replace(/'/g, "''")}'`;

class Grid {
	private cells: Cell[][] = [];
	set(ref: string, c: Cell): void {
		const { col, row } = parseRef(ref);
		(this.cells[row] ??= [])[col] = c;
	}
	rows(): Cell[][] {
		return Array.from(this.cells, (r) => Array.from(r ?? []));
	}
}

const f = (formula: string, v: string | number | null, s?: RichCell['s'], array?: boolean): RichCell => ({ f: formula, v, s, array });

/** Value model of the formulas: sums over the operations counted in the budget, by Excel day. */
class Ledger {
	private days: (number | null)[];
	constructor(private ops: LivingOp[], private income: string, private transfer: string) {
		this.days = ops.map((o) => (o.date ? excelDay(o.date) : null));
	}
	sum(start: number, end: number, cat?: string): number {
		let s = 0;
		this.ops.forEach((o, i) => {
			const d = this.days[i];
			if (!o.budget || d === null || d < start || d >= end) return;
			if (cat !== undefined && o.category.toLowerCase() !== cat.toLowerCase()) return;
			s += o.amount;
		});
		return s;
	}
	revenue(start: number, end: number): number {
		return this.sum(start, end, this.income);
	}
	spending(start: number, end: number): number {
		return -(this.sum(start, end) - this.sum(start, end, this.income) - this.sum(start, end, this.transfer));
	}
	category(cat: string, start: number, end: number): number {
		return -this.sum(start, end, cat);
	}
	firstDay(): number | null {
		const ds = this.days.filter((d): d is number => d !== null);
		return ds.length ? Math.min(...ds) : null;
	}
	/** Spends of the month, biggest first, with their position in the Opérations range (MATCH result). */
	topSpends(start: number, end: number): { key: number; pos: number }[] {
		const out: { key: number; pos: number }[] = [];
		this.ops.forEach((o, i) => {
			const d = this.days[i];
			if (!o.budget || d === null || d < start || d >= end || o.amount >= 0) return;
			const c = o.category.toLowerCase();
			if (c === this.income.toLowerCase() || c === this.transfer.toLowerCase()) return;
			out.push({ key: o.amount + (i + 2) / 1e9, pos: i + 1 });
		});
		return out.sort((a, b) => a.key - b.key);
	}
}

/** The shown month (now) and the 12 months before it; the average divides by the months that have data, at most 12. */
function monthWindow(now: Date, ledger: Ledger) {
	const ym = ymOf(now);
	const first = ledger.firstDay();
	const firstDate = first === null ? null : new Date(Date.UTC(1899, 11, 30) + first * 86_400_000);
	const span = firstDate ? (now.getFullYear() - firstDate.getUTCFullYear()) * 12 + now.getMonth() - firstDate.getUTCMonth() : 12;
	return { ym, m0: monthDay(ym), m1: monthDay(shiftYm(ym, 1)), p12: monthDay(shiftYm(ym, -12)), divisor: Math.max(1, Math.min(12, span)), first };
}

const crit = (start: string, end: string) => `op_date,">="&${start},op_date,"<"&${end},op_budget,"<>non"`;

function formulas(income: string, transfer: string) {
	const rev = (s: string, e: string) => `SUMIFS(op_montant,op_cat,${q(income)},${crit(s, e)})`;
	const all = (s: string, e: string) => `SUMIFS(op_montant,${crit(s, e)})`;
	const tr = (s: string, e: string) => `SUMIFS(op_montant,op_cat,${q(transfer)},${crit(s, e)})`;
	return {
		rev,
		spend: (s: string, e: string) => `-(${all(s, e)}-${rev(s, e)}-${tr(s, e)})`,
		cat: (ref: string, s: string, e: string) => `-SUMIFS(op_montant,op_cat,${ref},${crit(s, e)})`
	};
}

function operationsSheet(ops: LivingOp[]): Sheet {
	const rows: Cell[][] = [['Date', 'Date de valeur', 'Libellé', 'Montant', 'Catégorie', 'Sous-catégorie', 'Compte', 'Source', 'Note', 'Pointée', 'Au budget']];
	for (const o of ops) rows.push([o.date ? { day: o.date } : 'en attente', o.valueDate ? { day: o.valueDate } : null, o.label, { eur: o.amount }, o.category, o.subcategory, o.account, o.source, o.note, o.checked ? 'oui' : null, o.budget ? 'oui' : 'non']);
	return { name: OPS, rows, widths: [11, 11, 60, 12, 20, 20, 16, 10, 30, 8, 9], tabColor: '5D6D7E' };
}

function dashboard(input: LivingInput, ledger: Ledger, cats: string[], months: string[]): Sheet {
	const g = new Grid();
	const F = formulas(input.incomeLabel, input.transferLabel);
	const { ym, m0, m1, p12, divisor, first } = monthWindow(input.now, ledger);
	const today = excelDay(`${input.now.getFullYear()}-${pad(input.now.getMonth() + 1)}-${pad(input.now.getDate())}`)!;
	const M = '$C$4';
	const NX = 'EDATE($C$4,1)';
	const P12 = 'EDATE($C$4,-12)';

	g.set('B1', { v: 'Budget — tableau de bord', s: 'title' });
	g.set('B2', { v: `Choisis le mois dans la case jaune C4 : tout se recalcule. Une opération ajoutée en bas de « ${OPS} » compte aussitôt. Les cases jaunes se modifient. Généré le ${input.now.toLocaleString('fr-FR')}.`, s: 'note' });
	g.set('B4', { v: 'Mois affiché', s: 'bold' });
	g.set('C4', { v: m0, s: 'inputMonth' });
	g.set('D4', { s: 'inputMonth' });
	g.set('Z3', { v: 'calculs', s: 'note' });
	g.set('Z4', f('MIN(op_date)', first ?? 0, 'day'));
	g.set('Z5', f('MAX(1,MIN(12,(YEAR($C$4)-YEAR($Z$4))*12+MONTH($C$4)-MONTH($Z$4)))', divisor));

	const catFirst = 12;
	const catLast = catFirst + cats.length - 1;
	const tot = catLast + 1;
	const range = (col: string) => `${col}${catFirst}:${col}${catLast}`;

	const rev = ledger.revenue(m0, m1);
	const spend = ledger.spending(m0, m1);
	const revAvg = ledger.revenue(p12, m0) / divisor;
	const spendAvg = ledger.spending(p12, m0) / divisor;
	const current = today >= m0 && today < m1;
	const monthLength = m1 - m0;
	const dayOfMonth = input.now.getDate();
	const budgetValues = cats.map((c) => input.budgets[c]).filter((b): b is number => b !== undefined && b > 0);
	const catSpend = cats.map((c) => ledger.category(c, m0, m1));
	const remaining = cats.reduce((a, c, i) => (input.budgets[c] > 0 ? a + input.budgets[c] - catSpend[i] : a), 0);
	const budgetTotal = budgetValues.reduce((a, b) => a + b, 0);
	const isCurrent = 'AND(TODAY()>=$C$4,TODAY()<EDATE($C$4,1))';

	const tiles: [string, string, RichCell, RichCell][] = [
		['B', 'Revenus', f(F.rev(M, NX), r2(rev), 'kpiEur'), f(`${F.rev(P12, M)}/$Z$5`, r2(revAvg), 'kpiNoteEur')],
		['C', 'Dépenses', f(F.spend(M, NX), r2(spend), 'kpiEur'), f(`${F.spend(P12, M)}/$Z$5`, r2(spendAvg), 'kpiNoteEur')],
		['D', 'Solde du mois', f('B7-C7', r2(rev - spend), 'kpiEur'), f('B8-C8', r2(revAvg - spendAvg), 'kpiNoteEur')],
		['E', 'Taux d’épargne', f('IF(B7>0,D7/B7,"")', rev > 0 ? (rev - spend) / rev : '', 'kpiPct'), f('IF(B8>0,D8/B8,"")', revAvg > 0 ? (revAvg - spendAvg) / revAvg : '', 'kpiNotePct')],
		['F', 'Reste du budget', f(`IF(COUNT(${range('F')})=0,"",G${tot})`, budgetValues.length ? r2(remaining) : '', 'kpiEur'), f(`IF(COUNT(${range('F')})=0,"pas de budget",SUM(${range('F')}))`, budgetValues.length ? budgetTotal : 'pas de budget', 'kpiNoteOf')],
		[
			'G',
			'Projection fin de mois',
			f(`IF(${isCurrent},C7/DAY(TODAY())*DAY(EDATE($C$4,1)-1),C7)`, r2(current ? (spend / dayOfMonth) * monthLength : spend), 'kpiEur'),
			f(`IF(${isCurrent},"au jour "&DAY(TODAY())&" sur "&DAY(EDATE($C$4,1)-1),"mois terminé")`, current ? `au jour ${dayOfMonth} sur ${monthLength}` : 'mois terminé', 'kpiNoteText')
		]
	];
	for (const [col, label, value, note] of tiles) {
		g.set(`${col}6`, { v: label, s: 'kpiLabel' });
		g.set(`${col}7`, value);
		g.set(`${col}8`, note);
	}

	g.set('B10', { v: 'Par catégorie (dépenses, remboursements déduits)', s: 'section' });
	['Catégorie', 'Ce mois', 'Moy. 12 mois', 'Écart', 'Budget / mois', 'Reste', '% du budget', 'Part des dépenses'].forEach((h, i) => g.set(`${String.fromCharCode(66 + i)}11`, { v: h, s: 'header' }));
	const totalSpend = catSpend.reduce((a, b) => a + b, 0);
	cats.forEach((c, i) => {
		const r = catFirst + i;
		const now = catSpend[i];
		const avg = ledger.category(c, p12, m0) / divisor;
		const b = input.budgets[c];
		g.set(`B${r}`, c);
		g.set(`C${r}`, f(F.cat(`$B${r}`, M, NX), r2(now), 'eur'));
		g.set(`D${r}`, f(`${F.cat(`$B${r}`, P12, M)}/$Z$5`, r2(avg), 'eur'));
		g.set(`E${r}`, f(`C${r}-D${r}`, r2(now - avg), 'eur'));
		g.set(`F${r}`, b > 0 ? { v: b, s: 'inputEur' } : { s: 'inputEur' });
		g.set(`G${r}`, f(`IF(F${r}="","",F${r}-C${r})`, b > 0 ? r2(b - now) : '', 'eur'));
		g.set(`H${r}`, f(`IF(N(F${r})>0,C${r}/F${r},"")`, b > 0 ? now / b : '', 'pct'));
		g.set(`I${r}`, f(`IF($C$${tot}=0,"",C${r}/$C$${tot})`, totalSpend === 0 ? '' : now / totalSpend, 'pct'));
	});
	const avgTotal = cats.reduce((a, c) => a + ledger.category(c, p12, m0) / divisor, 0);
	g.set(`B${tot}`, { v: 'Total', s: 'bold' });
	g.set(`C${tot}`, f(`SUM(${range('C')})`, r2(totalSpend), 'eurBold'));
	g.set(`D${tot}`, f(`SUM(${range('D')})`, r2(avgTotal), 'eurBold'));
	g.set(`E${tot}`, f(`SUM(${range('E')})`, r2(totalSpend - avgTotal), 'eurBold'));
	g.set(`F${tot}`, f(`IF(COUNT(${range('F')})=0,"",SUM(${range('F')}))`, budgetValues.length ? budgetTotal : '', 'eurBold'));
	g.set(`G${tot}`, f(`SUM(${range('G')})`, r2(remaining), 'eurBold'));
	g.set(`H${tot}`, f(`IF(N(F${tot})>0,(F${tot}-G${tot})/F${tot},"")`, budgetTotal > 0 ? (budgetTotal - remaining) / budgetTotal : '', 'pctBold'));
	g.set(`I${tot}`, f(`IF(C${tot}=0,"",1)`, totalSpend === 0 ? '' : 1, 'pctBold'));

	const topSec = tot + 2;
	g.set(`B${topSec}`, { v: 'Plus grosses dépenses du mois', s: 'section' });
	g.set(`B${topSec + 1}`, { v: 'Date', s: 'header' });
	g.set(`C${topSec + 1}`, { v: 'Libellé', s: 'header' });
	g.set(`G${topSec + 1}`, { v: 'Catégorie', s: 'header' });
	g.set(`I${topSec + 1}`, { v: 'Montant', s: 'header' });
	const cond = `(op_date>=$C$4)*(op_date<EDATE($C$4,1))*(op_budget<>"non")*(op_cat<>${q(input.incomeLabel)})*(op_cat<>${q(input.transferLabel)})*(op_montant<0)`;
	const key = 'op_montant+ROW(op_montant)/1000000000';
	const top = ledger.topSpends(m0, m1);
	const merges: string[] = [];
	for (let k = 0; k < 5; k++) {
		const r = topSec + 2 + k;
		const hit = top[k];
		const op = hit ? input.ops[hit.pos - 1] : undefined;
		g.set(`Z${r}`, f(`IFERROR(SMALL(IF(${cond},${key}),${k + 1}),"")`, hit ? hit.key : '', undefined, true));
		g.set(`Y${r}`, f(`IF($Z${r}="","",MATCH($Z${r},IF(${cond},${key}),0))`, hit ? hit.pos : '', undefined, true));
		g.set(`B${r}`, f(`IF($Y${r}="","",INDEX(op_date,$Y${r}))`, op?.date ? excelDay(op.date)! : '', 'day'));
		g.set(`C${r}`, f(`IF($Y${r}="","",INDEX(op_libelle,$Y${r}))`, op ? op.label : ''));
		g.set(`G${r}`, f(`IF($Y${r}="","",INDEX(op_cat,$Y${r}))`, op ? op.category : ''));
		g.set(`I${r}`, f(`IF($Z${r}="","",-ROUND($Z${r},2))`, op ? r2(-op.amount) : '', 'eur'));
		merges.push(`C${r}:F${r}`, `G${r}:H${r}`);
	}
	merges.push(`C${topSec + 1}:F${topSec + 1}`, `G${topSec + 1}:H${topSec + 1}`);

	const monSec = topSec + 8;
	g.set(`B${monSec}`, { v: '12 derniers mois (jusqu’au mois affiché)', s: 'section' });
	['Mois', 'Revenus', 'Dépenses', 'Solde', 'Taux d’épargne', 'Solde cumulé'].forEach((h, i) => g.set(`${String.fromCharCode(66 + i)}${monSec + 1}`, { v: h, s: 'header' }));
	const mFirst = monSec + 2;
	const mLast = mFirst + 11;
	const monthCache: number[] = [];
	const revCache: number[] = [];
	const spendCache: number[] = [];
	const balCache: number[] = [];
	const cumCache: number[] = [];
	let cum = 0;
	for (let k = 0; k < 12; k++) {
		const r = mFirst + k;
		const mk = shiftYm(ym, k - 11);
		const s = monthDay(mk);
		const e = monthDay(shiftYm(mk, 1));
		const rv = ledger.revenue(s, e);
		const sp = ledger.spending(s, e);
		cum += rv - sp;
		monthCache.push(s);
		revCache.push(r2(rv));
		spendCache.push(r2(sp));
		balCache.push(r2(rv - sp));
		cumCache.push(r2(cum));
		const start = `$B${r}`;
		const end = `EDATE($B${r},1)`;
		g.set(`B${r}`, f(`EDATE($C$4,${k - 11})`, s, 'month'));
		g.set(`C${r}`, f(F.rev(start, end), r2(rv), 'eur'));
		g.set(`D${r}`, f(F.spend(start, end), r2(sp), 'eur'));
		g.set(`E${r}`, f(`C${r}-D${r}`, r2(rv - sp), 'eur'));
		g.set(`F${r}`, f(`IF(C${r}>0,E${r}/C${r},"")`, rv > 0 ? (rv - sp) / rv : '', 'pct'));
		g.set(`G${r}`, f(k === 0 ? `E${r}` : `G${r - 1}+E${r}`, r2(cum), 'eur'));
	}

	const ref = (col: string) => `${quoteSheet(DASH)}!$${col}$${mFirst}:$${col}$${mLast}`;
	const categories = { ref: ref('B'), cache: monthCache, format: '[$-40C]mmm\\ yy' };
	const charts: Chart[] = [
		{
			kind: 'bar',
			title: 'Revenus et dépenses',
			from: { col: 10, row: 2 },
			to: { col: 19, row: 20 },
			categories,
			series: [
				{ name: 'Revenus', ref: ref('C'), cache: revCache, color: '27AE60' },
				{ name: 'Dépenses', ref: ref('D'), cache: spendCache, color: 'E67E22' }
			]
		},
		{
			kind: 'line',
			title: 'Solde mois par mois',
			from: { col: 10, row: 21 },
			to: { col: 19, row: 39 },
			categories,
			series: [
				{ name: 'Solde du mois', ref: ref('E'), cache: balCache, color: '5B8DEF' },
				{ name: 'Solde cumulé', ref: ref('G'), cache: cumCache, color: '1F3A5F' }
			]
		}
	];

	const conditional: { sqref: string; rules: CfRule[] }[] = [
		{ sqref: 'C7', rules: [{ type: 'expression', formula: 'AND(ISNUMBER($C$8),$C$8>0,$C$7>$C$8*1.1)', dxf: 'bad' }, { type: 'expression', formula: 'AND(ISNUMBER($C$8),$C$7<$C$8*0.9)', dxf: 'good' }] },
		{ sqref: 'D7:F7', rules: [{ type: 'expression', formula: 'AND(ISNUMBER(D7),D7<0)', dxf: 'bad' }, { type: 'expression', formula: 'AND(ISNUMBER(D7),D7>0)', dxf: 'good' }] },
		{ sqref: 'G7', rules: [{ type: 'expression', formula: 'AND(ISNUMBER($C$8),$C$8>0,$G$7>$C$8*1.1)', dxf: 'bad' }] },
		{ sqref: range('C'), rules: [{ type: 'dataBar', color: 'E59866' }] },
		{ sqref: range('E'), rules: [{ type: 'cellIs', operator: 'greaterThan', formula: '0.005', dxf: 'bad' }, { type: 'cellIs', operator: 'lessThan', formula: '-0.005', dxf: 'good' }] },
		{ sqref: range('G'), rules: [{ type: 'expression', formula: `AND(ISNUMBER(G${catFirst}),G${catFirst}<0)`, dxf: 'bad' }] },
		{ sqref: range('H'), rules: [{ type: 'expression', formula: `AND(ISNUMBER(H${catFirst}),H${catFirst}>1)`, dxf: 'badFill' }, { type: 'dataBar', color: '5B8DEF', min: 0, max: 1 }] },
		{ sqref: `E${mFirst}:E${mLast}`, rules: [{ type: 'cellIs', operator: 'lessThan', formula: '0', dxf: 'bad' }, { type: 'cellIs', operator: 'greaterThan', formula: '0', dxf: 'good' }] }
	];

	return {
		name: DASH,
		rows: g.rows(),
		header: false,
		grid: false,
		tabColor: '1F3A5F',
		widths: [2, 26, 14, 14, 14, 14, 14, 12, 14, 2, ...Array(14).fill(10), 6, 14],
		hiddenCols: [24, 25],
		heights: { 1: 30, 2: 30, 7: 26, 10: 20, [topSec]: 20, [monSec]: 20 },
		merges: ['B1:I1', 'B2:I2', 'C4:D4', 'B10:I10', `B${topSec}:I${topSec}`, `B${monSec}:I${monSec}`, ...merges],
		validations: [{ sqref: 'C4', list: `Listes!$A$2:$A$${months.length + 1}` }],
		conditional,
		charts
	};
}

function monthsSheet(input: LivingInput, ledger: Ledger, cats: string[], months: string[]): Sheet {
	const F = formulas(input.incomeLabel, input.transferLabel);
	const cols = months.length;
	const col = colName;
	const totalCol = col(cols + 1);
	const avgCol = col(cols + 2);
	const lastMonth = col(cols);
	const header: Cell[] = [{ v: 'Mois', s: 'header' }, ...months.map((m) => ({ v: monthDay(m), s: 'monthHeader' as const })), { v: 'Total', s: 'header' }, { v: 'Moyenne', s: 'header' }];
	const rows: Cell[][] = [header];
	const line = (label: string, cell: (c: string, s: number, e: number) => RichCell, values: number[]) => {
		const r = rows.length + 1;
		const total = values.reduce((a, b) => a + b, 0);
		rows.push([
			{ v: label, s: 'bold' },
			...months.map((m, i) => cell(col(i + 1), monthDay(m), monthDay(shiftYm(m, 1)))),
			f(`SUM(B${r}:${lastMonth}${r})`, r2(total), 'eurBold'),
			f(`AVERAGE(B${r}:${lastMonth}${r})`, r2(values.length ? total / values.length : 0), 'eurBold')
		]);
	};
	const range = (m: string) => [monthDay(m), monthDay(shiftYm(m, 1))] as const;
	const revs = months.map((m) => ledger.revenue(...range(m)));
	const spends = months.map((m) => ledger.spending(...range(m)));
	line('Revenus', (c, s, e) => f(F.rev(`${c}$1`, `EDATE(${c}$1,1)`), r2(ledger.revenue(s, e)), 'eur'), revs);
	line('Dépenses', (c, s, e) => f(F.spend(`${c}$1`, `EDATE(${c}$1,1)`), r2(ledger.spending(s, e)), 'eur'), spends);
	line('Solde', (c, s, e) => f(`${c}2-${c}3`, r2(ledger.revenue(s, e) - ledger.spending(s, e)), 'eur'), revs.map((v, i) => v - spends[i]));
	const sumRev = revs.reduce((a, b) => a + b, 0);
	const sumBal = sumRev - spends.reduce((a, b) => a + b, 0);
	rows.push([
		{ v: 'Taux d’épargne', s: 'bold' },
		...months.map((m, i) => {
			const c = col(i + 1);
			return f(`IF(${c}2>0,${c}4/${c}2,"")`, revs[i] > 0 ? (revs[i] - spends[i]) / revs[i] : '', 'pct');
		}),
		f(`IF(${totalCol}2>0,${totalCol}4/${totalCol}2,"")`, sumRev > 0 ? sumBal / sumRev : '', 'pctBold'),
		f(`IF(${totalCol}2>0,${totalCol}4/${totalCol}2,"")`, sumRev > 0 ? sumBal / sumRev : '', 'pctBold')
	]);
	rows.push([]);
	rows.push([{ v: 'Dépenses par catégorie', s: 'section' }]);
	const catFirst = rows.length + 1;
	for (const c of cats) {
		const r = rows.length + 1;
		const values = months.map((m) => ledger.category(c, ...range(m)));
		const total = values.reduce((a, b) => a + b, 0);
		rows.push([
			c,
			...months.map((m, i) => f(F.cat(`$A${r}`, `${col(i + 1)}$1`, `EDATE(${col(i + 1)}$1,1)`), r2(values[i]), 'eur')),
			f(`SUM(B${r}:${lastMonth}${r})`, r2(total), 'eurBold'),
			f(`AVERAGE(B${r}:${lastMonth}${r})`, r2(values.length ? total / values.length : 0), 'eurBold')
		]);
	}
	const catLast = rows.length;
	return {
		name: 'Par mois',
		rows,
		header: false,
		freeze: { rows: 1, cols: 1 },
		widths: [22, ...Array(cols).fill(11), 13, 13],
		tabColor: '27AE60',
		conditional: [
			{ sqref: `B4:${avgCol}4`, rules: [{ type: 'cellIs', operator: 'lessThan', formula: '0', dxf: 'bad' }, { type: 'cellIs', operator: 'greaterThan', formula: '0', dxf: 'good' }] },
			...(cats.length ? [{ sqref: `B${catFirst}:${lastMonth}${catLast}`, rules: [{ type: 'colorScale', colors: ['FFFFFF', 'F1948A'] }] as CfRule[] }] : [])
		]
	};
}

function simulator(cats: string[], avgs: number[], avgBalance: number, now: Date): Sheet {
	const g = new Grid();
	const dash = quoteSheet(DASH);
	g.set('B1', { v: 'Simulateur', s: 'title' });
	g.set('B2', { v: 'Les cases jaunes se modifient. Les moyennes viennent du tableau de bord (12 mois avant le mois affiché). Des simulations, pas un conseil.', s: 'note' });
	g.set('B4', { v: 'Et si je réduisais…', s: 'section' });
	['Catégorie', 'Moyenne / mois', 'Réduction', 'Économie / mois', 'Économie / an'].forEach((h, i) => g.set(`${String.fromCharCode(66 + i)}5`, { v: h, s: 'header' }));
	const first = 6;
	cats.forEach((c, i) => {
		const r = first + i;
		const dr = 12 + i;
		g.set(`B${r}`, f(`${dash}!$B$${dr}`, c));
		g.set(`C${r}`, f(`${dash}!$D$${dr}`, r2(avgs[i]), 'eur'));
		g.set(`D${r}`, { v: 0, s: 'inputPct' });
		g.set(`E${r}`, f(`C${r}*D${r}`, 0, 'eur'));
		g.set(`F${r}`, f(`E${r}*12`, 0, 'eur'));
	});
	const last = first + cats.length - 1;
	const tot = last + 1;
	g.set(`B${tot}`, { v: 'Total', s: 'bold' });
	g.set(`E${tot}`, f(`SUM(E${first}:E${last})`, 0, 'eurBold'));
	g.set(`F${tot}`, f(`SUM(F${first}:F${last})`, 0, 'eurBold'));

	const goal = tot + 2;
	g.set(`B${goal}`, { v: 'Objectif d’épargne', s: 'section' });
	g.set(`B${goal + 1}`, 'Objectif');
	g.set(`C${goal + 1}`, { v: 10000, s: 'inputEur' });
	g.set(`B${goal + 2}`, 'Déjà de côté');
	g.set(`C${goal + 2}`, { v: 0, s: 'inputEur' });
	g.set(`B${goal + 3}`, 'Épargne par mois (moyenne + économies ci-dessus)');
	g.set(`C${goal + 3}`, f(`${dash}!$D$8+$E$${tot}`, r2(avgBalance), 'eur'));
	const need = avgBalance > 0 ? Math.ceil(10000 / r2(avgBalance)) : null;
	g.set(`B${goal + 4}`, 'Mois nécessaires');
	g.set(`C${goal + 4}`, f(`IF(C${goal + 1}-C${goal + 2}<=0,0,IF(C${goal + 3}<=0,"pas atteignable à ce rythme",ROUNDUP((C${goal + 1}-C${goal + 2})/C${goal + 3},0)))`, need ?? 'pas atteignable à ce rythme'));
	g.set(`B${goal + 5}`, 'Atteint vers');
	g.set(`C${goal + 5}`, f(`IF(ISNUMBER(C${goal + 4}),EDATE(TODAY(),C${goal + 4}),"")`, need === null ? '' : edate(now, need), 'month'));

	const fv = goal + 7;
	g.set(`B${fv}`, { v: 'Intérêts composés', s: 'section' });
	const inputs: [string, RichCell][] = [
		['Capital de départ', { v: 1000, s: 'inputEur' }],
		['Versement mensuel', { v: 100, s: 'inputEur' }],
		['Taux annuel', { v: 0.03, s: 'inputPct' }],
		['Durée (années)', { v: 10, s: 'inputNum' }]
	];
	inputs.forEach(([label, cell], i) => {
		g.set(`B${fv + 1 + i}`, label);
		g.set(`C${fv + 1 + i}`, cell);
	});
	const [cap, pay, rate, years] = [fv + 1, fv + 2, fv + 3, fv + 4].map((r) => `C${r}`);
	const n = 120;
	const rm = 0.03 / 12;
	const final = 1000 * (1 + rm) ** n + (100 * ((1 + rm) ** n - 1)) / rm;
	g.set(`B${fv + 5}`, { v: 'Valeur finale', s: 'bold' });
	g.set(`C${fv + 5}`, f(`FV(${rate}/12,${years}*12,-${pay},-${cap})`, r2(final), 'eurBold'));
	g.set(`B${fv + 6}`, 'Total versé');
	g.set(`C${fv + 6}`, f(`${cap}+${pay}*12*${years}`, 1000 + 100 * n, 'eur'));
	g.set(`B${fv + 7}`, 'Intérêts gagnés');
	g.set(`C${fv + 7}`, f(`C${fv + 5}-C${fv + 6}`, r2(final - 1000 - 100 * n), 'eur'));
	g.set(`B${fv + 8}`, { v: 'Taux constant, hors impôts et frais.', s: 'note' });

	return {
		name: 'Simulateur',
		rows: g.rows(),
		header: false,
		grid: false,
		tabColor: 'E0B84C',
		widths: [2, 46, 16, 12, 16, 16],
		heights: { 1: 30, 2: 30 },
		merges: ['B2:F2', 'B4:F4', `B${goal}:F${goal}`, `B${fv}:F${fv}`],
		conditional: cats.length ? [{ sqref: `F${first}:F${last}`, rules: [{ type: 'dataBar', color: '27AE60', min: 0 }] }] : []
	};
}

/** Adds a « Total » row of SUBTOTAL(109) under the given columns: it follows the autofilter. */
export function withTotals(name: string, rows: Cell[][], cols: number[], widths: number[]): Sheet {
	if (rows.length < 2) return { name, rows, widths };
	const n = rows.length;
	const width = Math.max(...rows.map((r) => r.length));
	const letter = colName;
	const total: Cell[] = [{ v: 'Total (lignes filtrées)', s: 'bold' }];
	for (const c of cols) {
		const sum = rows.slice(1).reduce((a, r) => {
			const cell = r[c];
			return a + (typeof cell === 'object' && cell && typeof cell.eur === 'number' ? cell.eur : 0);
		}, 0);
		total[c] = f(`SUBTOTAL(109,${letter(c)}2:${letter(c)}${n})`, r2(sum), 'eurBold');
	}
	return { name, rows: [...rows, Array.from(total)], widths, filterRef: `A1:${letter(width - 1)}${n}` };
}

export function livingWorkbook(input: LivingInput): LivingWorkbook {
	const ops = [...input.ops].sort((a, b) => (b.date || '9999').localeCompare(a.date || '9999'));
	const data = { ...input, ops };
	const ledger = new Ledger(ops, input.incomeLabel, input.transferLabel);
	const lower = (s: string) => s.toLowerCase();
	const outside = new Set([lower(input.incomeLabel), lower(input.transferLabel)]);
	const seen = new Set(ops.filter((o) => o.budget).map((o) => o.category));
	const cats = [...input.expenseCategories.filter((c) => seen.has(c) || input.budgets[c] > 0), ...[...seen].filter((c) => !outside.has(lower(c)) && !input.expenseCategories.includes(c)).sort((a, b) => a.localeCompare(b, 'fr'))];

	const nowYm = ymOf(input.now);
	const first = ops.reduce<string | null>((m, o) => (o.date && (!m || o.date < m) ? o.date : m), null);
	const back = input.monthsBack ?? 36;
	let start = shiftYm(nowYm, -(back - 1));
	if (first && first.slice(0, 7) > start) start = first.slice(0, 7);
	const months: string[] = [];
	for (let m = start; m <= nowYm; m = shiftYm(m, 1)) months.push(m);

	const win = monthWindow(input.now, ledger);
	const avgOf = (c: string) => ledger.category(c, win.p12, win.m0) / win.divisor;
	const avgBalance = (ledger.revenue(win.p12, win.m0) - ledger.spending(win.p12, win.m0)) / win.divisor;
	const n = ops.length + 1 + EXTRA_ROWS;
	const opsRef = (c: string) => `${quoteSheet(OPS)}!$${c}$2:$${c}$${n}`;
	const names = [
		{ name: 'op_date', ref: opsRef('A') },
		{ name: 'op_libelle', ref: opsRef('C') },
		{ name: 'op_montant', ref: opsRef('D') },
		{ name: 'op_cat', ref: opsRef('E') },
		{ name: 'op_budget', ref: opsRef('K') }
	];

	const readme: Cell[][] = [
		[{ v: 'Classeur vivant de l’app Budget', s: 'title' }],
		[`Généré le ${input.now.toLocaleString('fr-FR')}. Il se recalcule tout seul, même sans l’app.`],
		[],
		[{ v: 'Les onglets', s: 'bold' }],
		[`${DASH} : choisis un mois (case jaune C4) → revenus, dépenses, taux d’épargne, budget restant, projection, grosses dépenses, 12 mois et graphiques.`],
		['Par mois : chaque catégorie sur 36 mois, en carte de chaleur, avec total et moyenne.'],
		['Simulateur : « et si je réduisais… », date d’un objectif d’épargne, intérêts composés.'],
		[`${OPS} : toutes les opérations. Ajoute une ligne en bas (date, libellé, montant, catégorie) : tout la prend en compte.`],
		['Paies, Notes de frais, Santé : ce que l’app a lu de tes documents, avec un total qui suit le filtre.'],
		[],
		[{ v: 'Les règles', s: 'bold' }],
		[`Revenus = catégorie « ${input.incomeLabel} ». « ${input.transferLabel} » n’est ni une dépense ni un revenu. Tout le reste est une dépense (un remboursement la réduit).`],
		['Colonne « Au budget » = non : virement interne ou retrait mis en espèces, hors calculs (comme dans l’app).'],
		['Les cases jaunes se modifient ; le reste est calculé.'],
		[],
		[{ v: 'Ce fichier n’est PAS chiffré : range-le dans un endroit sûr.', s: 'bold' }]
	];

	const sheets: Sheet[] = [
		dashboard(data, ledger, cats, [...months].reverse()),
		monthsSheet(data, ledger, cats, months),
		simulator(cats, cats.map((c) => avgOf(c)), avgBalance, input.now),
		operationsSheet(ops),
		withTotals('Paies', input.payslips, [1, 2, 3, 5, 6], [9, 12, 14, 12, 10, 14, 12, 11]),
		withTotals('Notes de frais', input.expenses, [4], [16, 10, 11, 30, 12, 12, 40])
	];
	if (input.health) sheets.push(withTotals('Santé', input.health, [4], [11, 11, 24, 30, 12, 10, 70]));
	sheets.push({ name: 'Lisez-moi', rows: readme, header: false, widths: [120], tabColor: 'AAB7B8' });
	sheets.push({ name: 'Listes', rows: [['Mois'], ...[...months].reverse().map((m) => [{ v: monthDay(m), s: 'month' as const }])], hidden: true });
	return { sheets, names };
}
