/**
 * Pocket calculator of the app (#438): French input (`1 234,56`, `×`, `÷`, « 20 % de 1500 »),
 * percent read the way a desk calculator reads it, names and conversions given by the caller (#441,
 * #443), and the reading of amounts out of a piece of page text. Pure.
 */

export type CalcResult = { value: number } | { error: string };

type Op = '+' | '-' | '*' | '/' | '^' | '%' | '(' | ')';
type Token = { kind: 'num'; value: number } | { kind: 'op'; op: Op } | { kind: 'fn'; name: string; apply: (x: number) => number };

/** What the names typed on a line stand for: values, conversions of one number, and why a known name has nothing to give. */
export interface CalcScope {
	values: Record<string, number>;
	functions: Record<string, (x: number) => number>;
	missing?: Record<string, string>;
}

/** A name as it is looked up: no accent, lower case. */
export const plainName = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** A term of a sum; `percent` when it is a bare « b % », which a sum reads as a share of its left side. */
interface Term {
	value: number;
	percent: boolean;
}

const GROUPED = String.raw`\d{1,3}(?:[   ]\d{3})+(?!\d)`;
const NUMBER = new RegExp(String.raw`\d{1,3}(?:\.\d{3})+,\d+|(?:${GROUPED}|\d+)(?:[.,]\d+)?|[.,]\d+`, 'y');
const SUFFIX = /\s*([kKmM])(?![a-zA-Zà-ÿ])/y;
const WORD = /[\p{L}_]+/uy;

const OPERATORS: Record<string, Op> = {
	'+': '+',
	'-': '-',
	'−': '-',
	'–': '-',
	'*': '*',
	'×': '*',
	'·': '*',
	'/': '/',
	'÷': '/',
	':': '/',
	'^': '^',
	'%': '%',
	'(': '(',
	')': ')'
};

/** Number written the French or the English way: the last separator is the decimal one when both appear. */
export function readNumber(text: string): number {
	const compact = text.replace(/[   ]/g, '');
	if (compact.includes(',')) return Number(compact.replace(/\./g, '').replace(',', '.'));
	return Number(compact);
}

function tokenize(text: string, scope?: CalcScope): Token[] | { error: string; unknown?: true } {
	const tokens: Token[] = [];
	let i = 0;
	while (i < text.length) {
		const ch = text[i]!;
		if (/\s/.test(ch) || ch === '€' || ch === '=') {
			i++;
			continue;
		}
		NUMBER.lastIndex = i;
		const num = NUMBER.exec(text);
		if (num) {
			i = NUMBER.lastIndex;
			let value = readNumber(num[0]);
			SUFFIX.lastIndex = i;
			const suffix = SUFFIX.exec(text);
			if (suffix) {
				value *= suffix[1]!.toLowerCase() === 'k' ? 1e3 : 1e6;
				i = SUFFIX.lastIndex;
			}
			tokens.push({ kind: 'num', value });
			continue;
		}
		WORD.lastIndex = i;
		const word = WORD.exec(text);
		if (word) {
			i = WORD.lastIndex;
			const name = plainName(word[0]);
			const apply = scope?.functions[name];
			if (name === 'x' || name === 'de') tokens.push({ kind: 'op', op: '*' });
			else if (apply) tokens.push({ kind: 'fn', name, apply });
			else if (scope && name in scope.values) tokens.push({ kind: 'num', value: scope.values[name]! });
			else if (scope?.missing?.[name]) return { error: scope.missing[name]! };
			else return { error: `Nom inconnu : « ${word[0]} »`, unknown: true };
			continue;
		}
		const op = OPERATORS[ch];
		if (!op) return { error: `Caractère non compris : « ${ch} »` };
		tokens.push({ kind: 'op', op });
		i++;
	}
	return tokens;
}

/** Drops what an unfinished line ends with (a pending operator, an open parenthesis) and closes the rest. */
function finish(tokens: Token[]): Token[] {
	const out = [...tokens];
	const pending = (t: Token | undefined) => t?.kind === 'fn' || (t?.kind === 'op' && t.op !== ')' && t.op !== '%');
	while (pending(out[out.length - 1])) out.pop();
	let open = 0;
	for (const t of out) if (t.kind === 'op') open += t.op === '(' ? 1 : t.op === ')' ? -1 : 0;
	for (; open > 0; open--) out.push({ kind: 'op', op: ')' });
	return out;
}

class CalcError extends Error {}

