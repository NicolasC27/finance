import { strict as assert } from 'node:assert';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'budget-reseau-'));
process.env.BUDGET_TROUSSEAU = `fichier:${join(dir, 'trousseau.json')}`;
process.env.BUDGET_RESEAU = '1';
process.env.BUDGET_HOTES = '192.168.1.10:5173, budget.lan:5173';
after(() => rmSync(dir, { recursive: true, force: true }));

const { deleteSecret, readSecret, writeSecret } = await import('../server/trousseau.ts');
const reseau = await import('../server/reseau.ts');
const { accessRefusal } = await import('../server/acces.ts');

test('file store: lookup by subset, replace by exact attributes, owner-only file', async () => {
	await writeSecret('a', { secret: 'cle', espace: 'principale' }, 'v1');
	await writeSecret('b', { secret: 'cle', espace: 'demo' }, 'v2');
	assert.equal(await readSecret({ secret: 'cle', espace: 'demo' }), 'v2');
	await writeSecret('a', { secret: 'cle', espace: 'principale' }, 'v3');
	assert.equal(await readSecret({ secret: 'cle', espace: 'principale' }), 'v3');
	assert.equal(statSync(join(dir, 'trousseau.json')).mode & 0o777, 0o600);
	await deleteSecret({ secret: 'cle' });
	assert.equal(await readSecret({ secret: 'cle', espace: 'demo' }), null);
});

test('password hash: right and wrong password', async () => {
	const stored = await reseau.hashPassword('correct horse battery');
	assert.ok(await reseau.passwordMatches('correct horse battery', stored));
	assert.ok(!(await reseau.passwordMatches('correct horse batterz', stored)));
	await assert.rejects(reseau.setPassword('court'));
});

test('allowed hosts come from BUDGET_HOTES', () => {
	assert.ok(reseau.hostAllowed('budget.lan:5173'));
	assert.ok(reseau.hostAllowed('192.168.1.10:5173'));
	assert.ok(!reseau.hostAllowed('evil.example:5173'));
});

const remote = (headers: Record<string, string>) => ({ headers, socket: { remoteAddress: '192.168.1.20' } }) as never;

test('a remote request without a session is refused, even on an allowed host', () => {
	assert.equal(accessRefusal(remote({ host: '192.168.1.10:5173', 'x-budget-data': '1' })), 'connexion non locale');
});

test('loopback keeps the desktop rules', () => {
	const local = { headers: { host: 'localhost:5173', 'x-budget-data': '1' }, socket: { remoteAddress: '127.0.0.1' } } as never;
	assert.equal(accessRefusal(local), null);
});

test('network gate: redirect pages, 401 data, wrong host 421, push routes pass', () => {
	const run = (url: string, headers: Record<string, string>) => {
		const res = { statusCode: 0, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, end() {} };
		let passed = false;
		reseau.networkGate({ url, method: 'GET', headers, socket: { remoteAddress: '192.168.1.20' } } as never, res as never, () => { passed = true; });
		return { passed, status: res.statusCode, location: res.headers.location };
	};
	const host = '192.168.1.10:5173';
	assert.deepEqual(run('/', { host, accept: 'text/html' }), { passed: false, status: 303, location: '/__login' });
	assert.equal(run('/__data', { host }).status, 401);
	assert.equal(run('/', { host: 'evil.example:5173' }).status, 421);
	assert.equal(run('/__ameli/push/paiements', { host }).passed, true);
});

test('session cookie is SameSite=Lax and refreshed on page loads', async () => {
	const { setPassword } = reseau;
	await setPassword('correct horse battery');
	const { Readable } = await import('node:stream');
	const req = Object.assign(Readable.from(['password=correct+horse+battery']), {
		url: '/__login',
		method: 'POST',
		headers: { host: '192.168.1.10:5173' },
		socket: { remoteAddress: '192.168.1.20' },
		setEncoding() {}
	});
	const res = { statusCode: 0, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, end() {} };
	reseau.networkGate(req as never, res as never, () => {});
	await new Promise((r) => setTimeout(r, 300));
	const cookie = res.headers['set-cookie'] ?? '';
	assert.match(cookie, /SameSite=Lax/);
	const token = /budget_session=([^;]+)/.exec(cookie)![1]!;
	const page = { statusCode: 0, headers: {} as Record<string, string>, setHeader(k: string, v: string) { this.headers[k] = v; }, end() {} };
	let passed = false;
	reseau.networkGate({ url: '/__bank/callback?code=x', method: 'GET', headers: { host: '192.168.1.10:5173', accept: 'text/html', cookie: `budget_session=${token}` }, socket: { remoteAddress: '192.168.1.20' } } as never, page as never, () => { passed = true; });
	assert.ok(passed);
	assert.match(page.headers['set-cookie'] ?? '', /SameSite=Lax; Max-Age=\d+/);
});

test('scripts get the address the app was opened at', () => {
	const viaProxy = { headers: { host: 'budget.lan:5173', 'x-forwarded-proto': 'https' }, socket: { remoteAddress: '172.30.0.5' } } as never;
	const local = { headers: { host: 'localhost:5173', 'x-forwarded-proto': 'https' }, socket: { remoteAddress: '127.0.0.1' } } as never;
	assert.equal(reseau.appOrigin(viaProxy), 'https://budget.lan:5173');
	assert.equal(reseau.appOrigin(local), 'http://localhost:5173');
});
