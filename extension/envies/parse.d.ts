export interface ParsedProduct {
	url: string;
	title: string;
	price: number | null;
	currency: string;
	site: string;
	imageUrl: string;
}
export function parsePrice(value: unknown): number | null;
export function siteOf(url: string): string;
export function declaresProduct(raw: unknown): boolean;
export function parseProduct(raw: unknown): ParsedProduct;
