import { readFileSync } from 'node:fs';
import { readFile, statfs } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Plugin, Connect, Logger, ViteDevServer, PreviewServer } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { isAllowedKey, VersionConflict, DATA_STORE_FILE, isValidDocumentName, openDataStore, type DataStore } from './server/base.ts';
import { accessRefusal, navigationRefusal } from './server/acces.ts';
import { appOrigin, loadSessions, networkGate, networkMode } from './server/reseau.ts';
import { MieleError, finishMieleLogin, forgetMiele, hasMieleAccount, isValidClient, mieleAction, mieleDevices, mieleLoginUrl, readMieleClient, saveMieleClient } from './server/miele.ts';
import type { MieleAction } from './src/lib/miele.ts';
import { privateCall, areValidKeys, deleteKrakenKeys, saveKrakenKeys, readKrakenKeys } from './server/kraken.ts';
import { cleanCoordinates, cleanDayRange, dailyTemperatures, searchPlaces, weatherAt, weekForecast } from './server/weather.ts';
import { cleanTempoRange, tempoColours } from './server/tempo.ts';
import { lookupDpe } from './server/dpe.ts';
import { cleanDpeNumber } from './src/lib/dpeRecord.ts';
import { ConsoError, dailyConsumption, deleteLinkyToken, loadCurve, readLinkyToken, saveLinkyToken, validRange } from './server/linky.ts';
import { CURVE_KEEP_DAYS, addDays, daysBetween, prmsOfToken } from './src/lib/linky.ts';
import { GrdfError, areValidCredentials, clearGrdfCache, deleteGrdfCredentials, grdfDaily, readGrdfCredentials, saveGrdfCredentials, validGasRange } from './server/grdf.ts';
import { todayIso } from './src/lib/rangeCalendar.ts';
import { InfoPortageError, areValidCredentials as areValidInfoPortage, deleteInfoPortageCredentials, exploreInfoPortage, fetchAllMonths, fetchMonth, readInfoPortageCredentials, saveInfoPortageCredentials, testInfoPortage } from './server/infoportage.ts';
import { fetchWindowMonth, missingKinds, type DocKind } from './src/lib/infoportageDocs.ts';
import { extractPdfPages } from './src/lib/pdfNatixis.ts';
import { giftCardOf } from './src/lib/swileOrders.ts';
import { SwileError, connectSwile, deleteSwileAccount, hasSwileAccount, isValidLogin as isValidSwileLogin, readSwile, readSwileOrders } from './server/swile.ts';
import { BankError, bankAppInfo, bankStatus, deleteBankApp, disconnectBank, finishBankAuth, isValidApp as isValidBankApp, listBanks, readBank, saveBankApp, startBankAuth } from './server/bank.ts';
import { CraError, craSetup, printCra } from './server/cra.ts';
import { MAX_WISH_BYTES, fetchWishImage, wishUserScript, loadWishes, pushWish, removeWish, updateWish, wishPushRefusal, wishToken } from './server/envies.ts';
import { readIncoming } from './src/lib/wishes.ts';
import { readCraRequest } from './src/lib/cra.ts';
import { CultureFormError, cultureFormStatus, previewCultureForm, sendCultureForm, sendCultureReminder } from './server/cultureRequest.ts';
import { isCultureAmount, isValidMail } from './src/lib/cultureRequest.ts';
import { SavingsFormError, forgetNir, previewSavingsForm, saveNir, savingsFormStatus, sendSavingsForm } from './server/savingsForm.ts';
import { validAdherent, type BiavInput } from './src/lib/biav.ts';
import { WawashiError, connectWawashi, deleteWawashiAccount, hasWawashiAccount, isValidLogin as isValidWawashiLogin, readWawashi } from './server/wawashi.ts';
import { MerossError, cleanTarget, connectMeross, forgetMeross, hasMeross, merossDevices, plugIsOn, plugReadings, probePlug, switchPlug } from './server/meross.ts';
import { AUTOMATION_INTERVAL_MS, createAutomation } from './server/maison.ts';
import { RECORD_INTERVAL_MS, RECORD_KEYS, createRecorder, type RecordForce } from './server/recorder.ts';
import { sanitizeArchive, sanitizeRecent } from './src/lib/climate.ts';
import { sanitizePlugLog } from './src/lib/meross.ts';
import { sanitizeMiele } from './src/lib/miele.ts';
import { HueError, discoverBridges, forgetHue, hasHue, hueHome, pairHue, setHueGroup } from './server/hue.ts';
import { isLanAddress } from './src/lib/meross.ts';
import { SwitchbotError, forgetSwitchbot, isValidSwitchbot, readSwitchbot, saveSwitchbot, sensorHumidity, switchbotClimate, switchbotDevices } from './server/switchbot.ts';
import { cleanQuery, QUERY_RULE } from './src/lib/weather.ts';
import { testBuild } from './server/testBuild.ts';
import { LuccaError, MAX_RECEIPT, RECEIPT_TYPES, connectLucca, createLuccaDraft, deleteLuccaAccount, hasLuccaAccount, isValidLogin as isValidLuccaLogin, luccaDrafts, luccaNatures, luccaReceipt, readLucca } from './server/lucca.ts';
import { isValidDraft } from './src/lib/lucca.ts';
import { SETTINGS_NAME as CLOUD_SETTINGS, isValidTarget as isValidCloudTarget, rcloneRemotes, readCloudBackup, uploadBackup, type CloudSettings } from './server/cloudBackup.ts';
import { MAX_PDF as MAX_AMELI_PDF, loadStore as loadAmeliStore, pushDoc as pushAmeliDoc, pushDocs as pushAmeliDocs, pushList as pushAmeliList, pushPayment as pushAmeliPayment, pushRefusal as ameliPushRefusal, scriptTicket as ameliScriptTicket, scriptToken as ameliScriptToken, useTicket as useAmeliTicket, userScript as ameliUserScript } from './server/ameli.ts';
import { MAX_ANSWER as MAX_INTEREPARGNE_ANSWER, push as pushInterepargne, pushRefusal as interepargnePushRefusal, savingsRead as interepargneSavings, scriptToken as interepargneScriptToken, status as interepargneStatus, userScript as interepargneUserScript } from './server/interepargne.ts';

