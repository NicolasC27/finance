import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * System keyring (Secret Service: GNOME Keyring / KWallet) through
 * `secret-tool`: the only place where the app's secrets live (database key,
 * Kraken API keys). Never in the project, never in the browser.
 * Every entry carries the attribute application=budget-fintech.
 * Headless server without a Secret Service: BUDGET_TROUSSEAU=fichier:<path> keeps the same
 * entries in a JSON file readable by its owner only (mode 0600), with secret-tool's lookup rules.
 */

const APPLICATION = 'budget-fintech';

function secretTool(args: string[], input = ''): Promise<{ code: number; sortie: string; erreur: string }> {
	return new Promise((resolve, reject) => {
		const child = execFile('secret-tool', args, { timeout: 120_000, encoding: 'utf8' }, (err, stdout, stderr) => {
			if (err?.code === 'ENOENT') return reject(new Error('secret-tool introuvable : installe le paquet libsecret.'));
			if (err?.killed) return reject(new Error('Trousseau du système sans réponse (verrouillé ?) : déverrouille-le puis recharge la page.'));
			resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, sortie: stdout, erreur: stderr });
		});
		child.stdin?.end(input);
	});
}

type FileEntry = { label: string; attributes: Record<string, string>; value: string };

function storeFile(): string | null {
	const setting = process.env.BUDGET_TROUSSEAU ?? '';
	return setting.startsWith('fichier:') ? setting.slice('fichier:'.length) : null;
}

function readEntries(file: string): FileEntry[] {
	if (!existsSync(file)) return [];
	const parsed = JSON.parse(readFileSync(file, 'utf8')) as unknown;
	return Array.isArray(parsed) ? (parsed as FileEntry[]) : [];
}

function writeEntries(file: string, entries: FileEntry[]): void {
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.tmp`;
	writeFileSync(tmp, JSON.stringify(entries, null, 1), { mode: 0o600 });
	chmodSync(tmp, 0o600);
	renameSync(tmp, file);
}

const matches = (entry: FileEntry, pairs: Record<string, string>): boolean =>
	entry.attributes.application === APPLICATION && Object.entries(pairs).every(([k, v]) => entry.attributes[k] === v);

const sameAttributes = (entry: FileEntry, pairs: Record<string, string>): boolean =>
	matches(entry, pairs) && Object.keys(entry.attributes).length === Object.keys(pairs).length + 1;

const attributes = (pairs: Record<string, string>) => ['application', APPLICATION, ...Object.entries(pairs).flat()];

/** Value of an entry; null when missing. */
export async function readSecret(pairs: Record<string, string>): Promise<string | null> {
	const file = storeFile();
	if (file) return readEntries(file).find((e) => matches(e, pairs))?.value.trim() ?? null;
	const r = await secretTool(['lookup', ...attributes(pairs)]);
	if (r.code === 0) return r.sortie.trim();
	if (r.erreur.trim()) throw new Error(`Trousseau du système inaccessible : ${r.erreur.trim()}`);
	return null;
}

/** Stores (or replaces) an entry, then reads it back: a secret that was not kept would be lost on restart. */
export async function writeSecret(label: string, pairs: Record<string, string>, value: string): Promise<void> {
	const file = storeFile();
	if (file) {
		const entries = readEntries(file).filter((e) => !sameAttributes(e, pairs));
		entries.push({ label, attributes: { application: APPLICATION, ...pairs }, value });
		return writeEntries(file, entries);
	}
	const r = await secretTool(['store', '--label', label, ...attributes(pairs)], value);
	if (r.code !== 0) throw new Error(`Impossible de ranger le secret dans le trousseau : ${r.erreur.trim() || `code ${r.code}`}`);
	if ((await readSecret(pairs)) !== value.trim()) throw new Error('Le secret rangé dans le trousseau ne se relit pas à l’identique.');
}

/** Deletes an entry (no error when it does not exist). */
export async function deleteSecret(pairs: Record<string, string>): Promise<void> {
	const file = storeFile();
	if (file) return writeEntries(file, readEntries(file).filter((e) => !matches(e, pairs)));
	const r = await secretTool(['clear', ...attributes(pairs)]);
	if (r.code !== 0 && r.erreur.trim()) throw new Error(`Trousseau du système inaccessible : ${r.erreur.trim()}`);
}
