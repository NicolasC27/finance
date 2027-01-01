import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { EMPTY_CRA_IDENTITY, craHtml, type CraDocument, type CraIdentity } from '../src/lib/cra.ts';

/**
 * Activity report (#393), SERVER side. The private folder next to the app holds what must stay out
 * of the published code (names, project, client, signature); the PDF is printed by the local Chrome
 * from a page that loads nothing else.
 */

const run = promisify(execFile);
const TIMEOUT_MS = 45_000;

const toolsDir = () => process.env.CHEQUE_TOOLS_DIR ?? join(process.cwd(), '..', 'outils');

export class CraError extends Error {}

interface PrivateSetup {
	identity: CraIdentity;
	signature: string;
}

async function readPrivateSetup(): Promise<PrivateSetup | null> {
	const file = join(toolsDir(), 'cra.json');
	if (!existsSync(file)) return null;
	const raw = JSON.parse(await readFile(file, 'utf8')) as Partial<CraIdentity> & { signature?: string };
	const image = raw.signature ? join(toolsDir(), '..', basename(raw.signature)) : '';
	const signature = image && existsSync(image) ? `data:image/png;base64,${(await readFile(image)).toString('base64')}` : '';
	const identity = { ...EMPTY_CRA_IDENTITY };
	for (const key of Object.keys(identity) as (keyof CraIdentity)[]) identity[key] = String(raw[key] ?? '');
	return { identity, signature };
}

export async function craSetup(): Promise<PrivateSetup & { available: boolean }> {
	const setup = await readPrivateSetup();
	return setup ? { ...setup, available: true } : { identity: EMPTY_CRA_IDENTITY, signature: '', available: false };
}

export async function printCra(request: Omit<CraDocument, 'signature'>): Promise<Buffer> {
	const signature = (await readPrivateSetup())?.signature ?? '';
	const dir = await mkdtemp(join(tmpdir(), 'cra-'));
	try {
		const page = join(dir, 'cra.html');
		const out = join(dir, 'cra.pdf');
		await writeFile(page, craHtml({ ...request, signature }));
		await run(process.env.CHROME_BIN ?? 'google-chrome-stable', ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', `--user-data-dir=${join(dir, 'profile')}`, '--no-pdf-header-footer', `--print-to-pdf=${out}`, pathToFileURL(page).href], { timeout: TIMEOUT_MS });
		if (!existsSync(out)) throw new CraError('Le PDF n’a pas été créé.');
		return await readFile(out);
	} catch (e) {
		throw e instanceof CraError ? e : new CraError('Chrome n’a pas pu créer le PDF.');
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}
