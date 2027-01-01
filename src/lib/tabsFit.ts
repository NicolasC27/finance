export interface BarTab {
	width: number;
	group: string;
	score: number;
}

/**
 * Indexes of the tabs kept in a bar. All of them when they fit; else the highest scores first, ties
 * in bar order, until the next one would take the room left for the « Plus » button.
 */
export function visibleTabs(tabs: readonly BarTab[], room: number, moreWidth: number, ruleWidth: number): Set<number> {
	const cost = (picked: readonly number[]) => picked.reduce((sum, i) => sum + tabs[i]!.width, 0) + Math.max(0, new Set(picked.map((i) => tabs[i]!.group)).size - 1) * ruleWidth;
	const all = tabs.map((_, i) => i);
	if (room <= 0 || cost(all) <= room) return new Set(all);
	const picked: number[] = [];
	for (const i of [...all].sort((a, b) => tabs[b]!.score - tabs[a]!.score || a - b)) {
		if (cost([...picked, i]) > room - moreWidth) break;
		picked.push(i);
	}
	return new Set(picked);
}
