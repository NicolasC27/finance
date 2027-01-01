import { strToU8, zipSync } from 'fflate';
import { LOCAL_HEADERS } from './localApi';
import { infoPortageState, loadPortageDocuments } from './infoportage.svelte';
import { todayIso } from './rangeCalendar';
import { pickRentalDocs, rentalReadme } from './rentalFile';
import type { AmeliDoc } from './ameli';

/** Builds and downloads the « Dossier location » archive (#298); its files and what is missing. */
export async function downloadRentalFile(): Promise<{ files: number; missing: number }> {
	if (infoPortageState.documents === null) await loadPortageDocuments();
	const ameli = await fetch('/__ameli/payments', { headers: LOCAL_HEADERS, cache: 'no-store' })
		.then((r) => (r.ok ? (r.json() as Promise<{ documents?: AmeliDoc[] }>) : {}))
		.catch(() => ({}) as { documents?: AmeliDoc[] });
	const pick = pickRentalDocs(infoPortageState.documents ?? [], (ameli as { documents?: AmeliDoc[] }).documents ?? []);
	const zip: Record<string, Uint8Array> = {};
	for (const f of pick.files) {
		const res = await fetch(`/__data/documents?nom=${encodeURIComponent(f.vault)}`, { headers: LOCAL_HEADERS, cache: 'no-store' });
		if (res.ok) zip[f.name] = new Uint8Array(await res.arrayBuffer());
		else pick.missing.unshift(`${f.name} (introuvable dans le coffre)`);
	}
	const day = todayIso();
	zip['LISEZ-MOI.txt'] = strToU8(rentalReadme({ files: pick.files.filter((f) => zip[f.name]), missing: pick.missing }, day));
	const a = document.createElement('a');
	a.href = URL.createObjectURL(new Blob([zipSync(zip, { level: 0 }) as BlobPart], { type: 'application/zip' }));
	a.download = `dossier-location-${day}.zip`;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 2000);
	return { files: Object.keys(zip).length - 1, missing: pick.missing.length };
}
