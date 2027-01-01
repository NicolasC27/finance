/**
 * Short list labels (#346), pure: the town a card label starts with (« PAIEMENT CB 0302 LYON
 * MONOPRIX ») and the legal forms (SARL, Ltd, Eu…) leave the label shown; the full one stays in the
 * tooltip. A town is a word read right after the card date in front of two shops or more, so a brand
 * is never taken for one; two-word towns (San Francisco, Saint Étienne) are read whole.
 */

const TWO_WORD = new Set(['SAN', 'SANTA', 'SAINT', 'ST', 'STE', 'LA', 'LE', 'LES', 'NEW', 'LOS', 'LAS', 'AIX', 'BOURG', 'PORT', 'MONT', 'VAL']);
const CARD = /^PAIEMENTS? (?:CB|PSC|MOB) \d{4} (\S+) (\S+)(?: (\S+))?/;
const LEGAL = new Set(['SARL', 'SAS', 'SASU', 'SA', 'EU', 'PTE', 'LTD', 'LIMITED', 'INC', 'GMBH', 'LLC', 'PLC', 'BV', 'SRL', 'SPA', 'EURL', 'SNC', 'CORP', 'SL']);

/** Towns read in raw card labels: the word(s) after the date, in front of two shops or more. */
export function cardTowns(labels: Iterable<string>): Set<string> {
	const shops = new Map<string, Set<string>>();
	for (const raw of labels) {
		const m = CARD.exec(raw.toUpperCase().replace(/\s+/g, ' ').trim());
		if (!m) continue;
		const two = TWO_WORD.has(m[1]!) && m[3] !== undefined;
		const town = two ? `${m[1]} ${m[2]}` : m[1]!;
		const shop = two ? m[3]! : m[2]!;
		shops.set(town, (shops.get(town) ?? new Set()).add(shop));
	}
	return new Set([...shops].filter(([, s]) => s.size >= 2).map(([t]) => t));
}

/** Label without its leading town and its legal forms (unchanged when nothing would be left). */
export function shortLabel(label: string, towns: ReadonlySet<string>): string {
	let words = label.split(/\s+/).filter(Boolean);
	const up = words.map((w) => w.toUpperCase());
	if (words.length > 2 && towns.has(`${up[0]} ${up[1]}`)) words = words.slice(2);
	else if (words.length > 1 && towns.has(up[0]!)) words = words.slice(1);
	const kept = words.filter((w) => !LEGAL.has(w.toUpperCase().replace(/\.$/, '')));
	return kept.length ? kept.join(' ') : label;
}
