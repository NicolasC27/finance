import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gasDay, grdfMeters, parseGrdfReleves, parseGrdfSheet } from '../src/lib/gazpar';
import { GrdfError, grdfDaily, setGrdfRetryDelay } from '../server/grdf';

setGrdfRetryDelay(0);

test('GRDF dates: ISO, French and Excel serial days', () => {
	assert.equal(gasDay('2026-10-25'), '2026-10-25');
	assert.equal(gasDay('25/10/2026'), '2026-10-25');
	assert.equal(gasDay(46320), '2026-10-25');
	assert.equal(gasDay('46320'), '2026-10-25');
	assert.equal(gasDay('Date'), null);
});

test('customer area answers: meters and daily kWh', () => {
	assert.deepEqual(grdfMeters([{ idObject: 'GI000001' }, { idObject: 3 }]), ['GI000001']);
	const body = {
		GI000001: {
			releves: [
				{ journeeGaziere: '2026-10-24', energieConsomme: 31.2, volumeBrutConsomme: 2.8 },
				{ journeeGaziere: '2026-10-23', energieConsomme: '28,4' },
				{ journeeGaziere: '2026-10-25', energieConsomme: null }
			]
		}
	};
	assert.deepEqual(parseGrdfReleves(body, 'GI000001'), [['2026-10-23', 28400], ['2026-10-24', 31200]]);
	assert.deepEqual(parseGrdfReleves(body, 'GI000009'), []);
});

test('the daily Excel export is read from its tenth row', () => {
	const header = Array.from({ length: 9 }, (_, i) => (i === 0 ? ['', 'Données de consommation GRDF'] : ['']));
	const rows = [...header, ['', '23/10/2026', '1200', '1203', '2,6', '28,4', '11,2', '9', 'MES'], ['', '24/10/2026', '1203', '1206', '2,8', '31,2', '11,2', '7', 'MES']];
	assert.deepEqual(parseGrdfSheet([{ rows }]), [['2026-10-23', 28400], ['2026-10-24', 31200]]);
	assert.ok('error' in parseGrdfSheet([{ rows: [['Date', 'Montant']] }]));
});

type Handler = (url: URL, init: RequestInit) => Response;

async function withGrdf<T>(handlers: Record<string, Handler>, run: () => Promise<T>): Promise<T> {
	const real = globalThis.fetch;
	globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
		const url = new URL(String(input));
		const handler = handlers[`${init.method ?? 'GET'} ${url.origin}${url.pathname}`];
		return handler ? handler(url, init) : new Response('not found', { status: 404 });
	}) as typeof fetch;
	try {
		return await run();
	} finally {
		globalThis.fetch = real;
	}
}

let flaky = 0;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const happy: Record<string, Handler> = {
	'GET https://monespace.grdf.fr/': () => new Response('<script>var x = {"stateToken":"abc\\x2Ddef"};</script>', { status: 200, headers: { 'set-cookie': 'sid=1; Path=/' } }),
	'POST https://connexion.grdf.fr/idp/idx/introspect': (_u, init) => (JSON.parse(String(init.body)).stateToken === 'abc-def' ? json({ stateHandle: 'h0' }) : json({}, 400)),
	'POST https://connexion.grdf.fr/idp/idx/identify': (_u, init) => (JSON.parse(String(init.body)).stateHandle === 'h0' ? json({ stateHandle: 'h1' }) : json({}, 400)),
	'POST https://connexion.grdf.fr/idp/idx/challenge/answer': (_u, init) => (JSON.parse(String(init.body)).credentials.passcode === 'bon' ? json({ success: { href: 'https://monespace.grdf.fr/ok' } }) : json({ errorSummary: 'x' }, 401)),
	'GET https://monespace.grdf.fr/ok': (_u, init) => (new Headers(init.headers).get('cookie')?.includes('sid=1') ? new Response('ok') : new Response('no', { status: 403 })),
	'GET https://monespace.grdf.fr/api/e-conso/pce': () => json([{ idObject: 'GI000001' }]),
	'GET https://monespace.grdf.fr/api/e-conso/pce/consommation/informatives': (u) =>
		flaky++ % 3 < 2 ? new Response('<html>erreur</html>', { status: 200, headers: { 'content-type': 'text/html' } }) : json({ GI000001: { releves: [{ journeeGaziere: u.searchParams.get('dateDebut'), energieConsomme: 30 }] } })
};

test('the GRDF sign-in flow reads the first meter, a wrong password or a changed page say so', async () => {
	const r = await withGrdf(happy, () => grdfDaily({ email: 'a@exemple.fr', password: 'bon' }, '2026-10-20', '2026-10-25', 1));
	assert.deepEqual(r, { pce: 'GI000001', readings: [['2026-10-20', 30000]] });
	await withGrdf(happy, () =>
		assert.rejects(grdfDaily({ email: 'b@exemple.fr', password: 'faux' }, '2026-10-20', '2026-10-25', 2), (e: unknown) => e instanceof GrdfError && e.code === 'credentials')
	);
	const changed = { ...happy, 'GET https://monespace.grdf.fr/': () => new Response('<html>nouvelle page</html>') };
	await withGrdf(changed, () =>
		assert.rejects(grdfDaily({ email: 'c@exemple.fr', password: 'bon' }, '2026-10-20', '2026-10-25', 3), (e: unknown) => e instanceof GrdfError && e.code === 'changed')
	);
});