/**
 * Local app server: data in an ENCRYPTED SQLITE DATABASE (server/base.ts)
 * and Kraken private calls signed on the server (server/kraken.ts), for the
 * browser (src/lib/diskStorage.ts, kraken.ts).
 *
 *   GET    /__data                 → { dir, data: { key: raw value }, versions: { key: version }, secrets: { kraken, linky, grdf, …, infoportage } }
 *   PUT    /__data/<key>           → writes the value (body = raw string) → { version }
 *   DELETE /__data/<key>           → deletes the key
 *     (x-budget-version header = version read by the tab, empty when the key is missing:
 *      409 when the data changed elsewhere in the meantime, never silently overwritten)
 *   POST   /__data/import          → writes a batch { data } (migration from the browser)
 *   POST   /__data/documents?nom=vehicules/…|energie/…|swile/… → stores a document (body = bytes) in the encrypted vault
 *   PUT    /__secrets/kraken       → { key, secret, tester? }: tested (Balance) then stored in the keyring
 *   DELETE /__secrets/kraken       → forgets the keys
 *   POST   /__kraken/<Method>      → { params, cles? }: signed private call (Balance, Ledgers)
 *   GET    /__weather/places?q=    → places matching a town name (Open-Meteo geocoding)
 *   GET    /__weather?lat=&lon=     → current weather and the day's range (Open-Meteo, cached 20 min)
 *   GET    /__weather/days?lat=&lon=&start=&end= → { days } daily mean temperatures (Open-Meteo archive + recent days, cached 6 h)
 *   GET    /__tempo?start=&end=   → { days } Tempo colours 1 blue, 2 white, 3 red (api-couleur-tempo.fr, cached by season)
 *   GET    /__weather/week?lat=&lon= → { days: { [day]: { t, rain } } } mean °C and rain of the next 7 days (cached 1 h)
 *   GET    /__dpe?numero=          → { dpe } official DPE of that number (ADEME open data, cached a day), null when unknown
 *   PUT    /__secrets/linky        → { token }: tested (last week of readings) then stored in the keyring → { prm }
 *   DELETE /__secrets/linky        → forgets the token
 *   GET    /__linky/daily?start=&end= → { prm, readings } of the Linky meter (Conso API, end exclusive)
 *   GET    /__linky/curve?start=&end=[&fresh=1] → { prm, days } half-hour load curve (48 W values a day)
 *   PUT    /__secrets/grdf         → { email, password }: tested (sign-in + last week) then stored in the keyring → { pce }
 *   DELETE /__secrets/grdf         → forgets them
 *   GET    /__grdf/daily?start=&end=[&fresh=1] → { pce, readings } of the Gazpar meter (GRDF customer area, end inclusive; fresh skips the 2-hour cache)
 *   PUT    /__secrets/infoportage → { login, password }: tested (sign-in to the portal) then stored in the keyring
 *   DELETE /__secrets/infoportage → forgets them
 *   POST   /__portage/infoportage/test → signs in with the stored account → { ok }
 *   POST   /__portage/infoportage/explore → dev only, when INFOPORTAGE_EXPLORE_DIR is set: saves the portal's pages there → { dir, pages }
 *   GET    /__portage/infoportage/status → { status, documents }: last check of the portal, vault names under portage/
 *   POST   /__portage/infoportage/fetch[?month=AAAA-MM|all] → downloads that pay month's (or every month's) documents missing from the vault now → { status, documents }
 *   GET    /__backup/cloud        → { installed, remotes, settings }: rclone and the chosen cloud folder (#290)
 *   PUT    /__backup/cloud        → { target | null }: the rclone destination (remote:dossier) or none
 *   POST   /__backup/cloud/check  → { content }: the latest encrypted backup read back from the cloud, to test a restore (#295)
 *   POST   /__backup/cloud/upload → body = the passphrase-encrypted backup: copied to the cloud (latest + one per day, 7 kept)
 *   GET    /__pdf-worker.mjs      → pdf.js worker for the app's PDF window (a public library file, local connection only)
 *   GET    /__data/disk           → { free, size } bytes of the disk holding the data folder (#285)
 *   GET    /__data/documents?nom=portage/…|swile/… → a downloaded InfoPortage PDF or a Swile order's PDF from the vault (bytes)
 *   GET    /__data/gift-card?nom=swile/… → { card } code, PIN, expiry and value read from a Swile e-ticket of the vault (null: none written), never stored
 *   PUT    /__secrets/swile       → { email, password, code? }: signs in to Swile, keeps the refresh token only (409 code « mfa »: Swile e-mailed a code)
 *   DELETE /__secrets/swile       → forgets the Swile session
 *   POST   /__portage/swile/fetch[?since=AAAA-MM-JJ] → { wallets, operations } read from Swile now
 *   POST   /__portage/swile/orders → { orders } of the Swile gift shop, their PDFs (when Swile gives them) put in the vault under swile/
 *   PUT    /__secrets/wawashi     → { phone, pin }: signs in to Wawashi, keeps the session token only (about 90 days, never the PIN)
 *   DELETE /__secrets/wawashi     → forgets the Wawashi session
 *   POST   /__portage/wawashi/fetch → { claims, withdrawals } read from Wawashi now (no bank details)
 *   POST   /__envies/push → from the browser extension or the user script only (token x-budget-envies): adds a wish
 *   GET    /__envies/mes-envies.user.js?t= → the Tampermonkey script (one-time ticket from POST /__envies/ticket)
 *   GET    /__envies/list | /__envies/token, POST /__envies/add | update | remove | image → the Envies page (image: { url } of a product, public https only)
 *   GET    /__portage/cra/setup → { available, identity, signature } private defaults of the activity report (#393)
 *   POST   /__portage/cra/pdf → { month, date, data, identity } → the signed report as a PDF (bytes), printed by the local Chrome
 *   GET    /__portage/culture-form/status → { available, canSend } of the private voucher form tool (#391)
 *   POST   /__portage/culture-form/preview → { amount } → { to, subject, body, pdf, thumb } signed form, nothing leaves the machine
 *   POST   /__portage/culture-form/remind → { amount, subject, body } → the follow-up mail, without the form (refused from a test app)
 *   POST   /__portage/culture-form/send → { amount, subject, body } → mails the signed form through Proton Mail Bridge (refused from a test app)
 *   GET    /__portage/savings-form/status → { available, canSend } of the private AXA form 42d tool (#480)
 *   POST   /__portage/savings-form/preview → { amounts, funds, adherent, entry } → { to, subject, body, byHand, pdf, thumb }, nothing leaves the machine
 *   POST   /__portage/savings-form/send → same + { subject, body } → mails the signed form 42d (refused from a test app, once a day)
 *   PUT    /__portage/savings-form/nir → { nir } → { nir: hint } social security number checked and kept in the keyring only (#481); DELETE forgets it
 *   PUT    /__secrets/bank        → { appId, privateKey }: the Enable Banking application, kept in the keyring
 *   DELETE /__secrets/bank        → forgets the application (and closes the bank session)
 *   GET    /__bank/status         → { app, sessions: [{ validUntil, aspsp, accounts }] } (one per bank)
 *   GET    /__bank/banks          → { banks } (France, personal accounts)
 *   GET    /__bank/application    → { name, active, environment, redirectUrls } as Enable Banking sees the application
 *   POST   /__bank/auth           → { aspsp } → { url } of the bank's sign-in page
 *   GET    /__bank/callback       → back from the bank (code, state) → /transactions?banque=ok|erreur|refus (when served over https)
 *   POST   /__bank/finish         → { url } pasted by hand: Enable Banking only accepts https return addresses, which the http dev server cannot open
 *   POST   /__bank/fetch?since=   → { aspsp, accounts, transactions } booked since that day
 *   DELETE /__bank/session?aspsp= → closes one bank's session (all without aspsp)
 *   GET    /__ameli/payments      → { payments, documents, readAt } sent by the ameli browser script (#284), kept in the vault
 *   POST   /__ameli/ticket        → { url }: one-time link installing the Tampermonkey script (bound to this app and its token)
 *   GET    /__ameli/budget-ameli.user.js?t= → the script (page opened by the user; local connection and ticket checked)
 *   POST   /__ameli/push/list | /__ameli/push/payment → from the script only (token x-budget-ameli): a window of the payments list, then each payment's detail and PDF
 *   POST   /__ameli/push/docs | /__ameli/push/doc → from the script only: the monthly statements and certificate found, then each PDF (#287)
 *   GET    /__interepargne/status → { reads }: when the Interépargne browser script sent each answer, and its structure without values (#447)
 *   GET    /__interepargne/savings → { at, data }: the newest savings answer, for the savings card (#448)
 *   POST   /__interepargne/ticket → { url }: one-time link installing the Tampermonkey script
 *   GET    /__interepargne/budget-interepargne.user.js?t= → the script (page opened by the user; local connection and ticket checked)
 *   POST   /__interepargne/push   → from the script only (token x-budget-interepargne): one answer of the site, kept in the vault
 *   PUT    /__secrets/lucca       → { email, password }: signs in to Lucca, keeps the session cookies only (never the password)
 *   DELETE /__secrets/lucca       → forgets the Lucca session
 *   POST   /__portage/lucca/fetch → { claims, items }: the newest expense claims and their lines (#271)
 *   GET    /__portage/lucca/natures → { natures } expense natures of the account
 *   GET    /__portage/lucca/drafts → { drafts } the expense drafts waiting in Lucca (#283)
 *   GET    /__portage/lucca/receipt?id= → the file of a Lucca receipt, fetched with the session, never stored (#282)
 *   POST   /__portage/lucca/draft  → { id }: body = the receipt (PDF, JPEG, PNG), header x-lucca-draft = the details (JSON, base64): an expense DRAFT in Lucca (#280)
 *   GET    /__dev/test-build      → { branch, space, mainChangelog, tickets }: what the test banner shows (#268)
 *   PUT    /__secrets/miele        → { clientId, clientSecret }: Miele developer client stored in the keyring
 *   DELETE /__secrets/miele        → forgets the client and the account tokens
 *   POST   /__miele/login          → { url }: Miele sign-in address (one-time state)
 *   GET    /__miele/callback?code&state → sign-in return (top-level navigation): tokens stored, back to /energie
 *   GET    /__miele/devices        → { devices } appliances with state and EcoFeedback
 *   PUT    /__miele/action         → { id, action: start|stop|pause }
 *   PUT    /__secrets/switchbot    → { token, secret }: tested (device list) then stored in the keyring → { sensors }
 *   DELETE /__secrets/switchbot    → forgets them
 *   GET    /__switchbot/climate    → { sensors, recent, calls } latest reading of each sensor (cached 4½ min) and the last 26 h
 *   PUT    /__secrets/meross       → { email, password, mfaCode? }: signed in, plugs listed, session stored in the keyring → { devices }
 *   DELETE /__secrets/meross       → forgets the account
 *   GET    /__meross/devices[?fresh=1] → { devices } plugs of the account (cloud list, cached an hour)
 *   POST   /__meross/probe         → { ip }: { uuid, type, on } of the plug answering there (local HTTP)
 *   POST   /__meross/plugs         → { plugs: [{ uuid, ip, channel }] }: { readings } state, W, daily Wh
 *   PUT    /__meross/toggle        → { uuid, ip, channel, on }: switches the plug (logged as a manual switch)
 *   GET    /__hue/discover         → { bridges: [{ id, ip, name }] } bridges the official discovery service sees here
 *   PUT    /__secrets/hue          → { ip }: pairs (link button pressed), key and certificate fingerprint kept in the keyring
 *   DELETE /__secrets/hue          → forgets the bridge
 *   GET    /__hue/home             → { rooms, homeGroupId, sensors } lights per room and the motion sensors' °C
 *   PUT    /__hue/group            → { id, on?, brightness? }: switches or dims a room (or the whole home)
 *   GET    /__maison/automation    → { log, status } switches of the dehumidifier rules and what the last pass saw
 *   POST   /__maison/run           → runs the rules now (after the app saved them) → { log, status }
 *
 * While the server runs, the dehumidifier rules are applied every minute (server/maison.ts).
 *
 * Access: local app only (server/acces.ts). The Kraken secret key never goes
 * back to the browser. Database unavailable (locked keyring, missing key…)
 * → 503 with the reason: the app shows it instead of falling back to the
 * browser.
 */

const MAX_BODY = 60 * 1024 * 1024;
const MAX_JSON = 64 * 1024;
const MAX_DOCUMENT = 30 * 1024 * 1024;

function readBody(req: IncomingMessage, max = MAX_BODY): Promise<string> {
	return readBytes(req, max).then((b) => b.toString('utf8'));
}

function readBytes(req: IncomingMessage, max = MAX_BODY): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => {
			size += c.length;
			if (size > max) {
				reject(new Error('corps trop volumineux'));
				req.destroy();
				return;
			}
			chunks.push(c);
		});
		req.on('end', () => resolve(Buffer.concat(chunks)));
		req.on('error', reject);
	});
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
	const v: unknown = JSON.parse((await readBody(req, MAX_JSON)) || '{}');
	return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

