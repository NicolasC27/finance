import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { compileTokens, longestToken, merchantKey, rawLabelKey, type CompiledToken } from '../src/lib/merchant';
import { MERCHANT_DICT } from '../src/lib/merchantDict';
import { SUB_MERCHANT_DICT } from '../src/lib/subDict';
import { openDataStore } from '../server/base.ts';

/**
 * The indexed `longestToken` must answer exactly like the scan it replaces (#421): every token of
 * the dictionary tried in order, the longest match kept, the first one on equal length.
 */

/** The former implementation, kept here as the reference. */
function scan<T>(compiled: readonly CompiledToken<T>[], key: string, raw = '', accept?: (t: CompiledToken<T>) => boolean): CompiledToken<T> | undefined {
	let best: CompiledToken<T> | undefined;
	for (const t of compiled) {
		if (best && t.token.length <= best.token.length) continue;
		if (accept && !accept(t)) continue;
		const hay = t.raw ? raw : key;
		if (hay && (hay === t.token || t.re.test(hay))) best = t;
	}
	return best;
}

const MAIN = compileTokens(Object.entries(MERCHANT_DICT) as [string, string[]][]);
const SUB = compileTokens(Object.entries(SUB_MERCHANT_DICT) as [string, string[]][]);
const DICTS: [string, CompiledToken<string>[]][] = [['catégories', MAIN], ['sous-catégories', SUB]];

/** Deterministic pseudo-random numbers (mulberry32). */
function random(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Labels built from the dictionary itself: each token alone, wrapped, glued to letters, cut, paired, and words shuffled. */
function generated(compiled: readonly CompiledToken<string>[]): string[] {
	const next = random(421);
	const tokens = compiled.map((t) => t.token);
	const words = [...new Set(tokens.flatMap((t) => t.split(' ')))];
	const pick = <X>(list: readonly X[]) => list[Math.floor(next() * list.length)]!;
	const out: string[] = ['', ' ', 'X', 'PAIEMENT CB', '12 34', 'A_B', 'É'];
	for (const t of tokens) out.push(t, `CB ${t}`, `${t} PARIS 12`, `CB ${t} 0611`, `X${t}`, `${t}X`, `${t}S`, t.slice(1), t.slice(0, -1), `${t}-${pick(tokens)}`, `${t} ${pick(tokens)}`, `${pick(tokens)} ${t}`, t.replace(/ /g, '  '), t.replace(/ /g, ''), t.toLowerCase(), `${t}É`, `É${t}`, `${t}_`, `(${t})`);
	for (let i = 0; i < 4000; i++) out.push(Array.from({ length: 1 + Math.floor(next() * 5) }, () => pick(words)).join(' '));
	return out;
}

const same = <T>(compiled: readonly CompiledToken<T>[], key: string, raw: string, accept: ((t: CompiledToken<T>) => boolean) | undefined, what: string) =>
	assert.equal(longestToken(compiled, key, raw, accept), scan(compiled, key, raw, accept), what);

for (const [name, compiled] of DICTS) {
	test(`longestToken (${name}): same answer as the scan on labels built from the dictionary`, () => {
		const labels = generated(compiled);
		const firstValue = compiled[0]!.value;
		const filters: [string, ((t: CompiledToken<string>) => boolean) | undefined][] = [
			['sans filtre', undefined],
			['une valeur exclue', (t) => t.value !== firstValue],
			['une seule valeur', (t) => t.value === firstValue],
			['tokens courts seulement', (t) => t.token.length <= 6],
			['rien accepté', () => false]
		];
		let matched = 0;
		labels.forEach((label, i) => {
			const other = labels[(i * 7 + 3) % labels.length]!;
			for (const [filter, accept] of filters) {
				same(compiled, label, '', accept, `clé « ${label} », ${filter}`);
				same(compiled, '', label, accept, `brut « ${label} », ${filter}`);
				same(compiled, label, other, accept, `clé « ${label} » + brut « ${other} », ${filter}`);
			}
			if (longestToken(compiled, label, label)) matched++;
		});
		assert.ok(matched > compiled.length, 'les libellés fabriqués font bien jouer le dictionnaire');
	});
}

test('longestToken: ties, raw tokens and tokens without a word', () => {
	const compiled = compileTokens<string>([
		['a', ['LIDL', 'ALDI']],
		['b', ['ALDI', 'ALDI MARCHE', 'CT 16']],
		['c', ['LIDL']]
	]);
	assert.equal(longestToken(compiled, 'CB LIDL PARIS')?.value, 'a', 'même token dans deux valeurs : la première');
	assert.equal(longestToken(compiled, 'ALDI MARCHE LYON')?.value, 'b', 'le plus long l’emporte');
	assert.equal(longestToken(compiled, 'ALDI MARCHE LYON', '', (t) => t.value === 'a')?.token, 'ALDI');
	assert.equal(longestToken(compiled, 'ALDIS'), undefined, 'pas de limite de mot');
	assert.equal(compiled.find((t) => t.token === 'CT 16')!.raw, true);
	assert.equal(longestToken(compiled, 'CT 16'), undefined, 'token brut : jamais cherché dans la clé');
	assert.equal(longestToken(compiled, '', 'GARAGE CT 16 LYON')?.token, 'CT 16');
	const loose: CompiledToken<string>[] = [...compiled, { token: '&', value: 'd', re: /\b&\b/, raw: false }];
	for (const label of ['H&M', 'A & B', '&', 'LIDL']) same(loose, label, '', undefined, `sans mot : « ${label} »`);
});

const ROOT = process.env.BUDGET_PROJET ?? resolve(import.meta.dirname, '../..');

/** Labels of the owner's real operations, read-only; empty when the database or the keyring is not reachable. */
async function realLabels(): Promise<string[][]> {
	try {
		const store = await openDataStore(join(ROOT, 'donnees'), { lectureSeule: true });
		try {
			const txs = JSON.parse(store.lire('budget:imported-txs') ?? '[]') as { remittance_information?: string[] }[];
			return txs.map((t) => t.remittance_information ?? []).filter((l) => l.length);
		} finally {
			store.fermer();
		}
	} catch {
		return [];
	}
}

const REAL = await realLabels();

test('longestToken: same answer as the scan on the labels of the real operations', { skip: REAL.length ? false : 'base réelle absente (projet et trousseau)' }, () => {
	let differences = 0;
	for (const label of REAL) {
		const key = merchantKey(label);
		const raw = rawLabelKey(label);
		for (const [, compiled] of DICTS) {
			if (longestToken(compiled, key, raw) !== scan(compiled, key, raw)) differences++;
			if (longestToken(compiled, key, '') !== scan(compiled, key, '')) differences++;
			if (longestToken(compiled, '', raw) !== scan(compiled, '', raw)) differences++;
		}
	}
	assert.equal(differences, 0, `${differences} réponse(s) différente(s) sur ${REAL.length} opérations réelles`);
});
