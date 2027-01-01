import { krakResult, type KrakActivity, type KrakStatementResult } from './pdfKrak';
import { detectDelimiter, tokenize } from './csvCore';

/**
 * Krak « activities » CSV export (#380): the same operations as the monthly PDF statement, so it
 * gives the same card payments and refunds, which the duplicate guard recognises between the two.
 */

const COLUMNS = ['date (utc)', 'type', 'subtype', 'asset', 'value (eur)', 'counter party', 'reference'];
const norm = (s: string) => s.trim().toLowerCase();

export function matchesKrakActivitiesHeader(fields: readonly string[]): boolean {
	const have = new Set(fields.map(norm));
	return COLUMNS.every((c) => have.has(c));
}

const num = (s: string): number => (s.trim() === '' ? NaN : Number(s.replace(/,/g, '')));

/** The month the card operations belong to; '' when they spread over several (no single month to summarize). */
function cardMonth(activities: readonly KrakActivity[]): string {
	const months = new Set(activities.filter((a) => /Card/i.test(a.type) && a.asset === 'EUR').map((a) => a.date.slice(0, 7)));
	return months.size === 1 ? [...months][0]! : '';
}

export function parseKrakActivitiesCsv(text: string): KrakStatementResult {
	const firstLine = text.split(/\r?\n/, 1)[0] ?? '';
	const rows = tokenize(text, detectDelimiter(firstLine));
	const index = new Map((rows[0] ?? []).map((h, i) => [norm(h), i]));
	const cell = (row: readonly string[], name: string) => (row[index.get(name) ?? -1] ?? '').trim();
	const activities: KrakActivity[] = [];
	const errors: string[] = [];
	rows.slice(1).forEach((row, i) => {
		if (row.every((f) => f.trim() === '')) return;
		const stamp = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(cell(row, 'date (utc)'));
		const valueEur = num(cell(row, 'value (eur)'));
		if (!stamp || !Number.isFinite(valueEur)) {
			errors.push(`Ligne ${i + 2} : date ou valeur illisible`);
			return;
		}
		activities.push({ date: stamp[1]!, time: stamp[2]!, type: cell(row, 'type'), subtype: cell(row, 'subtype'), asset: cell(row, 'asset'), amount: num(cell(row, 'amount')), valueEur, counterparty: cell(row, 'counter party'), reference: cell(row, 'reference') });
	});
	return krakResult(cardMonth(activities), activities, errors);
}

/** Why the other lines are left out, for the import review. */
export function krakLeftOut(activities: readonly KrakActivity[]): string {
	const n = { cashback: 0, trade: 0, earn: 0, transfer: 0, other: 0 };
	for (const a of activities) {
		if (/Card/i.test(a.type) && a.asset === 'EUR' && /card payment|refund/i.test(a.subtype)) continue;
		if (/cashback/i.test(a.subtype)) n.cashback++;
		else if (/trade/i.test(a.type)) n.trade++;
		else if (/earn/i.test(a.type)) n.earn++;
		else if (/transfer/i.test(a.type)) n.transfer++;
		else n.other++;
	}
	const parts = [n.cashback ? `${n.cashback} cashback` : '', n.trade ? `${n.trade} conversions crypto` : '', n.earn ? `${n.earn} gains Earn` : '', n.transfer ? `${n.transfer} transferts` : '', n.other ? `${n.other} autres` : ''].filter(Boolean);
	const total = n.cashback + n.trade + n.earn + n.transfer + n.other;
	return total ? `${total} ligne${total > 1 ? 's' : ''} sans effet sur le budget, laissée${total > 1 ? 's' : ''} de côté : ${parts.join(', ')}. La page Crypto les suit avec le ledger Kraken.` : '';
}
