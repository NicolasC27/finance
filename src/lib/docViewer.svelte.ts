/**
 * Window showing a document over the page (#282, #284): a receipt read from Lucca, a payment
 * statement of ameli from the vault… The file is loaded on demand and lives as an object URL
 * until the window closes.
 */

export const docView = $state<{ open: boolean; busy: boolean; url: string | null; type: string; title: string; link: { href: string; label: string } | null; error: string; facts: { label: string; text: string }[] }>({ open: false, busy: false, url: null, type: '', title: '', link: null, error: '', facts: [] });

let shown = 0;
let docFile: Blob | null = null;

/** The file shown (the PDF window reads it directly: the app's security policy refuses fetching its blob address). */
export const shownFile = (): Blob | null => docFile;

/** `facts`: what the app read from the document, shown beside it to check (#288). */
export async function openDocView(title: string, load: () => Promise<Blob | null>, failure: string, link: { href: string; label: string } | null = null, facts: { label: string; text: string }[] = []): Promise<void> {
	closeDocView();
	const ticket = ++shown;
	Object.assign(docView, { open: true, busy: true, title, link, error: '', facts });
	const file = await load().catch(() => null);
	if (ticket !== shown || !docView.open) return;
	docView.busy = false;
	if (!file) {
		docView.error = failure;
		return;
	}
	docFile = file;
	docView.url = URL.createObjectURL(file);
	docView.type = file.type;
}

export function closeDocView(): void {
	if (docView.url) URL.revokeObjectURL(docView.url);
	docFile = null;
	Object.assign(docView, { open: false, busy: false, url: null, type: '', error: '', facts: [] });
}