function parse(tokens: Token[]): number {
	let at = 0;
	const peek = (): Token | undefined => tokens[at];
	const isOp = (...ops: Op[]): boolean => {
		const t = peek();
		return t?.kind === 'op' && ops.includes(t.op);
	};

	function primary(): number {
		const t = peek();
		if (!t) throw new CalcError('Il manque un nombre');
		if (t.kind === 'num') {
			at++;
			return t.value;
		}
		if (t.kind === 'fn') {
			at++;
			if (!isOp('(')) throw new CalcError(`${t.name}( ) attend un nombre entre parenthèses`);
			at++;
			const inner = sum();
			if (!isOp(')')) throw new CalcError('Parenthèse à fermer');
			at++;
			return t.apply(inner);
		}
		if (t.op === '(') {
			at++;
			const inner = sum();
			if (!isOp(')')) throw new CalcError('Parenthèse à fermer');
			at++;
			return inner;
		}
		throw new CalcError('Il manque un nombre');
	}

	function postfix(): Term {
		const value = primary();
		if (isOp('%')) {
			at++;
			return { value: value / 100, percent: true };
		}
		return { value, percent: false };
	}

	function unary(): Term {
		if (isOp('-')) {
			at++;
			const inner = unary();
			return { value: -inner.value, percent: inner.percent };
		}
		if (isOp('+')) {
			at++;
			return unary();
		}
		return postfix();
	}

	function power(): Term {
		const base = unary();
		if (!isOp('^')) return base;
		at++;
		return { value: Math.pow(base.value, power().value), percent: false };
	}

	function product(): Term {
		let left = power();
		for (;;) {
			const implicit = isOp('(');
			if (!implicit && !isOp('*', '/')) return left;
			const dividing = isOp('/');
			if (!implicit) at++;
			const right = power().value;
			if (dividing && right === 0) throw new CalcError('Division par zéro');
			left = { value: dividing ? left.value / right : left.value * right, percent: false };
		}
	}

	function sum(): number {
		let total = product().value;
		while (isOp('+', '-')) {
			const adding = isOp('+');
			at++;
			const right = product();
			const amount = right.percent ? total * right.value : right.value;
			total = adding ? total + amount : total - amount;
		}
		return total;
	}

	const value = sum();
	const rest = peek();
	if (rest) throw new CalcError(rest.kind === 'op' && rest.op === ')' ? 'Parenthèse en trop' : 'Il manque un opérateur');
	return value;
}

/** Float noise removed (0,1 + 0,2 gives 0,3). */
export function tidy(value: number): number {
	return Number(value.toPrecision(12));
}

/**
 * Value of a line. `lenient` (the result shown while typing) forgives an unfinished line: a pending
 * operator and an open parenthesis are left out, and a name still being typed says nothing. An
 * empty line is an error with no message. `scope` gives the names the line may use.
 */
export function evaluate(text: string, lenient = false, scope?: CalcScope): CalcResult {
	const tokens = tokenize(text, scope);
	if ('error' in tokens) return { error: lenient && tokens.unknown ? '' : tokens.error };
	const ready = lenient ? finish(tokens) : tokens;
	if (ready.length === 0) return { error: '' };
	try {
		const value = parse(ready);
		if (!Number.isFinite(value)) return { error: 'Résultat trop grand' };
		return { value: tidy(value) };
	} catch (e) {
		if (e instanceof CalcError) return { error: e.message };
		throw e;
	}
}

/** True when the line holds an operation, not a number alone. */
export function hasOperation(text: string, scope?: CalcScope): boolean {
	const tokens = tokenize(text, scope);
	if ('error' in tokens) return false;
	return tokens.some((t, i) => t.kind === 'fn' || (t.kind === 'op' && !(i === 0 && (t.op === '-' || t.op === '+'))));
}

/** The name being typed at the caret: the run of letters around it, null when the caret is not in one. */
export function wordAt(text: string, caret: number): { start: number; end: number; word: string } | null {
	let start = caret;
	let end = caret;
	while (start > 0 && /[\p{L}_]/u.test(text[start - 1]!)) start--;
	while (end < text.length && /[\p{L}_]/u.test(text[end]!)) end++;
	return end > start ? { start, end, word: text.slice(start, end) } : null;
}

/** Names offered for what is typed: those starting with it first, then those whose label has a word starting with it. */
export function completions<T extends { name: string; label: string }>(names: readonly T[], typed: string): T[] {
	const key = plainName(typed);
	if (!key) return [...names];
	const starts = names.filter((n) => plainName(n.name).startsWith(key));
	const labelled = names.filter((n) => !starts.includes(n) && plainName(n.label).split(/[^a-z]+/).some((w) => w.startsWith(key)));
	return [...starts, ...labelled];
}

