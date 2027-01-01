/**
 * Marks of the date rail of Transactions (#330), pure: where each month starts in the list sorted by
 * date (the year written at January) and the big spends (100 € and up, or the top 5 % when higher).
 */

export interface RailMonth {
	index: number;
	label: string;
	year: boolean;
}

const MONTHS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

export function railMarks(points: readonly { date: string; amount: number }[]): { months: RailMonth[]; big: { index: number }[] } {
	const months: RailMonth[] = [];
	let prev = '';
	points.forEach((p, index) => {
		const m = p.date.slice(0, 7);
		if (!m || m === prev) return;
		prev = m;
		const month = Number(m.slice(5, 7));
		months.push({ index, label: month === 1 ? m.slice(0, 4) : MONTHS[month - 1]!, year: month === 1 });
	});
	const spends = points.map((p) => -p.amount).filter((a) => a > 0).sort((a, b) => a - b);
	const p95 = spends.length ? spends[Math.floor(spends.length * 0.95)]! : Infinity;
	const floor = Math.max(100, p95);
	const big = points.flatMap((p, index) => (-p.amount >= floor ? [{ index }] : []));
	return { months, big };
}