function send(res: ServerResponse, status: number, body: unknown): void {
	res.statusCode = status;
	res.setHeader('content-type', 'application/json; charset=utf-8');
	res.setHeader('cache-control', 'no-store');
	res.end(JSON.stringify(body));
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The InfoPortage check runs every 30 minutes inside its window (#244). */
const INFOPORTAGE_INTERVAL_MS = 30 * 60_000;

/**
 * Vite plugin: routes on both the dev and the preview server.
 * - The database is opened once, when the server starts listening (after a
 *   Vite restart, the old instance has closed its connection by then); a
 *   failed opening is retried on the next request (keyring unlocked meanwhile…).
 * - Kraken routes keep the secret key on the server: only the result goes back.
 *   A keyring that is temporarily unavailable reads as « not configured ».
 * - Vehicle documents imported in the app (purchase order, invoice) are stored
 *   encrypted in the vault.
 */
export function dataPlugin(dir: string, label = dir): Plugin {
	const displayPath = join(label, DATA_STORE_FILE);
	let store: DataStore | null = null;
	let opening: Promise<DataStore> | null = null;
	let logger: Logger | null = null;
	const automation = createAutomation({
		read: (key) => store?.lire(key) ?? null,
		write: (key, value) => void store?.ecrire(key, value),
		humidity: (sensorId, now) => sensorHumidity(sensorId, now),
		plugOn: (plug) => plugIsOn(plug),
		setPlug: (plug, on) => switchPlug(plug, on)
	});
	let automationTimer: ReturnType<typeof setInterval> | null = null;
	const recorder = createRecorder({
		read: (key) => store?.lire(key) ?? null,
		write: (key, value) => void store?.ecrire(key, value),
		plugs: async (targets, now) => ((await hasMeross()) ? plugReadings(targets, now) : null),
		switchbot: async (now) => ((await readSwitchbot()) ? switchbotClimate(now) : null),
		hue: async () => ((await hasHue()) ? (await hueHome()).sensors : null),
		miele: async () => ((await hasMieleAccount()) ? mieleDevices() : null)
	});
	let recorderTimer: ReturnType<typeof setInterval> | null = null;
	let infoPortageTimer: ReturnType<typeof setInterval> | null = null;
	/** Last pass on the InfoPortage portal (#244), shown in the Portage tab. */
	let infoPortageStatus: { checkedAt: string | null; month: string | null; listed: DocKind[]; downloaded: string[]; missing: DocKind[]; error: string; code: string; running: boolean } = { checkedAt: null, month: null, listed: [], downloaded: [], missing: [], error: '', code: '', running: false };
	/**
	 * One pass on the portal for a pay month: the given one, else the month of the check window
	 * (last day of a month to the 5th), else (asked by hand) the previous month. The automatic pass
	 * skips a month whose three documents are already in the vault, and anything outside the window.
	 */
	const runInfoPortage = async (month: string | null, auto: boolean): Promise<void> => {
		if (infoPortageStatus.running || infoPortagePending) return;
		infoPortagePending = true;
		try {
			await runInfoPortageNow(month, auto);
		} catch (e) {
			infoPortageStatus = { ...infoPortageStatus, checkedAt: new Date().toISOString(), error: message(e), code: 'down', running: false };
			logger?.warn(`  ✗  InfoPortage : ${message(e)}`);
		} finally {
			infoPortagePending = false;
			if (infoPortageStatus.running) infoPortageStatus = { ...infoPortageStatus, running: false };
		}
	};
	let infoPortagePending = false;
	const runInfoPortageNow = async (month: string | null, auto: boolean): Promise<void> => {
		const today = todayIso();
		const previous = (() => {
			const [y, m] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
			return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
		})();
		const target = month ?? fetchWindowMonth(today) ?? (auto ? null : previous);
		if (!target) return;
		let c: Awaited<ReturnType<typeof readInfoPortageCredentials>>;
		try {
			c = await readInfoPortageCredentials();
		} catch (e) {
			infoPortageStatus = { ...infoPortageStatus, checkedAt: new Date().toISOString(), month: target, error: message(e), code: 'keyring' };
			return;
		}
		if (!c) return;
		const b = await getStore();
		const names = () => b.listerDocuments('portage/');
		if (target === 'all') {
			infoPortageStatus = { ...infoPortageStatus, running: true };
			try {
				const r = await fetchAllMonths(c, { has: (n) => names().includes(n), put: (n, bytes) => b.ajouterDocument(n, bytes) });
				infoPortageStatus = { checkedAt: new Date().toISOString(), month: r.months[0] ?? previous, listed: [], downloaded: r.downloaded, missing: [], error: '', code: '', running: false };
				logger?.info(`  ➜  InfoPortage : historique complet, ${r.downloaded.length} document(s) ajouté(s) sur ${r.months.length} mois.`);
			} catch (e) {
				infoPortageStatus = { ...infoPortageStatus, checkedAt: new Date().toISOString(), error: message(e), code: e instanceof InfoPortageError ? e.code : 'down', running: false };
				logger?.warn(`  ✗  InfoPortage : ${message(e)}`);
			}
			return;
		}
		if (auto && missingKinds(names(), target).length === 0) return;
		infoPortageStatus = { ...infoPortageStatus, running: true };
		try {
			const r = await fetchMonth(c, target, { has: (n) => names().includes(n), put: (n, bytes) => b.ajouterDocument(n, bytes) }, names);
			infoPortageStatus = { checkedAt: new Date().toISOString(), month: r.month, listed: r.listed, downloaded: r.downloaded, missing: r.missing, error: '', code: '', running: false };
			if (r.downloaded.length) logger?.info(`  ➜  InfoPortage : ${r.downloaded.length} document(s) de ${r.month} rangé(s) dans le coffre.`);
		} catch (e) {
			infoPortageStatus = { ...infoPortageStatus, checkedAt: new Date().toISOString(), month: target, error: message(e), code: e instanceof InfoPortageError ? e.code : 'down', running: false };
			logger?.warn(`  ✗  InfoPortage : ${message(e)}`);
		}
	};
	const runRecorder = async (force: RecordForce = false) => {
		try {
			await getStore();
			await recorder.run(Date.now(), force);
		} catch (e) {
			logger?.warn(`  ✗  Relevés Maison : ${message(e)}`);
		}
	};
	/** What the recorder keeps, read back from the store once per pass, with its last readings (`miele`: that part only). */
	let kept: { pass: number; home: Record<string, unknown>; miele: unknown } | null = null;
	const records = (only: 'miele' | null) => {
		const json = (key: string): unknown => {
			try {
				const raw = store?.lire(key) ?? null;
				return raw === null ? null : JSON.parse(raw);
			} catch {
				return null;
			}
		};
		const snap = recorder.snapshot();
		if (kept?.pass !== snap.pass) kept = { pass: snap.pass, home: { plugLog: sanitizePlugLog(json(RECORD_KEYS.plugs)), recent: sanitizeRecent(json(RECORD_KEYS.recent)), archive: sanitizeArchive(json(RECORD_KEYS.archive)) }, miele: sanitizeMiele(json(RECORD_KEYS.miele)) };
		return only === 'miele' ? { ...snap, miele: kept.miele } : { ...snap, ...kept.home, miele: kept.miele };
	};
	const runAutomation = async () => {
		try {
			await getStore();
			await automation.run();
		} catch (e) {
			logger?.warn(`  ✗  Automatisation Maison : ${message(e)}`);
		}
	};

	const getStore = (): Promise<DataStore> => {
		opening ??= openDataStore(dir).then(
			(b) => {
				store = b;
				logger?.info(`  ➜  Données : ${displayPath} (SQLCipher + AES-256-GCM, clé dans le trousseau)`);
				if (b.fichiersChiffres) logger?.info(`  ➜  ${b.fichiersChiffres} fichier(s) de base chiffré(s) en entier (SQLCipher).`);
				if (b.migration) {
					logger?.info(`  ➜  ${b.migration.cles} clés importées depuis les fichiers JSON, vérifiées et archivées dans la base.`);
					logger?.warn(`  ➜  Copie en clair déplacée dans ${b.migration.dossier} : supprime-la après vérification.`);
				}
				return b;
			},
			(e: unknown) => {
				opening = null;
				logger?.error(`  ✗  Base de données inaccessible : ${message(e)}`);
				throw e;
			}
		);
		return opening;
	};

	async function kraken(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		if (path === '/__secrets/kraken') {
			if (req.method === 'DELETE') {
				await deleteKrakenKeys();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const body = await readJson(req);
			const keys = { key: String(body.key ?? '').trim(), secret: String(body.secret ?? '').trim() };
			if (!areValidKeys(keys)) return send(res, 400, { error: ['Clés au mauvais format (attendu : clé et secret base64 de Kraken).'] });
			let result: unknown = null;
			if (body.tester !== false) {
				const r = await privateCall('Balance', {}, keys);
				if (r.error.length) return send(res, 400, { error: r.error });
				result = r.result;
			}
			await saveKrakenKeys(keys);
			return send(res, 200, { ok: true, result });
		}
		const method = path.slice('/__kraken/'.length);
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		const body = await readJson(req);
		const keys = body.cles === undefined ? await readKrakenKeys() : areValidKeys(body.cles) ? body.cles : null;
		if (!keys) return send(res, 200, { error: [body.cles === undefined ? 'no-keys' : 'Clés au mauvais format.'] });
		try {
			return send(res, 200, await privateCall(method, body.params, keys));
		} catch (e) {
			return send(res, 502, { error: [message(e)] });
		}
	}

	/** Tempo day colours, for the best offer of the Énergie page. */
	async function tempo(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
		if (path !== '/__tempo') return send(res, 404, { error: ['route inconnue'] });
		const r = cleanTempoRange(params.get('start'), params.get('end'));
		if (!r) return send(res, 400, { error: ['Jours attendus (AAAA-MM-JJ, deux ans au plus).'] });
		try {
			return send(res, 200, { days: await tempoColours(r.start, r.end) });
		} catch (e) {
			return send(res, 502, { error: [message(e)] });
		}
	}

	/** Weather routes: the server is the only one to call Open-Meteo, for the place chosen in Réglages. */
	async function lucca(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		const failure = (e: unknown) => {
			if (!(e instanceof LuccaError)) return send(res, 502, { error: [message(e)], code: 'down' });
			const status = { credentials: 401, expired: 401, changed: 502, down: 503 }[e.code];
			return send(res, status, { error: [e.message], code: e.code === 'expired' ? 'no-credentials' : e.code });
		};
		if (path === '/__secrets/lucca') {
			if (req.method === 'DELETE') {
				await deleteLuccaAccount();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const body = await readJson(req);
			const c = { email: String(body.email ?? '').trim(), password: String(body.password ?? '') };
			if (!isValidLuccaLogin(c)) return send(res, 400, { error: ['E-mail et mot de passe Lucca attendus.'] });
			try {
				await connectLucca(c);
			} catch (e) {
				return failure(e);
			}
			return send(res, 200, { ok: true });
		}
		if (path === '/__portage/lucca/natures') {
			if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
			try {
				return send(res, 200, { natures: await luccaNatures() });
			} catch (e) {
				return failure(e);
			}
		}
		if (path === '/__portage/lucca/drafts') {
			if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
			try {
				return send(res, 200, { drafts: await luccaDrafts() });
			} catch (e) {
				return failure(e);
			}
		}
		if (path === '/__portage/lucca/receipt') {
			if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
			try {
				const file = await luccaReceipt(params.get('id') ?? '');
				res.statusCode = 200;
				res.setHeader('content-type', file.type);
				res.setHeader('cache-control', 'no-store');
				res.end(file.bytes);
				return;
			} catch (e) {
				return failure(e);
			}
		}
		if (path === '/__portage/lucca/draft') {
			if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
			const type = String(req.headers['content-type'] ?? '').split(';')[0]!.trim();
			if (!(RECEIPT_TYPES as readonly string[]).includes(type)) return send(res, 400, { error: ['Justificatif attendu : PDF, JPEG ou PNG.'] });
			let draft: unknown = null;
			try {
				draft = JSON.parse(Buffer.from(String(req.headers['x-lucca-draft'] ?? ''), 'base64').toString('utf8'));
			} catch {
				draft = null;
			}
			if (!isValidDraft(draft)) return send(res, 400, { error: ['Détails de la dépense incomplets.'] });
			const bytes = await readBytes(req, MAX_RECEIPT);
			if (!bytes.length) return send(res, 400, { error: ['Justificatif vide.'] });
			const ext = type === 'application/pdf' ? 'pdf' : type === 'image/png' ? 'png' : 'jpg';
			try {
				return send(res, 200, await createLuccaDraft(draft, { bytes, name: `justificatif-${draft.date}.${ext}`, type: type as (typeof RECEIPT_TYPES)[number] }));
			} catch (e) {
				return failure(e);
			}
		}
		if (path !== '/__portage/lucca/fetch') return send(res, 404, { error: ['route inconnue'] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		try {
			return send(res, 200, await readLucca());
		} catch (e) {
			return failure(e);
		}
	}

	/** ameli routes (#284) used by the app: the payments the browser script sent, the install link of the script. */
	async function ameli(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const b = await getStore();
		if (path === '/__ameli/payments' && req.method === 'GET') return send(res, 200, loadAmeliStore({ read: (n) => b.lireDocument(n), write: () => undefined }));
		if (path === '/__ameli/ticket' && req.method === 'POST') {
			await ameliScriptToken();
			return send(res, 200, { url: `/__ameli/budget-ameli.user.js?t=${ameliScriptTicket()}` });
		}
		return send(res, 404, { error: ['route inconnue'] });
	}

	/** Interépargne routes (#447) used by the app: what the browser script sent, the install link of the script. */
	async function interepargne(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const b = await getStore();
		if (path === '/__interepargne/status' && req.method === 'GET') return send(res, 200, interepargneStatus({ read: (n) => b.lireDocument(n), write: () => undefined }));
		if (path === '/__interepargne/savings' && req.method === 'GET') return send(res, 200, interepargneSavings({ read: (n) => b.lireDocument(n), write: () => undefined }));
		if (path === '/__interepargne/ticket' && req.method === 'POST') {
			await interepargneScriptToken();
			return send(res, 200, { url: `/__interepargne/budget-interepargne.user.js?t=${ameliScriptTicket()}` });
		}
		return send(res, 404, { error: ['route inconnue'] });
	}

	/** Routes of the Interépargne browser script: its own access check (token), outside the app's. */
	async function interepargneScript(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		if (path === '/__interepargne/budget-interepargne.user.js') {
			const refusal = navigationRefusal(req);
			if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
			if (!useAmeliTicket(params.get('t') ?? '')) return send(res, 403, { error: 'lien d’installation expiré : reprends-le depuis la page Patrimoine' });
			res.statusCode = 200;
			res.setHeader('content-type', 'text/javascript; charset=utf-8');
			res.setHeader('cache-control', 'no-store');
			res.end(interepargneUserScript(appOrigin(req), await interepargneScriptToken()));
			return;
		}
		const refusal = await interepargnePushRefusal(req);
		if (refusal) return send(res, 403, { error: [refusal] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		const b = await getStore();
		const vault = { read: (n: string) => b.lireDocument(n), write: (n: string, bytes: Uint8Array) => b.ajouterDocument(n, Buffer.from(bytes)) };
		try {
			const body = JSON.parse((await readBytes(req, MAX_INTEREPARGNE_ANSWER + 100_000)).toString('utf8') || '{}') as Record<string, unknown>;
			return send(res, 200, pushInterepargne(vault, body));
		} catch (e) {
			return send(res, 400, { error: [message(e)] });
		}
	}

	/** Routes of the ameli browser script: its own access check (token), outside the app's. */
	async function ameliScript(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		if (path === '/__ameli/budget-ameli.user.js') {
			const refusal = navigationRefusal(req);
			if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
			if (!useAmeliTicket(params.get('t') ?? '')) return send(res, 403, { error: 'lien d’installation expiré : reprends-le depuis la page Santé' });
			res.statusCode = 200;
			res.setHeader('content-type', 'text/javascript; charset=utf-8');
			res.setHeader('cache-control', 'no-store');
			res.end(ameliUserScript(appOrigin(req), await ameliScriptToken()));
			return;
		}
		const refusal = await ameliPushRefusal(req);
		if (refusal) return send(res, 403, { error: [refusal] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		const b = await getStore();
		const vault = { read: (n: string) => b.lireDocument(n), write: (n: string, bytes: Uint8Array) => b.ajouterDocument(n, Buffer.from(bytes)) };
		try {
			const body = JSON.parse((await readBytes(req, Math.ceil((MAX_AMELI_PDF * 4) / 3) + 1_000_000)).toString('utf8') || '{}') as Record<string, unknown>;
			if (path === '/__ameli/push/list') return send(res, 200, pushAmeliList(vault, body));
			if (path === '/__ameli/push/payment') return send(res, 200, pushAmeliPayment(vault, body));
			if (path === '/__ameli/push/docs') return send(res, 200, pushAmeliDocs(vault, body));
			if (path === '/__ameli/push/doc') return send(res, 200, pushAmeliDoc(vault, body));
		} catch (e) {
			return send(res, 400, { error: [message(e)] });
		}
		return send(res, 404, { error: ['route inconnue'] });
	}

	/** Cloud copy of the encrypted backup through rclone (#290); settings kept in the vault. */
	async function cloudBackup(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const b = await getStore();
		const load = (): CloudSettings => {
			try {
				const raw = b.lireDocument(CLOUD_SETTINGS);
				return raw ? (JSON.parse(Buffer.from(raw).toString('utf8')) as CloudSettings) : {};
			} catch {
				return {};
			}
		};
		const save = (v: CloudSettings) => b.ajouterDocument(CLOUD_SETTINGS, Buffer.from(JSON.stringify(v), 'utf8'));
		if (path === '/__backup/cloud' && req.method === 'GET') return send(res, 200, { ...(await rcloneRemotes()), settings: load() });
		if (path === '/__backup/cloud' && req.method === 'PUT') {
			const body = await readJson(req);
			if (body.target === null) {
				save({});
				return send(res, 200, { settings: {} });
			}
			const { remotes } = await rcloneRemotes();
			if (!isValidCloudTarget(body.target) || !remotes.some((r) => String(body.target).startsWith(r))) return send(res, 400, { error: ['Destination attendue : un remote rclone configuré, suivi d’un dossier (ex. gdrive:Budget).'] });
			const settings = { target: body.target };
			save(settings);
			return send(res, 200, { settings });
		}
		if (path === '/__backup/cloud/check' && req.method === 'POST') {
			const settings = load();
			if (!settings.target) return send(res, 409, { error: ['Aucune destination cloud choisie.'] });
			try {
				return send(res, 200, { content: await readCloudBackup(settings.target) });
			} catch (e) {
				return send(res, 502, { error: [message(e)] });
			}
		}
		if (path === '/__backup/cloud/upload' && req.method === 'POST') {
			const settings = load();
			if (!settings.target) return send(res, 409, { error: ['Aucune destination cloud choisie.'] });
			const content = (await readBytes(req, 200 * 1024 * 1024)).toString('utf8');
			try {
				await uploadBackup(settings.target, content, todayIso());
				const now = load();
				if (now.target !== settings.target) return send(res, 200, { settings: now });
				const next = { target: settings.target, lastAt: new Date().toISOString() };
				save(next);
				return send(res, 200, { settings: next });
			} catch (e) {
				const now = load();
				if (now.target === settings.target) save({ ...now, lastError: message(e) });
				return send(res, 502, { error: [message(e)] });
			}
		}
		return send(res, 404, { error: ['route inconnue'] });
	}

	async function devBuild(req: IncomingMessage, res: ServerResponse): Promise<void> {
		if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
		return send(res, 200, await testBuild());
	}

	async function weather(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
		try {
			if (path === '/__weather/places') {
				const q = cleanQuery(params.get('q'));
				if (!q) return send(res, 400, { error: [QUERY_RULE] });
				return send(res, 200, { places: await searchPlaces(q) });
			}
			if (path === '/__weather/days') {
				const c = cleanCoordinates(params.get('lat'), params.get('lon'));
				const r = cleanDayRange(params.get('start'), params.get('end'));
				if (!c || !r) return send(res, 400, { error: ['Coordonnées et jours attendus (AAAA-MM-JJ, trois ans et demi au plus).'] });
				return send(res, 200, { days: await dailyTemperatures(c.lat, c.lon, r.start, r.end) });
			}
			if (path === '/__weather/week') {
				const c = cleanCoordinates(params.get('lat'), params.get('lon'));
				if (!c) return send(res, 400, { error: ['Coordonnées attendues.'] });
				return send(res, 200, { days: await weekForecast(c.lat, c.lon) });
			}
			if (path === '/__weather') {
				const c = cleanCoordinates(params.get('lat'), params.get('lon'));
				if (!c) return send(res, 400, { error: ['Coordonnées attendues.'] });
				return send(res, 200, { weather: await weatherAt(c.lat, c.lon) });
			}
			return send(res, 404, { error: ['route inconnue'] });
		} catch (e) {
			return send(res, 502, { error: [message(e)] });
		}
	}

	/** DPE route: only the DPE number goes to the ADEME open data. */
	async function dpe(req: IncomingMessage, res: ServerResponse, _path: string, params: URLSearchParams): Promise<void> {
		if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
		const number = cleanDpeNumber(params.get('numero'));
		if (!number) return send(res, 400, { error: ['Numéro de DPE attendu (13 caractères).'] });
		try {
			return send(res, 200, { dpe: await lookupDpe(number) });
		} catch (e) {
			return send(res, 502, { error: [message(e)] });
		}
	}

	/** Linky routes: the Conso API token stays on the server, only the readings go back. */
	async function linky(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof ConsoError ? send(res, e.code === 'token' ? 401 : e.code === 'enedis' ? 503 : 400, { error: [e.message], code: e.code }) : send(res, 502, { error: [message(e)], code: 'network' });
		const today = todayIso();
		if (path === '/__secrets/linky') {
			if (req.method === 'DELETE') {
				await deleteLinkyToken();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const token = String((await readJson(req)).token ?? '').trim();
			const prm = token.length <= 4096 ? prmsOfToken(token)[0] : undefined;
			if (!prm) return send(res, 400, { error: ['Ce n’est pas un jeton Conso API (trois parties séparées par des points, donné à la fin de l’accord sur conso.boris.sh).'] });
			try {
				await dailyConsumption(token, addDays(today, -7), today, true);
			} catch (e) {
				return failure(e);
			}
			try {
				await saveLinkyToken(token);
			} catch (e) {
				return send(res, 500, { error: [message(e)], code: 'keyring' });
			}
			return send(res, 200, { ok: true, prm });
		}
		if (path !== '/__linky/daily' && path !== '/__linky/curve') return send(res, 404, { error: ['route inconnue'] });
		if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
		const range = validRange(params.get('start'), params.get('end'));
		if (!range) return send(res, 400, { error: ['Période attendue : start et end (AAAA-MM-JJ, fin exclue, trois ans au plus).'] });
		const token = await readLinkyToken();
		if (!token) return send(res, 401, { error: ['Aucun jeton Conso API enregistré.'], code: 'no-token' });
		try {
			if (path === '/__linky/curve') {
				if (daysBetween(range.start, range.end) > CURVE_KEEP_DAYS) return send(res, 400, { error: [`Courbe de charge : ${CURVE_KEEP_DAYS} jours au plus par demande.`] });
				return send(res, 200, await loadCurve(token, range.start, range.end, params.get('fresh') === '1'));
			}
			return send(res, 200, await dailyConsumption(token, range.start, range.end));
		} catch (e) {
			return failure(e);
		}
	}

	/** Gazpar routes: the GRDF password stays on the server, only the readings go back. */
	async function grdf(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof GrdfError ? send(res, e.code === 'credentials' ? 401 : e.code === 'down' ? 503 : 502, { error: [e.message], code: e.code }) : send(res, 502, { error: [message(e)], code: 'down' });
		const today = todayIso();
		if (path === '/__secrets/grdf') {
			if (req.method === 'DELETE') {
				clearGrdfCache();
				await deleteGrdfCredentials();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const body = await readJson(req);
			const c = { email: String(body.email ?? '').trim(), password: String(body.password ?? '') };
			if (!areValidCredentials(c)) return send(res, 400, { error: ['E-mail et mot de passe de monespace.grdf.fr attendus.'] });
			let pce: string;
			try {
				pce = (await grdfDaily(c, addDays(today, -7), addDays(today, -1), Date.now(), true)).pce;
			} catch (e) {
				return failure(e);
			}
			try {
				await saveGrdfCredentials(c);
			} catch (e) {
				return send(res, 500, { error: [message(e)], code: 'keyring' });
			}
			return send(res, 200, { ok: true, pce });
		}
		if (path !== '/__grdf/daily') return send(res, 404, { error: ['route inconnue'] });
		if (req.method !== 'GET') return send(res, 405, { error: ['méthode non gérée'] });
		const range = validGasRange(params.get('start'), params.get('end'));
		if (!range) return send(res, 400, { error: ['Période attendue : start et end (AAAA-MM-JJ, fin incluse, trois ans au plus).'] });
		const c = await readGrdfCredentials();
		if (!c) return send(res, 401, { error: ['Aucun compte GRDF enregistré.'], code: 'no-credentials' });
		try {
			return send(res, 200, await grdfDaily(c, range.start, range.end, Date.now(), params.get('fresh') === '1'));
		} catch (e) {
			return failure(e);
		}
	}

	/** Miele routes: developer client, sign-in, appliances and actions (secrets stay in the keyring). */
	async function miele(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof MieleError ? send(res, e.code === 'no-client' || e.code === 'no-account' || e.code === 'auth' ? 401 : e.code === 'request' ? 400 : 503, { error: [e.message], code: e.code }) : send(res, 502, { error: [message(e)], code: 'down' });
		try {
			if (path === '/__secrets/miele') {
				if (req.method === 'DELETE') {
					await forgetMiele();
					return send(res, 200, { ok: true });
				}
				if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
				const body = await readJson(req);
				const c = { clientId: String(body.clientId ?? '').trim(), clientSecret: String(body.clientSecret ?? '').trim() };
				if (!isValidClient(c)) return send(res, 400, { error: ['Identifiant (Client ID) et secret (Client Secret) de developer.miele.com attendus.'] });
				await saveMieleClient(c);
				return send(res, 200, { ok: true });
			}
			if (path === '/__miele/login' && req.method === 'POST') return send(res, 200, { url: await mieleLoginUrl(`http://${req.headers.host}/__miele/callback`) });
			if (path === '/__miele/devices' && req.method === 'GET') return send(res, 200, { devices: await mieleDevices() });
			if (path === '/__miele/action' && req.method === 'PUT') {
				const body = await readJson(req);
				await mieleAction(String(body.id ?? ''), String(body.action ?? '') as MieleAction);
				return send(res, 200, { ok: true });
			}
			return send(res, 404, { error: ['route inconnue'] });
		} catch (e) {
			return failure(e);
		}
	}

	/** SwitchBot routes: token and secret stay in the keyring, only the readings go back. */
	async function switchbot(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof SwitchbotError ? send(res, e.code === 'no-credentials' || e.code === 'auth' ? 401 : e.code === 'quota' ? 429 : 503, { error: [e.message], code: e.code }) : send(res, 502, { error: [message(e)], code: 'down' });
		try {
			if (path === '/__secrets/switchbot') {
				if (req.method === 'DELETE') {
					await forgetSwitchbot();
					return send(res, 200, { ok: true });
				}
				if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
				const body = await readJson(req);
				const c = { token: String(body.token ?? '').trim(), secret: String(body.secret ?? '').trim() };
				if (!isValidSwitchbot(c)) return send(res, 400, { error: ['Jeton et clé secrète de l’app SwitchBot attendus (Profil › Préférences › Options développeur).'] });
				const sensors = await switchbotDevices(c, true);
				try {
					await saveSwitchbot(c);
				} catch (e) {
					return send(res, 500, { error: [message(e)], code: 'keyring' });
				}
				return send(res, 200, { ok: true, sensors: sensors.length });
			}
			if (path === '/__switchbot/climate' && req.method === 'GET') return send(res, 200, await switchbotClimate());
			return send(res, 404, { error: ['route inconnue'] });
		} catch (e) {
			return failure(e);
		}
	}

	/** Philips Hue routes: the bridge's key stays in the keyring, only rooms and readings go back. */
	async function hue(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof HueError
				? send(res, e.code === 'no-bridge' || e.code === 'refused' || e.code === 'certificate' ? 401 : e.code === 'link' ? 428 : e.code === 'request' ? 400 : 503, { error: [e.message], code: e.code })
				: send(res, 502, { error: [message(e)], code: 'down' });
		try {
			if (path === '/__secrets/hue') {
				if (req.method === 'DELETE') {
					await forgetHue();
					return send(res, 200, { ok: true });
				}
				if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
				const ip = String((await readJson(req)).ip ?? '').trim();
				if (!isLanAddress(ip)) return send(res, 400, { error: ['Adresse IP du pont attendue (192.168…, 10…, 172.16–31…).'] });
				await pairHue(ip);
				return send(res, 200, { ok: true });
			}
			if (path === '/__hue/discover' && req.method === 'GET') return send(res, 200, { bridges: await discoverBridges() });
			if (path === '/__hue/home' && req.method === 'GET') return send(res, 200, await hueHome());
			if (path === '/__hue/group' && req.method === 'PUT') {
				const body = await readJson(req);
				await setHueGroup(String(body.id ?? ''), { on: typeof body.on === 'boolean' ? body.on : undefined, brightness: typeof body.brightness === 'number' ? body.brightness : undefined });
				return send(res, 200, { ok: true });
			}
			return send(res, 404, { error: ['route inconnue'] });
		} catch (e) {
			return failure(e);
		}
	}

	/** Meross routes: e-mail, password hash and plug key stay in the keyring; plugs are driven on the LAN. */
	async function meross(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof MerossError
				? send(res, e.code === 'no-account' || e.code === 'credentials' || e.code === 'mfa' ? 401 : e.code === 'request' ? 400 : e.code === 'plug' || e.code === 'refused' ? 504 : 503, { error: [e.message], code: e.code })
				: send(res, 502, { error: [message(e)], code: 'down' });
		try {
			if (path === '/__secrets/meross') {
				if (req.method === 'DELETE') {
					await forgetMeross();
					return send(res, 200, { ok: true });
				}
				if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
				const body = await readJson(req);
				const email = String(body.email ?? '').trim();
				const password = String(body.password ?? '');
				const mfa = String(body.mfaCode ?? '').trim();
				if (!/^[^\s@]{1,64}@[^\s@]{1,190}$/.test(email) || !password || password.length > 200 || (mfa && !/^\d{6}$/.test(mfa))) return send(res, 400, { error: ['E-mail et mot de passe du compte Meross attendus.'] });
				return send(res, 200, { ok: true, devices: await connectMeross(email, password, mfa || undefined) });
			}
			if (path === '/__meross/devices' && req.method === 'GET') return send(res, 200, { devices: await merossDevices(params.get('fresh') === '1') });
			if (path === '/__meross/probe' && req.method === 'POST') {
				const ip = String((await readJson(req)).ip ?? '').trim();
				if (!isLanAddress(ip)) return send(res, 400, { error: ['Adresse IP du réseau local attendue (192.168…, 10…, 172.16–31…).'] });
				return send(res, 200, await probePlug(ip));
			}
			if (path === '/__meross/plugs' && req.method === 'POST') {
				const list = (await readJson(req)).plugs;
				const targets = (Array.isArray(list) ? list : []).map(cleanTarget).filter((t) => t !== null).slice(0, 20);
				return send(res, 200, { readings: await plugReadings(targets) });
			}
			if (path === '/__meross/toggle' && req.method === 'PUT') {
				const body = await readJson(req);
				const target = cleanTarget(body);
				if (!target || typeof body.on !== 'boolean') return send(res, 400, { error: ['Prise et état attendus.'] });
				await getStore();
				await automation.switchByHand(target, body.on);
				return send(res, 200, { ok: true, on: body.on });
			}
			return send(res, 404, { error: ['route inconnue'] });
		} catch (e) {
			return failure(e);
		}
	}

	/** Dehumidifier automation: its log and last pass, or a pass right now. */
	async function house(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		await getStore();
		if (path === '/__maison/automation' && req.method === 'GET') return send(res, 200, automation.snapshot());
		const only = params.get('only') === 'miele' ? 'miele' : null;
		if (path === '/__maison/records' && req.method === 'GET') return send(res, 200, records(only));
		if (path === '/__maison/records' && req.method === 'POST') {
			await runRecorder(only ?? true);
			return send(res, 200, records(only));
		}
		if (path === '/__maison/run' && req.method === 'POST') {
			await automation.run();
			return send(res, 200, automation.snapshot());
		}
		return send(res, 404, { error: ['route inconnue'] });
	}

	/** Return of the Miele sign-in: a browser navigation, so no app header; the one-time state stands for it. */
	async function mieleCallback(res: ServerResponse, params: URLSearchParams): Promise<void> {
		const back = (status: string) => {
			res.statusCode = 302;
			res.setHeader('location', `/energie?miele=${status}`);
			res.setHeader('cache-control', 'no-store');
			res.end();
		};
		const code = params.get('code');
		const state = params.get('state');
		if (!code || !state) return back(params.get('error') === 'access_denied' ? 'refus' : 'erreur');
		try {
			await finishMieleLogin(state, code);
			return back('ok');
		} catch (e) {
			logger?.warn(`  ✗  Connexion Miele : ${message(e)}`);
			return back('erreur');
		}
	}

	/** Swile routes (#258): the password goes to Swile once and is never stored; only the refresh token is kept, in the keyring. */
	async function swile(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const failure = (e: unknown) => {
			if (!(e instanceof SwileError)) return send(res, 502, { error: [message(e)], code: 'down' });
			const status = { credentials: 401, mfa: 409, code: 400, expired: 401, changed: 502, down: 503 }[e.code];
			return send(res, status, { error: [e.message], code: e.code === 'expired' ? 'no-credentials' : e.code, ...(e.recipient ? { recipient: e.recipient } : {}) });
		};
		if (path === '/__secrets/swile') {
			if (req.method === 'DELETE') {
				await deleteSwileAccount();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const body = await readJson(req);
			const c = { email: String(body.email ?? '').trim(), password: String(body.password ?? ''), ...(typeof body.code === 'string' && body.code.trim() ? { code: body.code.trim() } : {}) };
			if (!isValidSwileLogin(c)) return send(res, 400, { error: ['Adresse e-mail et mot de passe Swile attendus (code à 6 chiffres si Swile en a envoyé un).'] });
			try {
				await connectSwile(c);
			} catch (e) {
				return failure(e);
			}
			return send(res, 200, { ok: true });
		}
		if (path === '/__portage/swile/orders') {
			if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
			const b = await getStore();
			const names = () => b.listerDocuments('swile/');
			try {
				return send(res, 200, { orders: await readSwileOrders({ has: (n) => names().includes(n), put: (n, bytes) => b.ajouterDocument(n, bytes) }) });
			} catch (e) {
				return failure(e);
			}
		}
		if (path !== '/__portage/swile/fetch') return send(res, 404, { error: ['route inconnue'] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		const since = new URL(req.url ?? '', 'http://localhost').searchParams.get('since');
		if (since !== null && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return send(res, 400, { error: ['Jour attendu : AAAA-MM-JJ.'] });
		try {
			return send(res, 200, await readSwile(since ?? undefined));
		} catch (e) {
			return failure(e);
		}
	}

	/** Wawashi routes (#264): the PIN goes to Wawashi once and is never stored; only the session token is kept, in the keyring. */
	async function wawashi(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const failure = (e: unknown) => {
			if (!(e instanceof WawashiError)) return send(res, 502, { error: [message(e)], code: 'down' });
			const status = { credentials: 401, expired: 401, changed: 502, down: 503 }[e.code];
			return send(res, status, { error: [e.message], code: e.code === 'expired' ? 'no-credentials' : e.code });
		};
		if (path === '/__secrets/wawashi') {
			if (req.method === 'DELETE') {
				await deleteWawashiAccount();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const body = await readJson(req);
			const c = { phone: String(body.phone ?? '').trim(), pin: String(body.pin ?? '').trim() };
			if (!isValidWawashiLogin(c)) return send(res, 400, { error: ['Numéro de portable français et code à 4 chiffres attendus.'] });
			try {
				await connectWawashi(c);
			} catch (e) {
				return failure(e);
			}
			return send(res, 200, { ok: true });
		}
		if (path !== '/__portage/wawashi/fetch') return send(res, 404, { error: ['route inconnue'] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		try {
			return send(res, 200, await readWawashi());
		} catch (e) {
			return failure(e);
		}
	}

	const wishVault = async () => {
		const b = await getStore();
		return { read: (n: string) => b.lireDocument(n), write: (n: string, bytes: Uint8Array) => b.ajouterDocument(n, Buffer.from(bytes)) };
	};

	/** The browser extension (#404): its own access check (token), outside the app's. */
	async function wishPush(req: IncomingMessage, res: ServerResponse): Promise<void> {
		const refusal = await wishPushRefusal(req);
		if (refusal) return send(res, 403, { error: [refusal] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		try {
			const body = JSON.parse((await readBytes(req, MAX_WISH_BYTES)).toString('utf8') || '{}') as Record<string, unknown>;
			const { updated } = pushWish(await wishVault(), body);
			return send(res, 200, { ok: true, updated });
		} catch (e) {
			return send(res, 400, { error: [message(e)] });
		}
	}

	/** Wishes page (#404). */
	async function wishes(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const vault = await wishVault();
		if (req.method === 'GET') {
			if (path === '/__envies/list') return send(res, 200, { wishes: loadWishes(vault) });
			if (path === '/__envies/token') return send(res, 200, { token: await wishToken() });
			return send(res, 404, { error: ['route inconnue'] });
		}
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		if (path === '/__envies/ticket') return send(res, 200, { url: `/__envies/mes-envies.user.js?t=${ameliScriptTicket()}` });
		const body = JSON.parse((await readBytes(req, MAX_WISH_BYTES)).toString('utf8') || '{}') as Record<string, unknown>;
		const id = String(body.id ?? '');
		if (path === '/__envies/image') {
			try {
				const image = await fetchWishImage(String(body.url ?? ''));
				res.statusCode = 200;
				res.setHeader('content-type', image.type);
				res.setHeader('cache-control', 'no-store');
				res.end(image.bytes);
				return;
			} catch (e) {
				return send(res, 502, { error: [message(e)] });
			}
		}
		if (path === '/__envies/add') {
			if (!readIncoming(body)) return send(res, 400, { error: ['Lien en http(s) et nom attendus.'] });
			pushWish(vault, body);
			return send(res, 200, { wishes: loadWishes(vault) });
		}
		if (path === '/__envies/update') return send(res, 200, { wishes: updateWish(vault, id, (body.patch ?? {}) as Record<string, unknown>) });
		if (path === '/__envies/remove') return send(res, 200, { wishes: removeWish(vault, id) });
		return send(res, 404, { error: ['route inconnue'] });
	}

	/** Activity report (#393): the private defaults, and the PDF printed from validated fields only. */
	async function cra(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		if (path === '/__portage/cra/setup') return req.method === 'GET' ? send(res, 200, await craSetup()) : send(res, 405, { error: ['méthode non gérée'] });
		if (path !== '/__portage/cra/pdf') return send(res, 404, { error: ['route inconnue'] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		const request = readCraRequest(await readJson(req));
		if (!request) return send(res, 400, { error: ['Demande de CRA illisible.'] });
		try {
			const pdf = await printCra(request);
			res.statusCode = 200;
			res.setHeader('content-type', 'application/pdf');
			res.setHeader('cache-control', 'no-store');
			res.end(pdf);
		} catch (e) {
			send(res, 502, { error: [e instanceof CraError ? e.message : message(e)] });
		}
	}

	/** Culture voucher form (#391): the private tool prepares it; only an explicit send mails it. */
	async function cultureForm(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		if (path === '/__portage/culture-form/status') return req.method === 'GET' ? send(res, 200, cultureFormStatus()) : send(res, 405, { error: ['méthode non gérée'] });
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		if (!['/__portage/culture-form/preview', '/__portage/culture-form/send', '/__portage/culture-form/remind'].includes(path)) return send(res, 404, { error: ['route inconnue'] });
		const { amount, subject, body } = await readJson(req);
		if (!isCultureAmount(amount)) return send(res, 400, { error: ['Montant attendu : 250, 500, 750 ou 1000.'] });
		try {
			if (path.endsWith('/preview')) return send(res, 200, await previewCultureForm(amount));
			if (!isValidMail(subject, body)) return send(res, 400, { error: ['Objet ou message vide, ou trop long.'] });
			const mail = { subject: subject as string, body: body as string };
			await (path.endsWith('/remind') ? sendCultureReminder(amount, mail) : sendCultureForm(amount, mail));
			return send(res, 200, { ok: true });
		} catch (e) {
			return send(res, e instanceof CultureFormError ? e.status : 502, { error: [message(e)] });
		}
	}

	/** AXA payment form 42d (#480): the private tool fills it from the simulator; only an explicit send mails it. */
	async function savingsForm(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		if (path === '/__portage/savings-form/status') return req.method === 'GET' ? send(res, 200, await savingsFormStatus()) : send(res, 405, { error: ['méthode non gérée'] });
		if (path === '/__portage/savings-form/nir') {
			try {
				if (req.method === 'DELETE') return await forgetNir(), send(res, 200, { nir: null });
				if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
				const { nir } = await readJson(req);
				return send(res, 200, { nir: await saveNir(nir) });
			} catch (e) {
				return send(res, e instanceof SavingsFormError ? e.status : 502, { error: [message(e)] });
			}
		}
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		if (!['/__portage/savings-form/preview', '/__portage/savings-form/send'].includes(path)) return send(res, 404, { error: ['route inconnue'] });
		const { amounts, funds, adherent, entry, subject, body } = await readJson(req);
		const plan = (o: unknown, k: string) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined);
		const input: BiavInput = {
			amounts: { pei: Number(plan(amounts, 'pei')) || 0, pereco: Number(plan(amounts, 'pereco')) || 0 },
			funds: { pei: String(plan(funds, 'pei') ?? ''), pereco: String(plan(funds, 'pereco') ?? '') },
			adherent: validAdherent(adherent),
			today: new Date().toLocaleDateString('sv-SE'),
			...(typeof entry === 'string' ? { entry } : {})
		};
		try {
			if (path.endsWith('/preview')) return send(res, 200, await previewSavingsForm(input));
			if (!isValidMail(subject, body)) return send(res, 400, { error: ['Objet ou message vide, ou trop long.'] });
			await sendSavingsForm(input, { subject: subject as string, body: body as string });
			return send(res, 200, { ok: true });
		} catch (e) {
			return send(res, e instanceof SavingsFormError ? e.status : 502, { error: [message(e)] });
		}
	}

	/** Bank connection routes (#306, Enable Banking): read only; the bank sign-in happens on the bank's page, the key and the session stay in the keyring. */
	async function bank(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		const failure = (e: unknown) => {
			if (!(e instanceof BankError)) return send(res, 502, { error: [message(e)], code: 'down' });
			const status = { 'no-app': 409, 'no-session': 409, expired: 401, refused: 403, quota: 429, changed: 502, down: 503 }[e.code];
			return send(res, status, { error: [e.message], code: e.code });
		};
		try {
			if (path === '/__secrets/bank') {
				if (req.method === 'DELETE') {
					await deleteBankApp();
					return send(res, 200, { ok: true });
				}
				if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
				const body = await readJson(req);
				const c = { appId: String(body.appId ?? '').trim(), privateKey: String(body.privateKey ?? '') };
				if (!isValidBankApp(c)) return send(res, 400, { error: ['Identifiant d’application (UUID) et clé privée RSA (.pem) attendus.'] });
				return send(res, 200, { ok: true, ...(await saveBankApp(c)) });
			}
			if (path === '/__bank/status' && req.method === 'GET') return send(res, 200, await bankStatus());
			if (path === '/__bank/banks' && req.method === 'GET') return send(res, 200, { banks: await listBanks() });
			if (path === '/__bank/application' && req.method === 'GET') return send(res, 200, await bankAppInfo());
			if (path === '/__bank/auth' && req.method === 'POST') {
				const body = await readJson(req);
				const aspsp = String(body.aspsp ?? '').trim();
				if (!aspsp || aspsp.length > 120) return send(res, 400, { error: ['Banque attendue.'] });
				const own = `https://${req.headers.host}/__bank/callback`;
				const allowed = (await bankAppInfo()).redirectUrls;
				return send(res, 200, { url: await startBankAuth(aspsp, allowed.includes(own) || !allowed.length ? own : allowed[0]!) });
			}
			if (path === '/__bank/finish' && req.method === 'POST') {
				const body = await readJson(req);
				let back: URL | null = null;
				try {
					back = new URL(String(body.url ?? ''));
				} catch {
					back = null;
				}
				const code = back?.searchParams.get('code');
				const state = back?.searchParams.get('state');
				if (!code || !state) return send(res, 400, { error: [back?.searchParams.get('error') ? 'La banque a refusé ou annulé l’accès.' : 'Colle l’adresse complète de la page de retour (avec code= et state=).'] });
				return send(res, 200, { accounts: await finishBankAuth(state, code) });
			}
			if (path === '/__bank/fetch' && req.method === 'POST') {
				const since = params.get('since') ?? '';
				if (!/^\d{4}-\d{2}-\d{2}$/.test(since)) return send(res, 400, { error: ['Jour attendu : AAAA-MM-JJ.'] });
				return send(res, 200, await readBank(since));
			}
			if (path === '/__bank/session' && req.method === 'DELETE') {
				await disconnectBank(params.get('aspsp') ?? undefined);
				return send(res, 200, { ok: true });
			}
			return send(res, 404, { error: ['route inconnue'] });
		} catch (e) {
			return failure(e);
		}
	}

	async function bankCallback(res: ServerResponse, params: URLSearchParams): Promise<void> {
		const back = (status: string) => {
			res.statusCode = 302;
			res.setHeader('location', `/transactions?banque=${status}`);
			res.setHeader('cache-control', 'no-store');
			res.end();
		};
		const code = params.get('code');
		const state = params.get('state');
		if (!code || !state) return back(params.get('error') ? 'refus' : 'erreur');
		try {
			await finishBankAuth(state, code);
			return back('ok');
		} catch (e) {
			logger?.warn(`  ✗  Connexion bancaire : ${message(e)}`);
			return back('erreur');
		}
	}

	/** InfoPortage routes: the portal password stays on the server; the exploration writes only where INFOPORTAGE_EXPLORE_DIR points. */
	async function infoportage(req: IncomingMessage, res: ServerResponse, path: string): Promise<void> {
		const failure = (e: unknown) =>
			e instanceof InfoPortageError ? send(res, e.code === 'credentials' ? 401 : e.code === 'down' ? 503 : 502, { error: [e.message], code: e.code }) : send(res, 502, { error: [message(e)], code: 'down' });
		if (path === '/__secrets/infoportage') {
			if (req.method === 'DELETE') {
				await deleteInfoPortageCredentials();
				return send(res, 200, { ok: true });
			}
			if (req.method !== 'PUT') return send(res, 405, { error: ['méthode non gérée'] });
			const body = await readJson(req);
			const c = { login: String(body.login ?? '').trim(), password: String(body.password ?? '') };
			if (!areValidInfoPortage(c)) return send(res, 400, { error: ['Identifiant et mot de passe du portail InfoPortage attendus.'] });
			try {
				await testInfoPortage(c);
			} catch (e) {
				return failure(e);
			}
			try {
				await saveInfoPortageCredentials(c);
			} catch (e) {
				return send(res, 500, { error: [message(e)], code: 'keyring' });
			}
			return send(res, 200, { ok: true });
		}
		const report = async () => send(res, 200, { status: { ...infoPortageStatus, running: infoPortageStatus.running || infoPortagePending }, documents: (await getStore()).listerDocuments('portage/') });
		if (path === '/__portage/infoportage/status') return req.method === 'GET' ? report() : send(res, 405, { error: ['méthode non gérée'] });
		if (path === '/__portage/infoportage/fetch') {
			if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
			const month = new URL(req.url ?? '', 'http://localhost').searchParams.get('month');
			if (month !== null && month !== 'all' && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return send(res, 400, { error: ['Mois attendu : AAAA-MM (ou all).'] });
			if (!(await readInfoPortageCredentials().catch(() => null))) return send(res, 401, { error: ['Aucun compte InfoPortage enregistré.'], code: 'no-credentials' });
			await runInfoPortage(month, false);
			return report();
		}
		if (req.method !== 'POST') return send(res, 405, { error: ['méthode non gérée'] });
		const explore = path === '/__portage/infoportage/explore';
		if (path !== '/__portage/infoportage/test' && !explore) return send(res, 404, { error: ['route inconnue'] });
		const dir = process.env.INFOPORTAGE_EXPLORE_DIR;
		if (explore && !dir) return send(res, 404, { error: ['exploration désactivée'] });
		const c = await readInfoPortageCredentials();
		if (!c) return send(res, 401, { error: ['Aucun compte InfoPortage enregistré.'], code: 'no-credentials' });
		try {
			if (!explore) return send(res, 200, await testInfoPortage(c));
			const pages = await exploreInfoPortage(c, dir!);
			return send(res, 200, { dir, pages: pages.map((p) => ({ file: p.file, url: p.url, title: p.title, depth: p.depth, documents: p.documents.length })) });
		} catch (e) {
			return failure(e);
		}
	}

	/** Data routes: the encrypted database, opened on the first call. */
	async function data(req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams): Promise<void> {
		let b: DataStore;
		try {
			b = await getStore();
		} catch (e) {
			return send(res, 503, { error: 'base-indisponible', message: message(e) });
		}
		if (req.method === 'GET' && path === '/__data/disk') {
			const st = await statfs(dir);
			return send(res, 200, { free: st.bavail * st.bsize, size: st.blocks * st.bsize });
		}
		if (req.method === 'GET' && path === '/__data') {
			const [hasKrakenKeys, hasLinkyToken, hasGrdf, hasMieleClient, hasMiele, hasSwitchbot, hasMerossAccount, hasHueBridge, hasInfoPortage, hasSwile, hasWawashi, hasLucca] = await Promise.all([
				readKrakenKeys().then((k) => k !== null, () => false),
				readLinkyToken().then((t) => t !== null, () => false),
				readGrdfCredentials().then((c) => c !== null, () => false),
				readMieleClient().then((c) => c !== null, () => false),
				hasMieleAccount().catch(() => false),
				readSwitchbot().then((c) => c !== null, () => false),
				hasMeross().catch(() => false),
				hasHue().catch(() => false),
				readInfoPortageCredentials().then((c) => c !== null, () => false),
				hasSwileAccount(),
				hasWawashiAccount(),
				hasLuccaAccount()
			]);
			return send(res, 200, { dir: displayPath, data: b.lireTout(), versions: b.versions(), secrets: { kraken: hasKrakenKeys, linky: hasLinkyToken, grdf: hasGrdf, mieleClient: hasMieleClient, miele: hasMiele, switchbot: hasSwitchbot, meross: hasMerossAccount, hue: hasHueBridge, infoportage: hasInfoPortage, swile: hasSwile, wawashi: hasWawashi, lucca: hasLucca } });
		}
		if (req.method === 'GET' && path === '/__data/documents') {
			const name = params.get('nom') ?? '';
			if (!(name.startsWith('portage/') || name.startsWith('swile/') || name.startsWith('ameli/')) || !isValidDocumentName(name)) return send(res, 400, { error: 'nom de document refusé' });
			const bytes = b.lireDocument(name);
			if (!bytes) return send(res, 404, { error: 'document introuvable' });
			res.statusCode = 200;
			res.setHeader('content-type', 'application/pdf');
			res.setHeader('cache-control', 'no-store');
			res.end(bytes);
			return;
		}
		if (req.method === 'GET' && path === '/__data/gift-card') {
			const name = params.get('nom') ?? '';
			if (!name.startsWith('swile/') || !isValidDocumentName(name)) return send(res, 400, { error: 'nom de document refusé' });
			const bytes = b.lireDocument(name);
			if (!bytes) return send(res, 404, { error: 'document introuvable' });
			try {
				const pages = await extractPdfPages(new Uint8Array(bytes).buffer);
				res.setHeader('cache-control', 'no-store');
				return send(res, 200, { card: giftCardOf(pages.flat().map((l) => l.text)) });
			} catch {
				return send(res, 200, { card: null });
			}
		}
		if (req.method === 'POST' && path === '/__data/documents') {
			const name = params.get('nom') ?? '';
			if (!(name.startsWith('vehicules/') || name.startsWith('energie/') || name.startsWith('swile/')) || !isValidDocumentName(name)) return send(res, 400, { error: 'nom de document refusé' });
			const bytes = await readBytes(req, MAX_DOCUMENT);
			if (!bytes.length) return send(res, 400, { error: 'document vide' });
			b.ajouterDocument(name, bytes);
			return send(res, 200, { ok: true, nom: name, octets: bytes.length });
		}
		if (req.method === 'POST' && path === '/__data/import') {
			const { data } = JSON.parse(await readBody(req)) as { data?: Record<string, unknown> };
			return send(res, 200, { written: b.importer(data ?? {}, 'navigateur (migration)') });
		}
		if (path === '/__data/points' || path.startsWith('/__data/points/')) {
			const m = /^\/__data\/points(?:\/(\d+)(\/restaurer)?)?$/.exec(path);
			if (!m) return send(res, 404, { error: 'inconnu' });
			try {
				if (!m[1] && req.method === 'GET') return send(res, 200, { points: b.points() });
				if (!m[1] && req.method === 'POST') {
					const { raison } = JSON.parse((await readBody(req)) || '{}') as { raison?: unknown };
					return send(res, 200, { point: b.creerPoint(typeof raison === 'string' ? raison : 'point manuel') });
				}
				if (m[1] && !m[2] && req.method === 'GET') return send(res, 200, { data: b.lirePoint(Number(m[1])) });
				if (m[1] && m[2] && req.method === 'POST') return send(res, 200, { avant: b.restaurerPoint(Number(m[1])) });
			} catch (e) {
				return send(res, 422, { error: message(e) });
			}
			return send(res, 405, { error: 'méthode non gérée' });
		}
		const key = decodeURIComponent(path.slice('/__data/'.length));
		if (!isAllowedKey(key)) return send(res, 400, { error: 'clé refusée' });
		const header = req.headers['x-budget-version'];
		const expected = typeof header === 'string' ? header || null : undefined;
		try {
			if (req.method === 'PUT') return send(res, 200, { ok: true, version: b.ecrire(key, await readBody(req), expected) });
			if (req.method === 'DELETE') {
				b.supprimer(key, expected);
				return send(res, 200, { ok: true, version: null });
			}
		} catch (e) {
			if (e instanceof VersionConflict) return send(res, 409, { error: 'conflit', message: e.message, version: e.actuelle });
			throw e;
		}
		return send(res, 405, { error: 'méthode non gérée' });
	}

	type Route = (req: IncomingMessage, res: ServerResponse, path: string, params: URLSearchParams) => Promise<void>;
	/** Path prefix → handler; a prefix ending with « / » matches below it only, the others match the path itself too. */
	const ROUTES: [string, Route][] = [
		['/__data', data],
		['/__secrets/linky', linky],
		['/__secrets/grdf', grdf],
		['/__secrets/infoportage', infoportage],
		['/__portage/infoportage/', infoportage],
		['/__secrets/swile', swile],
		['/__portage/swile/', swile],
		['/__secrets/bank', bank],
		['/__bank/', bank],
		['/__secrets/wawashi', wawashi],
		['/__portage/wawashi/', wawashi],
		['/__portage/culture-form/', cultureForm],
		['/__portage/savings-form/', savingsForm],
		['/__portage/cra/', cra],
		['/__envies/', wishes],
		['/__backup/cloud', cloudBackup],
		['/__ameli/', ameli],
		['/__interepargne/', interepargne],
		['/__secrets/lucca', lucca],
		['/__portage/lucca/', lucca],
		['/__secrets/miele', miele],
		['/__secrets/switchbot', switchbot],
		['/__switchbot/', switchbot],
		['/__secrets/meross', meross],
		['/__meross/', meross],
		['/__secrets/hue', hue],
		['/__hue/', hue],
		['/__maison/', house],
		['/__miele/', miele],
		['/__grdf/', grdf],
		['/__linky/', linky],
		['/__secrets/', kraken],
		['/__kraken/', kraken],
		['/__weather', weather],
		['/__tempo', tempo],
		['/__dpe', dpe],
		['/__dev/test-build', devBuild]
	];

	const handler: Connect.NextHandleFunction = (req, res, next) => {
		const url = new URL(req.url ?? '', 'http://localhost');
		const path = url.pathname;
		if (path === '/__bank/callback') {
			const refusal = navigationRefusal(req);
			if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
			void bankCallback(res, url.searchParams);
			return;
		}
		if (path === '/__miele/callback') {
			const refusal = navigationRefusal(req);
			if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
			void mieleCallback(res, url.searchParams);
			return;
		}
		if (path === '/__pdf-worker.mjs' && req.method === 'GET') {
			const refusal = navigationRefusal(req);
			if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
			void readFile(createRequire(import.meta.url).resolve('pdfjs-dist/build/pdf.worker.min.mjs'))
				.then((js) => {
					res.statusCode = 200;
					res.setHeader('content-type', 'text/javascript; charset=utf-8');
					res.setHeader('cache-control', 'max-age=3600');
					res.end(js);
				})
				.catch((e: unknown) => send(res, 500, { error: [message(e)] }));
			return;
		}
		if (path === '/__envies/mes-envies.user.js') {
			void (async () => {
				const refusal = navigationRefusal(req);
				if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
				if (!useAmeliTicket(url.searchParams.get('t') ?? '')) return send(res, 403, { error: 'lien d’installation expiré : reprends-le depuis la page Envies' });
				res.statusCode = 200;
				res.setHeader('content-type', 'text/javascript; charset=utf-8');
				res.setHeader('cache-control', 'no-store');
				res.end(wishUserScript(appOrigin(req), await wishToken(), readFileSync(join(process.cwd(), 'extension/envies/parse.js'), 'utf8')));
			})().catch((e: unknown) => send(res, 500, { error: [message(e)] }));
			return;
		}
		if (path === '/__envies/push') {
			void wishPush(req, res).catch((e: unknown) => send(res, 500, { error: [message(e)] }));
			return;
		}
		if (path === '/__ameli/budget-ameli.user.js' || path.startsWith('/__ameli/push/')) {
			void ameliScript(req, res, path, url.searchParams).catch((e: unknown) => send(res, 500, { error: [message(e)] }));
			return;
		}
		if (path === '/__interepargne/budget-interepargne.user.js' || path === '/__interepargne/push') {
			void interepargneScript(req, res, path, url.searchParams).catch((e: unknown) => send(res, 500, { error: [message(e)] }));
			return;
		}
		const route = ROUTES.find(([r]) => path === r || path.startsWith(r.endsWith('/') ? r : `${r}/`));
		if (!route) return next();
		void (async () => {
			try {
				const refusal = accessRefusal(req);
				if (refusal) return send(res, 403, { error: 'interdit', message: refusal });
				return await route[1](req, res, path, url.searchParams);
			} catch (e) {
				return send(res, 500, { error: message(e) });
			}
		})();
	};

	const install = (server: ViteDevServer | PreviewServer) => {
		logger = server.config.logger;
		server.middlewares.use(networkGate);
		server.middlewares.use(handler);
		if (networkMode()) void loadSessions().catch((e: unknown) => logger?.error(`sessions réseau : ${message(e)}`));
		const startTimers: ReturnType<typeof setTimeout>[] = [];
		server.httpServer?.once('listening', () => {
			void getStore().catch(() => undefined);
			automationTimer = setInterval(() => void runAutomation(), AUTOMATION_INTERVAL_MS);
			startTimers.push(setTimeout(() => void runAutomation(), 5_000));
			recorderTimer = setInterval(() => void runRecorder(), RECORD_INTERVAL_MS);
			infoPortageTimer = setInterval(() => void runInfoPortage(null, true), INFOPORTAGE_INTERVAL_MS);
			void runInfoPortage(null, true);
			startTimers.push(setTimeout(() => void runRecorder(), 8_000));
		});
		server.httpServer?.once('close', () => {
			for (const t of startTimers.splice(0)) clearTimeout(t);
			if (automationTimer) clearInterval(automationTimer);
			automationTimer = null;
			if (recorderTimer) clearInterval(recorderTimer);
			if (infoPortageTimer) clearInterval(infoPortageTimer);
			recorderTimer = null;
			store?.fermer();
			store = null;
			opening = null;
		});
	};

	return {
		name: 'budget-donnees-sqlite',
		configureServer: install,
		configurePreviewServer: install
	};
}
