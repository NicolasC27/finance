import type { ChangelogEntry, Release } from './changelog';

/**
 * Test banner (#268), pure and testable: whether the running copy is a test app (a branch other
 * than main, or another database than the real one), what changed against main (changelog lines
 * added on the branch) and the tickets to name in « ok fusion ».
 */

export interface TestBuild {
	branch: string | null;
	/** Database the server opens (« principale » for the real data). */
	space: string;
	/** src/lib/changelog.ts as it is on main; null when git cannot tell. */
	mainChangelog: string | null;
	/** Tickets the branch's commits close. */
	tickets: number[];
}

export const REAL_SPACE = 'principale';

/** A test app: a branch other than main, or a database other than the real one. */
export function isTestBuild(b: TestBuild): boolean {
	return (b.branch !== null && b.branch !== 'main') || b.space !== REAL_SPACE;
}

/** Tickets closed in commit messages (« closes #12 », « fixes #3, closes #4 »), once each, in order. */
export function ticketsOf(log: string): number[] {
	const out = new Set<number>();
	for (const m of log.matchAll(/\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\s+#(\d+)/gi)) out.add(Number(m[1]));
	return [...out].sort((a, b) => a - b);
}

const norm = (s: string) => s.replace(/\\(['"\\])/g, '$1').replace(/\s+/g, ' ');

/** Changelog lines of this copy that main does not have yet (all of them when main is unknown), newest first. */
export function newEntries(changelog: readonly Release[], mainChangelog: string | null): { version: string; entry: ChangelogEntry }[] {
	const main = mainChangelog === null ? null : norm(mainChangelog);
	return changelog.flatMap((r) => r.entries.filter((e) => main === null || !main.includes(norm(e.text).slice(0, 80))).map((entry) => ({ version: r.version, entry })));
}

/** What to send once everything is tested. */
export function fusionPhrase(tickets: readonly number[]): string {
	return tickets.length ? `ok fusion ${tickets.join(' ')}` : 'ok fusion';
}

/** Short, stable id of a line, for the checks kept in the browser. */
export function entryId(text: string): string {
	let h = 0;
	for (let i = 0; i < text.length; i++) h = (h * 31 + text.charCodeAt(i)) | 0;
	return (h >>> 0).toString(36);
}
