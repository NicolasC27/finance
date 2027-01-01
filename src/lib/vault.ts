import { LOCAL_HEADERS } from './localApi';

/** Stores an original document (PDF) in the encrypted vault through the local server; false when it could not. */
export async function storeDocument(name: string, file: Blob): Promise<boolean> {
	try {
		const res = await fetch(`/__data/documents?nom=${encodeURIComponent(name)}`, { method: 'POST', headers: { ...LOCAL_HEADERS, 'content-type': 'application/pdf' }, body: file });
		return res.ok;
	} catch {
		return false;
	}
}
