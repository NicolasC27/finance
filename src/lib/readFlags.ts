/**
 * Values the app read wrong in a document, flagged by the user in the check window (#296): kept to
 * fix the PDF reader. Pure: the store is readFlags.svelte.ts.
 */

export interface ReadFlag {
	doc: string;
	label: string;
	value: string;
	day: string;
}

/** A flag added once (same document, label and value). */
export function addFlag(list: readonly ReadFlag[], f: ReadFlag): ReadFlag[] {
	return list.some((x) => x.doc === f.doc && x.label === f.label && x.value === f.value) ? [...list] : [...list, f];
}

export const isFlagged = (list: readonly ReadFlag[], doc: string, label: string, value: string): boolean => list.some((x) => x.doc === doc && x.label === label && x.value === value);

/** Text to paste to whoever fixes the reader: one line per flag, by document. */
export function flagReport(list: readonly ReadFlag[]): string {
	const byDoc = new Map<string, ReadFlag[]>();
	for (const f of list) byDoc.set(f.doc, [...(byDoc.get(f.doc) ?? []), f]);
	return [...byDoc].map(([doc, fs]) => `${doc}\n${fs.map((f) => `  - ${f.label} : lu « ${f.value} » (signalé le ${f.day})`).join('\n')}`).join('\n');
}
