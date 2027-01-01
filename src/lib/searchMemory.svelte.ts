/**
 * What the search has learned from the user: typo fixes kept (« coyrse » → « course »), words the
 * AI taught (« bouffe » → Alimentation) and whole sentences the AI rewrote, so the same question is
 * understood at once next time, without asking the AI again. A preference of this browser.
 */

import { CATEGORIES } from './categories';
import { persistJson } from './storage';
import { relayConfig } from './quickEntry.svelte';
import { readSearchAnswer, type SearchAiAnswer } from './searchAi';
import { fold } from './searchQuery';
import type { Fix } from './searchLexicon';
import type { CategoryId } from './types';

const KEY = 'budget:search-memory';
const MAX_REWRITES = 200;

export interface SearchMemory {
	/** Folded typo → word it meant. */
	fixes: Record<string, string>;
	/** Folded word → category it names. */
	words: Record<string, CategoryId>;
	/** Folded sentence → the same sentence in the search grammar. */
	rewrites: Record<string, string>;
}

const CATEGORY_IDS = new Set<string>(CATEGORIES.map((c) => c.id));

function strings(v: unknown, ok: (value: string) => boolean): Record<string, string> {
	if (!v || typeof v !== 'object') return {};
	return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string' && ok(e[1])));
}

function load(): SearchMemory {
	if (typeof localStorage === 'undefined') return { fixes: {}, words: {}, rewrites: {} };
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
		return {
			fixes: strings(v.fixes, (s) => s.length <= 40),
			words: strings(v.words, (s) => CATEGORY_IDS.has(s)) as Record<string, CategoryId>,
			rewrites: strings(v.rewrites, (s) => s.length <= 200)
		};
	} catch {
		return { fixes: {}, words: {}, rewrites: {} };
	}
}

export const searchMemory = $state<SearchMemory>(load());

const save = () => persistJson(KEY, $state.snapshot(searchMemory));

export const sentenceKey = (s: string) => fold(s).replace(/\s+/g, ' ').trim();

/** Keeps the fixes of a search the user went on with. */
export function learnFixes(fixes: readonly Fix[]): void {
	if (!fixes.length) return;
	for (const f of fixes) searchMemory.fixes[fold(f.from)] = fold(f.to);
	save();
}

/** Keeps a sentence the AI rewrote, and the words it taught, once the user went on with it. */
export function learnRewrite(sentence: string, rewrite: string, words: Readonly<Record<string, CategoryId>>): void {
	const keys = Object.keys(searchMemory.rewrites);
	if (keys.length >= MAX_REWRITES) delete searchMemory.rewrites[keys[0]!];
	searchMemory.rewrites[sentenceKey(sentence)] = rewrite;
	for (const [w, id] of Object.entries(words)) searchMemory.words[fold(w)] = id;
	save();
}

/** How many things the search has learned. */
export function learnedCount(): number {
	return Object.keys(searchMemory.fixes).length + Object.keys(searchMemory.words).length + Object.keys(searchMemory.rewrites).length;
}

export function forgetSearchMemory(): void {
	searchMemory.fixes = {};
	searchMemory.words = {};
	searchMemory.rewrites = {};
	save();
}

/** Asks the relay to rewrite a sentence into the search grammar; null when unavailable, busy or unreadable. */
export async function askSearchAi(text: string, today: string, merchants: readonly string[], signal?: AbortSignal): Promise<SearchAiAnswer | null> {
	const r = relayConfig();
	if (!r) return null;
	try {
		const res = await fetch(`${r.url}/recherche`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-ia-token': r.token },
			body: JSON.stringify({ texte: text, aujourdhui: today, categories: CATEGORIES.map((c) => ({ id: c.id, label: c.label })), marchands: merchants }),
			signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000)
		});
		if (!res.ok) return null;
		return readSearchAnswer(JSON.stringify(await res.json()), [...CATEGORY_IDS]);
	} catch {
		return null;
	}
}
