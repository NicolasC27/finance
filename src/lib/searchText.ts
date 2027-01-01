import { fold } from './searchQuery';

/**
 * Text part of the Transactions search (#340, #341), pure: words that must all be there, « | » or
 * « ou » between alternatives, « -mot » to leave rows out, « "deux mots" » kept together, and numbers
 * that also match amounts (to the cent with decimals, within 1 € otherwise).
 */

export interface TextTerm {
	text: string;
	amount?: { value: number; exact: boolean };
}

export interface TextQuery {
	/** Rows match one alternative: every term of it. */
	alternatives: TextTerm[][];
	exclude: string[];
}

const NUMBER = /^(\d+)(?:[.,](\d{1,2}))?$/;

function term(token: string): TextTerm {
	const m = NUMBER.exec(token);
	if (!m) return { text: token };
	return { text: token, amount: { value: Number(`${m[1]}.${m[2] ?? '0'}`), exact: m[2] !== undefined } };
}

export function parseTextQuery(raw: string): TextQuery | null {
	const tokens = [...fold(raw).matchAll(/"([^"]+)"|(\S+)/g)].flatMap((m) => (m[1] !== undefined ? [`"${m[1].trim()}`] : m[2]!.split(/(\|)/).filter(Boolean)));
	const alternatives: TextTerm[][] = [[]];
	const exclude: string[] = [];
	tokens.forEach((t, i) => {
		const between = i > 0 && i < tokens.length - 1;
		if (t === '|' || (t === 'ou' && between)) {
			if (alternatives.at(-1)!.length) alternatives.push([]);
			return;
		}
		if (t.startsWith('"')) {
			if (t.length > 1) alternatives.at(-1)!.push({ text: t.slice(1) });
			return;
		}
		if (t.length > 1 && t.startsWith('-')) {
			exclude.push(t.slice(1));
			return;
		}
		alternatives.at(-1)!.push(term(t));
	});
	const alts = alternatives.filter((a) => a.length);
	return alts.length || exclude.length ? { alternatives: alts, exclude } : null;
}

const amountMatches = (amount: number, a: NonNullable<TextTerm['amount']>) => (a.exact ? Math.abs(amount - a.value) < 0.005 : Math.abs(amount - a.value) <= 1);

/** Does a row match: `text` its folded search text, `amount` its absolute amount. */
export function matchesText(text: string, amount: number, q: TextQuery): boolean {
	if (q.exclude.some((x) => text.includes(x))) return false;
	if (!q.alternatives.length) return true;
	return q.alternatives.some((alt) => alt.every((t) => text.includes(t.text) || (!!t.amount && amountMatches(amount, t.amount))));
}

/** Word to highlight in the labels: the first plain word looked for. */
export function highlightTerm(q: TextQuery | null): string {
	return q?.alternatives.flat().find((t) => !t.amount)?.text ?? '';
}