const RESULT_FORMAT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 });

/** Result as shown and as written back on the line: French grouping, up to six decimals, a true minus sign. */
export function formatResult(value: number): string {
	return RESULT_FORMAT.format(Object.is(value, -0) ? 0 : value).replace('-', '−');
}

/** Result as an amount field takes it: two decimals at most, no grouping; a dot for `type=number`, else a comma. */
export function forField(value: number, numberInput: boolean): string {
	const rounded = String(Math.round(value * 100) / 100);
	return numberInput ? rounded : rounded.replace('.', ',');
}

/** Line the calculator shows: the keyboard signs turned into the printed ones, one character for one. */
export function prettify(text: string): string {
	return text.replace(/\*/g, '×').replace(/\//g, '÷').replace(/-/g, '−');
}

/** Line as the tape keeps it: one space around each operator. */
export function spaced(text: string): string {
	return prettify(text)
		.replace(/\s*([+×÷^])\s*/g, ' $1 ')
		.replace(/(?<=[\d)%])\s*−\s*/g, ' − ')
		.replace(/\s+/g, ' ')
		.trim();
}

/**
 * Line after a number picked on the page: alone on an empty line, after a pending operator, else
 * added to what is there (a negative one is subtracted), so amounts clicked in a row add up.
 */
export function withPicked(text: string, value: number): string {
	const line = text.trimEnd();
	const shown = formatResult(Math.abs(value));
	if (line === '') return value < 0 ? `−${shown}` : shown;
	if (/[+\-−–*×x·/÷:^(]$/.test(line)) return `${line} ${value < 0 ? `(−${shown})` : shown}`;
	return `${line} ${value < 0 ? '−' : '+'} ${shown}`;
}

export interface FoundNumber {
	value: number;
	start: number;
	end: number;
}

const IN_TEXT = new RegExp(String.raw`(?<![\w.,])([-−]\s?)?(\d{1,3}(?:\.\d{3})+,\d+|(?:${GROUPED}|\d+)(?:[.,]\d+)?)(\s?[kM](?=\s?€))?`, 'g');

const AMOUNT_IN_TEXT = new RegExp(String.raw`(?<![\w.,])([-−]\s?)?(\d{1,3}(?:\.\d{3})+,\d+|(?:${GROUPED}|\d+)(?:[.,]\d+)?)(\s?[kM])?\s?€`, 'g');

export interface SelectionSum {
	count: number;
	sum: number;
	average: number;
}

/**
 * Sum of what a text selection holds (#442): its euro amounts when it has some (dates and counts
 * around them are left out), else every number; null under two of them.
 */
export function selectionSum(text: string): SelectionSum | null {
	const euros = [...text.matchAll(AMOUNT_IN_TEXT)].map((m) => {
		const value = readNumber(m[2]!) * (m[3] ? (m[3].trim() === 'k' ? 1e3 : 1e6) : 1);
		return m[1] ? -value : value;
	});
	const values = euros.length > 0 ? euros : numbersIn(text).map((n) => n.value);
	if (values.length < 2) return null;
	const sum = tidy(values.reduce((a, b) => a + b, 0));
	return { count: values.length, sum, average: tidy(sum / values.length) };
}

/** Every number written in a piece of page text (« −1 234,56 € », « 1,2 k€ », « 20 jours »), with its place. */
export function numbersIn(text: string): FoundNumber[] {
	const found: FoundNumber[] = [];
	for (const m of text.matchAll(IN_TEXT)) {
		let value = readNumber(m[2]!);
		const suffix = m[3]?.trim();
		if (suffix) value *= suffix === 'k' ? 1e3 : 1e6;
		if (m[1]) value = -value;
		found.push({ value: tidy(value), start: m.index, end: m.index + m[0].length });
	}
	return found;
}

/** The number at a place in the text, else the nearest one; without a place, the only one there is. */
export function numberAt(text: string, offset?: number): number | null {
	const found = numbersIn(text);
	if (found.length === 0) return null;
	if (offset === undefined) return found.length === 1 ? found[0]!.value : null;
	const distance = (n: FoundNumber) => (offset < n.start ? n.start - offset : offset > n.end ? offset - n.end : 0);
	return found.reduce((best, n) => (distance(n) < distance(best) ? n : best)).value;
}
