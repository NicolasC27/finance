import { merchantLogo } from './merchantLogos';
import type { WalletCard } from './swileOrders';

/**
 * What the Avantages page header adds up (#278): the money left to spend on the earmarked wallets
 * (Swile meals, culture vouchers, gift cards not spent yet), what Wawashi still has to pay back,
 * and the next expiry among the culture wallet and the gift cards.
 */

export interface BenefitsInput {
	meal?: number;
	culture?: { balance: number; expires?: string };
	cards: readonly WalletCard[];
	wawashiToCome: number;
}

export interface BenefitsSummary {
	total: number;
	parts: { kind: 'repas' | 'culture' | 'cartes'; label: string; short: string; amount: number }[];
	toCome: number;
	next: { label: string; date: string; soon: boolean; inDays: number } | null;
}

const SOON_DAYS = 30;
const r2 = (n: number) => Math.round(n * 100) / 100;

export function benefitsSummary(input: BenefitsInput, today = new Date().toISOString().slice(0, 10)): BenefitsSummary {
	const left = input.cards.filter((c) => !c.used);
	const cards = r2(left.reduce((s, c) => s + (c.card.value ?? c.order.total), 0));
	const parts = [
		{ kind: 'repas' as const, label: 'Titres-restaurant Swile', short: 'repas', amount: r2(input.meal ?? 0) },
		{ kind: 'culture' as const, label: 'Chèques culture', short: 'culture', amount: r2(input.culture?.balance ?? 0) },
		{ kind: 'cartes' as const, label: `Cartes cadeaux (${left.length})`, short: 'cartes', amount: cards }
	].filter((p) => p.amount > 0);
	const expiries = [
		...(input.culture?.expires && (input.culture.balance ?? 0) > 0 ? [{ label: 'chèques culture', date: input.culture.expires }] : []),
		...left.flatMap((c) => (c.card.expires ? [{ label: `carte ${merchantLogo(c.order.lines.map((l) => l.name).join(' '))?.name ?? c.order.lines[0]?.name ?? 'cadeau'}`, date: c.card.expires }] : []))
	]
		.filter((e) => e.date >= today)
		.sort((a, b) => a.date.localeCompare(b.date));
	const first = expiries[0];
	const inDays = first ? Math.round((Date.parse(`${first.date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) : 0;
	return { total: r2(parts.reduce((s, p) => s + p.amount, 0)), parts, toCome: r2(input.wawashiToCome), next: first ? { ...first, soon: inDays <= SOON_DAYS, inDays } : null };
}
