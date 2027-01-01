import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOfApiPath, shapeOf, statusOf } from '../src/lib/interepargne';
import { loadStore, push, pushRefusal, STORE_NAME, userScript, type Vault } from '../server/interepargne';

const memoryVault = (): Vault & { files: Map<string, Uint8Array> } => {
	const files = new Map<string, Uint8Array>();
	return { files, read: (n) => files.get(n) ?? null, write: (n, b) => void files.set(n, b) };
};

test('interepargne: only the three saving answers are kept', () => {
	assert.equal(kindOfApiPath('/saving/v1/employees/123456/savings'), 'savings');
	assert.equal(kindOfApiPath('/saving/v1/employees/123456/movements'), 'movements');
	assert.equal(kindOfApiPath('/saving/v2/employees/abc-def/assetsEvolution'), 'assetsEvolution');
	assert.equal(kindOfApiPath('/saving/v1/employees/123456/bcaDetails'), null);
	assert.equal(kindOfApiPath('/employee/v1/employees/123456'), null);
	assert.equal(kindOfApiPath('/saving/v1/employees/123456/savings/extra'), null);
});

test('interepargne: the structure of an answer holds no value', () => {
	const answer = { total: 1234.56, at: '2026-11-10', plans: [{ name: 'PEE', amount: 1000, funds: [{ label: 'A', units: 3.5 }] }, { name: 'PERCO', amount: 234.56, locked: true }], note: null };
	const shape = shapeOf(answer);
	assert.deepEqual(shape, { total: 'number', at: 'date', plans: { 'list(2)': { name: 'string', amount: 'number', funds: { 'list(1)': { label: 'string', units: 'number' } }, locked: 'boolean' } }, note: 'null' });
	assert.ok(!JSON.stringify(shape).includes('1234') && !JSON.stringify(shape).includes('PEE'));
	assert.deepEqual(shapeOf([1, 2, 3]), { 'list(3)': 'number' });
	assert.deepEqual(shapeOf([]), { 'list(0)': null });
});

test('interepargne: a read is kept by kind, the newest replaces the older', () => {
	const vault = memoryVault();
	assert.deepEqual(push(vault, { kind: 'savings', body: '{"total":10}' }, new Date('2026-11-10T10:00:00Z')), { ok: true, kind: 'savings' });
	push(vault, { kind: 'movements', body: '[{"amount":5}]' }, new Date('2026-11-10T10:00:01Z'));
	push(vault, { kind: 'savings', body: '{"total":12}' }, new Date('2026-11-11T08:00:00Z'));
	const store = loadStore(vault);
	assert.deepEqual(store.savings, { at: '2026-11-11T08:00:00.000Z', data: { total: 12 } });
	assert.deepEqual(statusOf(store).reads.movements, { at: '2026-11-10T10:00:01.000Z', shape: { 'list(1)': { amount: 'number' } } });
	assert.ok(vault.files.has(STORE_NAME));
});

test('interepargne: what is not an answer of the site is refused', () => {
	const vault = memoryVault();
	assert.throws(() => push(vault, { kind: 'password', body: '{}' }), /inconnue/);
	assert.throws(() => push(vault, { kind: 'savings', body: '' }), /vide/);
	assert.throws(() => push(vault, { kind: 'savings', body: 'x'.repeat(2_000_001) }), /trop longue/);
	assert.throws(() => push(vault, { kind: 'savings', body: '"texte"' }), /inattendue/);
	assert.throws(() => push(vault, { kind: 'savings', body: '{oups' }));
	assert.equal(vault.files.size, 0);
});

test('interepargne: only this machine, the site or the extension, with the token', async () => {
	const token = async () => 'a'.repeat(48);
	const req = (headers: Record<string, string>, remoteAddress = '127.0.0.1') => ({ headers: { host: 'localhost:5173', ...headers }, socket: { remoteAddress } }) as never;
	assert.equal(await pushRefusal(req({ 'x-budget-interepargne': 'a'.repeat(48), origin: 'https://epargnants.interepargne.natixis.fr' }), token), null);
	assert.equal(await pushRefusal(req({ 'x-budget-interepargne': 'a'.repeat(48), origin: 'chrome-extension://abcdefgh' }), token), null);
	assert.equal(await pushRefusal(req({ 'x-budget-interepargne': 'a'.repeat(48) }), token), null);
	assert.match((await pushRefusal(req({ 'x-budget-interepargne': 'b'.repeat(48) }), token)) ?? '', /jeton/);
	assert.equal(await pushRefusal(req({ 'x-budget-interepargne': 'a'.repeat(48), origin: 'https://exemple.fr' }), token), 'origine refusée');
	assert.equal(await pushRefusal(req({ 'x-budget-interepargne': 'a'.repeat(48) }, '192.168.1.20'), token), 'connexion non locale');
	assert.equal(await pushRefusal(req({ 'x-budget-interepargne': 'a'.repeat(48), host: 'exemple.fr' }), token), 'hôte non local');
});

test('interepargne: the script is bound to the app, reads no credential and asks the site for nothing', () => {
	const script = userScript('http://localhost:5173', 'f'.repeat(48));
	assert.match(script, /@match\s+https:\/\/epargnants\.interepargne\.natixis\.fr\/\*/);
	assert.ok(script.includes('"http://localhost:5173"') && script.includes('f'.repeat(48)));
	assert.ok(!/Authorization|access_token|password|cookie/i.test(script), 'no credential is read');
	assert.ok(!/nativeFetch\(|new X\(|\.open\('(GET|POST)'/.test(script), 'no request of its own to the site');
	assert.doesNotThrow(() => new Function('GM_xmlhttpRequest', 'unsafeWindow', script.replace(/^\/\/.*$/gm, '')));
});
