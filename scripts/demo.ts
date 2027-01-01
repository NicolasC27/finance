/**
 * Demo data (entirely fictitious): 18 months of transactions of « Alex Martin »,
 * a developer who moved to umbrella employment (portage salarial), with a car,
 * a savings account, holidays, assets and an AI analysis conversation.
 *
 *   npm run demo           → writes the demo database in ./demo/donnees (key
 *                            « demo » in the keyring) then starts the app on
 *                            http://localhost:5180 with this data
 *   npm run demo -- --ecrire-seulement   → writes the database without starting the app
 *
 * Fixed-seed pseudo-random draws: same data on every generation.
 */
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Transaction } from '../src/lib/types.ts';
import type { PortageData } from '../src/lib/portage.ts';
import type { Asset } from '../src/lib/assets.ts';
import { categorize, txKey } from '../src/lib/categories.ts';
import { subcategorize } from '../src/lib/subcategories.ts';
import { monthlyCost, kmPerYear, kmPoints, nextMilestones } from '../src/lib/vehicle.ts';
import { addPoints, closeHours, localDay, type ClimateArchive, type ClimatePoint } from '../src/lib/climate.ts';
import { addPlugReadings, type PlugReading } from '../src/lib/meross.ts';
import { appendLog, decide, newRule, type AutomationLog } from '../src/lib/dehumidifier.ts';
import { demoKrakenLedger } from './demoKraken.ts';

const APP = join(dirname(fileURLToPath(import.meta.url)), '..');
export const DEMO_DIR = join(APP, 'demo', 'donnees');
export const DEMO_PORT = 5180;

/** Fixed-seed generator (mulberry32). */
function seededRandom(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const pad = (n: number) => String(n).padStart(2, '0');
const r2 = (n: number) => Math.round(n * 100) / 100;

const CURRENT_ACCOUNT = 'cm-00000012345';
const SAVINGS_ACCOUNT = 'cm-00000067890';
const LOAN_ACCOUNT = 'cm-00000012301';

/**
 * All the demo's `budget:*` keys (JSON values as text), as of `today`
 * (YYYY-MM-DD). Generated content:
 * - car loan: 60 payments of 189.40 € at 4.9 %; the loan account shows the
 *   principal part (last 2 statements);
 * - income: permanent job until May 2026, umbrella employment afterwards
 *   (transfers on the 30th; 4 months of InfoPortage salaries);
 * - fixed costs, price rises (home insurance in January, streaming in April,
 *   faster than inflation), car costs (loan, insurance, fuel, tolls, parking);
 * - groceries, bakery, restaurants, deliveries; leisure, health, transport;
 * - savings: savings account and crypto (transfers to oneself, neither expense
 *   nor income); one-offs: servicing, roadworthiness test, tax adjustment,
 *   holidays, interest; business purchases advanced in August (refunded with the
 *   September salary); three ATM withdrawals (August to October) for the cash
 *   wallet of the quick entry;
 * - a Kraken ledger since 2021 (demoKraken.ts) for the Crypto page;
 * - balances: current and savings accounts recomputed from an opening balance.
 * `today` is the last day of the statements (`--date=AAAA-MM-JJ` on the command line, else a fixed
 * day: stable data). The last Orange bill before `today` is a spike (unusual amount, #239).
 * `now` (ms) anchors the Maison sensors' live readings: the command line passes the real clock so
 * the rooms look current, the tests a fixed time.
 */
export function generateDemo(today = '2026-10-03', now = Date.parse(`${today}T18:00:00`)): Record<string, string> {
	const rand = seededRandom(20261003);
	const between = (min: number, max: number) => r2(min + rand() * (max - min));
	const pick = <T>(l: readonly T[]) => l[Math.floor(rand() * l.length)]!;
	const txs: Transaction[] = [];
	const add = (date: string, amount: number, label: string, cat?: [string, string], account = CURRENT_ACCOUNT) => {
		if (date > today) return;
		txs.push({
			transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' },
			booking_date: date,
			value_date: date,
			remittance_information: [label],
			credit_debit_indicator: amount < 0 ? 'DBIT' : 'CRDT',
			account,
			source: 'cm-xlsx',
			...(cat ? { bank_category: cat[0], bank_subcategory: cat[1] } : {})
		});
	};
	const cardLabel = (month: number, day: number, city: string, merchant: string) => `PAIEMENT CB ${pad(day)}${pad(month)} ${city} ${merchant} CARTE 1234`;

	const loanRate = 4.9 / 1200;
	let loanBalance = r2((189.4 * (1 - Math.pow(1 + loanRate, -60))) / loanRate);
	const start = { an: 2025, mois: 4 };
	const spikeMonth = today.slice(8) >= '12' ? today.slice(0, 7) : `${today.slice(0, 5)}${pad(Number(today.slice(5, 7)) - 1 || 12)}`.replace(/^(\d{4})-12$/, (_, y) => `${Number(y) - 1}-12`);
	for (let i = 0; i < 60; i++) {
		const year = start.an + Math.floor((start.mois - 1 + i) / 12);
		const month = ((start.mois - 1 + i) % 12) + 1;
		const ym = `${year}-${pad(month)}`;
		if (ym > today.slice(0, 7)) break;
		const d = (day: number) => `${year}-${pad(month)}-${pad(Math.min(day, 28))}`;
		const inPortage = ym >= '2026-06';

		if (!inPortage) add(d(28), between(2840, 2870), 'VIR SALAIRE ACME SAS', ['Revenus', 'Salaires']);
		add(d(5), -780, 'PRLV SEPA FONCIA LOYER APPARTEMENT', ['Logement / maison', 'Loyer / charges']);
		add(d(9), -61.5, `PRLV SEPA EDF CLIENTS PARTICULIERS ${year === 2026 && month === 9 ? 'XYZ260000002' : `XYZ${String(year).slice(2)}${pad(month)}00001`}`, ['Energie', 'Electricité']);
		add(d(6), -48.35, `PRLV SEPA EDF CLIENTS PARTICULIERS PRE${String(year).slice(2)}${pad(month)}0042`, ['Energie', 'Electricité']);
		if (year === 2026 && month === 4) add(d(20), -117.3, 'PRLV SEPA EDF REGULARISATION', ['Energie', 'Electricité']);
		if (month % 3 === 1) add(d(15), -34.6, 'PRLV SEPA VEOLIA EAU', ['Energie', 'Eau']);
		add(d(7), -15.99, 'PRLV SEPA FREE MOBILE', ['Numérique', 'Téléphone']);
		add(d(12), -(ym === spikeMonth ? 59.99 : 39.99), 'PRLV SEPA ORANGE INTERNET', ['Numérique', 'Internet']);
		add(d(14), -(year * 100 + month >= 202604 ? 14.99 : 13.49), 'PRLV SEPA NETFLIX.COM', ['Numérique', 'Streaming']);
		add(d(16), -11.12, 'PRLV SEPA SPOTIFY', ['Numérique', 'Streaming']);
		add(d(3), -21.6, cardLabel(month, 2, 'SAN FRANCISCO', 'ANTHROPIC CLAUDE'), ['Numérique', 'Logiciel']);
		add(d(10), -(year * 100 + month >= 202601 ? 20.9 : 18.4), 'PRLV SEPA MAIF HABITATION', ['Logement / maison', 'Assurance']);
		add(d(11), -42.3, 'PRLV SEPA MGEN MUTUELLE', ['Santé', 'Mutuelle']);
		add(d(2), -7.5, 'F COTIS EUROCOMPTE', ['Banque', 'Frais bancaires']);
		add(d(6), -189.4, 'ECH PRET AUTO 00000 000123 01', ['Véhicule', 'Achat / crédit / leasing']);
		if (d(6) <= today) {
			const principal = r2(189.4 - loanBalance * loanRate);
			loanBalance = r2(loanBalance - principal);
			if (`${year}-${pad(month)}` >= '2026-08') add(d(6), principal, 'MENSUALITE PRELEVEE', undefined, LOAN_ACCOUNT);
		}
		add(d(8), -52.3, 'PRLV SEPA MATMUT AUTOMOBILE', ['Véhicule', 'Assurance']);
		for (const j of [6, 19]) add(d(j + 1), -between(42, 74), cardLabel(month, j, 'LYON', pick(['TOTAL ACCESS', 'ESSO EXPRESS', 'STATION AVIA'])), ['Véhicule', 'Carburant']);
		if (rand() < 0.6) add(d(20), -between(8, 46), 'PRLV SEPA APRR AUTOROUTES', ['Véhicule', 'Parking / péage']);
		if (rand() < 0.5) add(d(23), -between(3, 14), cardLabel(month, 22, 'LYON', 'INDIGO PARKING'), ['Véhicule', 'Parking / péage']);
		for (let k = 0; k < 6; k++) {
			const j = 2 + Math.floor(rand() * 26);
			add(d(j + 1), -between(14, 72), cardLabel(month, j, 'LYON', pick(['CARREFOUR', 'MONOPRIX', 'LIDL', 'BIOCOOP'])), ['Alimentation', 'Grande surface']);
		}
		for (let k = 0; k < 3; k++) {
			const j = 2 + Math.floor(rand() * 26);
			add(d(j + 1), -between(3.2, 9.8), cardLabel(month, j, 'LYON', 'BOULANGERIE DU PARC'), ['Alimentation', 'Petit commerçant']);
		}
		for (let k = 0; k < 3; k++) {
			const j = 2 + Math.floor(rand() * 26);
			add(d(j + 1), -between(14, 48), cardLabel(month, j, 'LYON', pick(['BISTROT DU COIN', 'PIZZERIA NAPOLI', 'SUSHI SHOP', 'LE COMPTOIR'])), ['Restaurants & bars', 'Restaurant']);
		}
		if (rand() < 0.7) add(d(18), -between(19, 34), cardLabel(month, 17, 'PARIS', 'UBER EATS'), ['Restaurants & bars', 'Restaurant']);
		if (rand() < 0.8) add(d(13), -between(12, 89), cardLabel(month, 12, 'LYON', pick(['FNAC', 'DECATHLON', 'CULTURA', 'UGC CINE CITE'])), ['Loisirs', 'Shopping']);
		if (rand() < 0.5) add(d(24), -between(25, 140), cardLabel(month, 23, 'LUXEMBOURG', 'AMAZON EU'), ['Loisirs', 'Shopping']);
		if (rand() < 0.6) add(d(21), -between(8, 36), cardLabel(month, 20, 'LYON', 'PHARMACIE DU CENTRE'), ['Santé', 'Pharmacie']);
		if (month % 4 === 2) {
			add(d(17), -26.5, cardLabel(month, 16, 'LYON', 'DR LAMBERT MEDECIN'), ['Santé', 'Médecin']);
			add(d(24), 18.55, 'VIR CPAM DU RHONE REMBOURSEMENT', ['Santé', 'Remboursement']);
			add(d(27), 5.95, 'VIR MGEN PRESTATIONS SANTE', ['Santé', 'Remboursement']);
		}
		if (rand() < 0.35) add(d(26), -between(39, 118), cardLabel(month, 25, 'PARIS 12', 'SNCF CONNECT'), ['Véhicule', 'Véhicule, divers']);
		add(d(29), -300, 'VIREMENT INTERNE VERS LIVRET BLEU', ['Epargne', 'Virements internes']);
		add(d(29), 300, 'VIREMENT INTERNE DEPUIS C/C', ['Epargne', 'Virements internes'], SAVINGS_ACCOUNT);
		add(d(27), -100, 'VIR INST KRAKEN', ['Epargne', 'Placement']);
	}
	add('2025-06-12', -289.9, cardLabel(6, 11, 'LYON', 'NORAUTO'), ['Véhicule', 'Entretien']);
	add('2026-03-18', -79, cardLabel(3, 17, 'LYON', 'DEKRA CONTROLE TECHNIQUE'), ['Véhicule', 'Entretien']);
	add('2025-09-15', -318, 'PRLV SEPA DGFIP IMPOT 2024 REGULARISATION', ['Impôts et taxes', 'Impôts']);
	add('2025-12-31', 212.4, 'INTERETS CREDITEURS 2025', ['Revenus', 'Intérêts'], SAVINGS_ACCOUNT);
	for (const [date, amount, label] of [
		['2025-08-04', -642, cardLabel(8, 2, 'AMSTERDAM', 'BOOKING.COM HOTEL')],
		['2025-08-06', -48.5, cardLabel(8, 5, 'BIARRITZ', 'LE COMPTOIR BASQUE')],
		['2025-08-09', -36.2, cardLabel(8, 8, 'BIARRITZ', 'SURF SCHOOL')],
		['2025-08-12', -61.4, cardLabel(8, 11, 'BAYONNE', 'TOTAL ACCESS')],
		['2026-02-16', -385, cardLabel(2, 14, 'TIGNES', 'ESF COURS DE SKI')],
		['2026-02-18', -212, cardLabel(2, 16, 'TIGNES', 'SKIPASS TIGNES')]
	] as const)
		add(date, amount, label);

	const portageMonths = [
		{ mois: '2026-06', jours: 20, brut: 5120, net: 3398.4, pasTaux: 7.5, pasBase: 4012.6, tr: 19, remb: 0 },
		{ mois: '2026-07', jours: 22, brut: 5640, net: 3931.2, pasTaux: 7.5, pasBase: 4430.2, tr: 21, remb: 0 },
		{ mois: '2026-08', jours: 17, brut: 4360, net: 3204.7, pasTaux: 7.5, pasBase: 3428.9, tr: 16, remb: 0 },
		{ mois: '2026-09', jours: 21, brut: 5390, net: 3878.35, pasTaux: 7.5, pasBase: 4235.4, tr: 20, remb: 62.4 }
	];
	for (const m of portageMonths) add(`${m.mois}-28`, m.net, 'VIR INFOPORTAGE SALAIRE', ['Revenus', 'Salaires']);
	add('2026-08-05', -21.6, cardLabel(8, 4, 'SAN FRANCISCO', 'GITHUB COPILOT'), ['Numérique', 'Logiciel']);
	add('2026-08-19', -40.8, cardLabel(8, 18, 'PARIS', 'JETBRAINS'), ['Numérique', 'Logiciel']);
	add('2026-09-05', -21.6, cardLabel(9, 4, 'SAN FRANCISCO', 'GITHUB COPILOT'), ['Numérique', 'Logiciel']);
	add('2026-09-19', -40.8, cardLabel(9, 18, 'PARIS', 'JETBRAINS'), ['Numérique', 'Logiciel']);
	add('2026-09-23', -36, cardLabel(9, 22, 'PARIS', 'AMAZON EU SARL'));
	add('2026-09-27', -89.23, cardLabel(9, 26, 'SINGAPORE', 'AI TOOLS PTE'), ['Numérique', 'Logiciel']);
	const daysBefore = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
	for (const n of [58, 28]) add(daysBefore(n), -7.99, 'PRLV SEPA LUMIFLIX STUDIO', ['Numérique', 'Streaming']);
	for (const [date, amount, day, month] of [
		['2026-08-18', -50, 16, 8],
		['2026-09-21', -60, 19, 9],
		['2026-10-02', -40, 30, 9]
	] as const)
		add(date, amount, `RETRAIT DAB ${pad(day)}${pad(month)} LYON CARTE 1234`, ['Retrait', 'Retrait DAB']);
	const portage: PortageData = {
		compte: {
			periode: '2026-09',
			tjm: 520,
			client: 'ACME CONSEIL',
			clientFinal: 'BANQUE EXEMPLE',
			fraisGestionPct: 6,
			delaiPaiement: '45 jours fin de mois',
			attenteClient: 10920,
			dateEntree: '2026-06-01',
			mois: portageMonths.map((m) => ({
				mois: m.mois,
				jours: m.jours,
				ca: m.jours * 520,
				fraisGestion: -r2(m.jours * 520 * 0.06),
				provision: -r2(m.jours * 520 * 0.005),
				reserve: -r2(m.jours * 520 * 0.04),
				brut: m.brut,
				chargesSalariales: -r2(m.brut * 0.21 + m.tr * 5.5),
				chargesPatronales: -r2(m.brut * 0.53 + m.tr * 5.5),
				rembFrais: m.remb,
				netApresImpot: m.net,
				impot: -r2((m.pasBase * m.pasTaux) / 100),
				reserveDisponible: r2(m.jours * 520 * 0.045)
			}))
		},
		paies: portageMonths.map((m) => ({
			mois: m.mois,
			emploi: 'Développeur',
			brut: m.brut,
			titresRestaurant: { nombre: m.tr, partSalariale: r2(m.tr * 5.5), partPatronale: r2(m.tr * 5.5) },
			rembFrais: m.remb,
			netAvantImpot: r2(m.net + (m.pasBase * m.pasTaux) / 100),
			pas: { base: m.pasBase, taux: m.pasTaux, montant: r2((m.pasBase * m.pasTaux) / 100) },
			netPaye: m.net,
			datePaiement: `${m.mois}-28`
		})),
		notes: [
			{
				numero: '1001',
				mois: '2026-08',
				etat: 'Payée',
				total: 62.4,
				lignes: [
					{ id: '1001-1', n: 1, date: '2026-08-04', nature: 'Logiciel', type: 'Frais de fonctionnement', montant: 21.6, commentaire: 'Copilot' },
					{ id: '1001-2', n: 2, date: '2026-08-18', nature: 'Logiciel', type: 'Frais de fonctionnement', montant: 40.8, commentaire: 'IDE' }
				]
			},
			{
				numero: '1002',
				mois: '2026-09',
				etat: 'Créée',
				total: 204.18,
				lignes: [
					{ id: '1002-1', n: 1, date: '2026-09-04', nature: 'Logiciel', type: 'Frais de fonctionnement', montant: 21.6, commentaire: 'Copilot' },
					{ id: '1002-2', n: 2, date: '2026-09-10', nature: 'Télétravail', type: 'Indemnité', montant: 20, commentaire: 'TT septembre' },
					{ id: '1002-3', n: 3, date: '2026-09-18', nature: 'Logiciel', type: 'Frais de fonctionnement', montant: 40.8, commentaire: 'IDE' },
					{ id: '1002-4', n: 4, date: '2026-09-22', nature: 'Fournitures', type: 'Frais de fonctionnement', montant: 36, commentaire: 'Câble et hub USB-C' },
					{ id: '1002-5', n: 5, date: '2026-09-26', nature: 'Logiciel', type: 'Frais de fonctionnement', montant: 85.78, devise: { montant: 99, code: 'USD' }, commentaire: 'assistant IA' }
				]
			}
		],
		choix: {},
		cheques: {
			credits: [{ id: 'cc-1', date: '2026-09-30', montant: 300, libelle: 'septembre 2026' }],
			depenses: [{ id: 'cd-1', date: '2026-10-01', montant: 45.9, libelle: 'Livres', categoryId: 'loisirs' }]
		}
	};

	const balanceOf = (account: string, opening: number) => r2(txs.filter((t) => t.account === account).reduce((s, t) => s + (t.credit_debit_indicator === 'CRDT' ? 1 : -1) * Number(t.transaction_amount.amount), opening));
	const assets: Asset[] = [
		{
			id: 'b-demo-voiture',
			type: 'vehicule',
			name: 'Peugeot 2008',
			purchaseDate: '2025-03-14',
			purchasePrice: 17900,
			estimatedValue: 15400,
			valueDate: today,
			linkedTxKeys: [],
			note: 'Crédit auto sur 60 mois.',
			vehicle: {
				version: '1.2 PureTech 130 Allure EAT8',
				plate: 'AB-123-CD',
				boughtUsed: true,
				color: '#1f3554',
				cote: {
					date: today,
					reprise: 13600,
					particulier: 15400,
					pro: 16900,
					annonces: [
						{ libelle: '1.2 PureTech 130 Allure', annee: 2022, km: 48200, prix: 17490, source: 'exemple' },
						{ libelle: '1.2 PureTech 100 Active', annee: 2022, km: 61500, prix: 15990, source: 'exemple' },
						{ libelle: '1.2 PureTech 130 GT', annee: 2022, km: 39800, prix: 18900, source: 'exemple' },
						{ libelle: '1.5 BlueHDi 110 Allure', annee: 2022, km: 82300, prix: 14990, source: 'exemple' },
						{ libelle: '1.2 PureTech 130 Allure EAT8', annee: 2022, km: 70100, prix: 16450, source: 'exemple' }
					]
				},
				firstRegistration: '2022-05-20',
				kmAtPurchase: 38000,
				kmLog: [
					{ date: '2025-06-11', km: 41200, source: 'facture' },
					{ date: '2026-03-17', km: 53900, source: 'ct' },
					{ date: '2026-09-28', km: 62400, source: 'saisie' }
				]
			}
		},
		{ id: 'b-demo-piano', type: 'instrument', name: 'Piano numérique', purchaseDate: '2025-11-22', purchasePrice: 1890, estimatedValue: 1600, valueDate: '2026-09-01', linkedTxKeys: [] },
		{ id: 'b-demo-velo', type: 'autre', name: 'Vélo électrique', purchaseDate: '2025-04-12', purchasePrice: 2390, linkedTxKeys: [] }
	];
	// PayPal account (#329): the shop as PayPal names it, the card debit « PAYPAL » a day or two later;
	// the last one was paid from the PayPal balance (no card debit)
	const PAYPAL_ACCOUNT = 'paypal-00000054321';
	for (const [day, amount, shop, bankDay, bankName] of [
		['2026-08-12', -24.99, 'Valve Corporation', '2026-08-13', 'STEAM'],
		['2026-09-05', -39.9, 'Vinted UAB', '2026-09-07', 'VINTED'],
		['2026-09-26', -12.5, 'Deliveroo SAS', '2026-09-28', 'DELIVERO'],
		['2026-09-30', -6.99, 'Google Payment Ireland Ltd.', '', '']
	] as const) {
		if (day > today) continue;
		txs.push({ transaction_amount: { amount: Math.abs(amount).toFixed(2), currency: 'EUR' }, booking_date: day, value_date: day, remittance_information: [shop], credit_debit_indicator: 'DBIT', account: PAYPAL_ACCOUNT, source: 'bank-api' });
		if (bankDay) add(bankDay, amount, cardLabel(Number(bankDay.slice(5, 7)), Number(bankDay.slice(8, 10)), 'LUXEMBOURG', `PAYPAL *${bankName}`));
	}
	const car = assets[0]!;
	const carExpenses = txs
		.filter((t) => categorize(t, {}, [], new Map()) === 'voiture')
		.map((t) => ({ date: t.booking_date, montant: (t.credit_debit_indicator === 'DBIT' ? 1 : -1) * Number(t.transaction_amount.amount), sub: subcategorize(t, {}, [], new Map()) }));
	const cost = monthlyCost(car, carExpenses, today);
	const yearlyKm = kmPerYear(kmPoints(car), today).moyenne ?? 0;
	const nextInspection = nextMilestones(car, carExpenses, today).find((e) => e.id === 'ct')?.date ?? '';
	const eur = (n: number) => `${Math.round(n).toLocaleString('fr-FR')}`;
	const MONTH_NAMES = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
	const costRows = [...cost.lignes].sort((a, b) => b.parMois - a.parMois).map((l) => `| ${l.poste === 'amortissement' ? 'Amortissement (cote −15 %/an)' : l.label} | ${eur(l.parMois)} |`);
	const chat = {
		sessionId: '',
		messages: [
			{ id: 'm1', role: 'user', mode: 'chat', text: 'Combien me coûte vraiment ma voiture par mois ?', at: `${today}T09:12:00.000Z` },
			{
				id: 'm2',
				role: 'assistant',
				mode: 'chat',
				at: `${today}T09:12:40.000Z`,
				text: `**≈ ${eur(cost.total)} € par mois** depuis l'achat (mars 2025, ${cost.mois.toLocaleString('fr-FR')} mois), soit **${((cost.total * 12) / yearlyKm).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €/km** à ton rythme de ${eur(yearlyKm)} km/an.\n\n| Poste | € / mois |\n|---|---:|\n${costRows.join('\n')}\n\nLe carburant pèse plus que l'assurance : deux pleins par mois en moyenne. Ton prochain contrôle technique est en **${MONTH_NAMES[Number(nextInspection.slice(5, 7)) - 1]} ${nextInspection.slice(0, 4)}**.\n\nJ'ai lu le compteur sur la facture que tu as jointe : le relevé attend ta confirmation.`,
				actions: [
					{ id: 'a1', state: 'pending', action: { type: 'log_km', assetId: 'b-demo-voiture', date: '2026-10-02', km: 62550, source: 'facture', why: 'Compteur lu sur la facture déposée' } },
					{ id: 'a2', state: 'pending', action: { type: 'set_budget', categoryId: 'voiture', amount: 420, why: 'Moyenne des 12 derniers mois hors amortissement' } }
				]
			}
		]
	};
	// Previous visit two days ago, before the last operations: the home page says what came since
	const visit = new Date(`${today}T19:00:00Z`);
	visit.setUTCDate(visit.getUTCDate() - 2);
	const visitDay = visit.toISOString().slice(0, 10);
	const keptFrom = new Date(visit.getTime() - 62 * 86_400_000).toISOString().slice(0, 10);
	const data: Record<string, unknown> = {
		'budget:imported-txs': txs,
		'budget:last-visit': {
			at: visit.toISOString(),
			day: visitDay,
			keys: txs.filter((t) => t.booking_date >= keptFrom && t.booking_date < visitDay).map(txKey),
			month: today.slice(0, 7),
			spent: {},
			due: []
		},
		'budget:accounts': [
			{ id: CURRENT_ACCOUNT, label: 'C/C EUROCOMPTE CONFORT M ALEX MARTIN', last4: '2345', kind: 'courant', balance: balanceOf(CURRENT_ACCOUNT, 2140), balanceAt: today, currency: 'EUR' },
			{ id: SAVINGS_ACCOUNT, label: 'LIVRET BLEU M ALEX MARTIN', last4: '7890', kind: 'livret', balance: balanceOf(SAVINGS_ACCOUNT, 9800), balanceAt: today, currency: 'EUR' },
			{ id: LOAN_ACCOUNT, label: 'PRET AUTO M ALEX MARTIN', last4: '2301', kind: 'pret', balance: -loanBalance, balanceAt: today, currency: 'EUR' },
			{ id: PAYPAL_ACCOUNT, label: 'PayPal', last4: '4321', kind: 'courant', balance: 12.4, balanceAt: today, currency: 'EUR' }
		],
		'budget:natixis-holdings': {
			holdings: [
				{ fund: 'MONETAIRE ISR (DEMO)', availableAt: '2029-06-01', shareValue: 12.84, shares: 249.22, amount: 3200, valuedAt: '2026-09-30', plan: 'PEI', perfY: 3.1 },
				{ fund: 'ACTIONS MONDE ISR (DEMO)', availableAt: 'retraite', shareValue: 31.07, shares: 173.8, amount: 5400, valuedAt: '2026-09-30', plan: 'PERCOL', perfY: 8.4 }
			],
			total: 8600,
			importedAt: Date.parse('2026-09-30T10:00:00Z'),
			availability: [
				{ label: '2029', key: 2029, amount: 3200 },
				{ label: 'Retraite', key: 9999, amount: 5400 }
			],
			valuedAt: '2026-09-30'
		},
		'budget:natixis-perfs': { perfs: { 'MONETAIRE ISR (DEMO)': 3.1, 'ACTIONS MONDE ISR (DEMO)': 8.4 }, year: 2025 },
		'budget:overrides': (() => {
			const out: Record<string, string> = {};
			const label = (t: Transaction) => t.remittance_information.join(' ');
			for (const t of txs.filter((t) => /MONOPRIX/.test(label(t))).slice(0, 3)) out[txKey(t)] = 'loisirs';
			const lidl = txs.find((t) => /LIDL/.test(label(t)));
			if (lidl) out[txKey(lidl)] = 'loisirs';
			return out;
		})(),
		'budget:cat-rules': {
			version: 10,
			dismissed: [],
			rules: [
				{ keyword: 'LIDL', categoryId: 'alimentation', createdAt: 1767225600000 },
				{ keyword: 'SNCF', categoryId: 'transport', createdAt: 1767225600000 },
				{ keyword: 'AMAZON', categoryId: 'loisirs', createdAt: 1767225600000 },
				{ keyword: 'LIBRAIRIE DU CENTRE', categoryId: 'loisirs', createdAt: 1767225600000 }
			]
		},
		'budget:budgets': { alimentation: 650, logement: 820, energie: 110, transport: 40, voiture: 420, abonnements: 110, loisirs: 180, sante: 60, vacances: 150, impots: 280, autre: 40 },
		'budget:biens': assets,
		'budget:kraken-ledger': demoKrakenLedger(today),
		'budget:modules': { active: ['analyse', 'patrimoine', 'crypto', 'voiture', 'energie', 'maison', 'portage', 'ia', 'rapport'] },
		...demoMaison(now),
		'budget:linky': demoLinky(today),
		'budget:linky-curve': demoCurve(today),
		'budget:weather-place': { name: 'Lyon', region: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.76, lon: 4.84 },
		'budget:portage': portage,
		'budget:goals': [
			{ id: 'g-apport', name: 'Apport appartement', targetAmount: 30000, currentAmount: 14800, targetDate: '2028-06-30', createdAt: 1767225600000 },
			{ id: 'g-japon', name: 'Voyage au Japon', targetAmount: 4000, currentAmount: 2650, targetDate: '2027-04-01', createdAt: 1767225600000 }
		],
		'budget:vacations': [
			{ id: 'v-ete', label: 'Pays basque', start: '2025-08-02', end: '2025-08-14' },
			{ id: 'v-bretagne', label: 'Bretagne', start: '2025-12-05', end: '2025-12-09' },
			{ id: 'v-ski', label: 'Ski à Tignes', start: '2026-02-14', end: '2026-02-21' }
		],
		'budget:ia-chat': chat,
		'budget:ia-reports': [{ id: 'r1', title: 'Rapport de septembre 2026', prompt: 'Rapport du mois', createdAt: `${today}T08:30:00.000Z`, html: SAMPLE_REPORT }]
	};
	return Object.fromEntries(Object.entries(data).map(([k, v]) => [k, JSON.stringify(v)]));
}

/**
 * Synthetic Linky readings over the three years before `today`: a base load, electric heating
 * from November to March, more at weekends, little during the demo holidays (but the gas heating left on
 * during the ski trip), one abnormal day of each energy and some noise, about 3 900 kWh a year (more than the demo instalment
 * covers, so the page forecasts an adjustment to pay) and one invoice whose number the September
 * debit carries, so the demo gas instalment (PRE…) is set aside as another contract; synthetic
 * Gazpar readings follow the same winter curve. A yearly gas invoice (November 2025) brings
 * billed months and an instalment plan for the settlement forecast. The home is 58 m² with an E DPE.
 */
function demoLinky(today: string) {
	const rand = seededRandom(124);
	const readings: [string, number][] = [];
	const gasReadings: [string, number][] = [];
	const billed = new Map<string, { month: string; kwh: number; days: number }>();
	const first = new Date(`${today}T12:00:00Z`);
	first.setUTCDate(first.getUTCDate() - 1095);
	const away = (day: string) => (day >= '2025-08-02' && day <= '2025-08-14') || (day >= '2025-12-05' && day <= '2025-12-09') || (day >= '2026-02-14' && day <= '2026-02-21');
	const awayGas = (day: string) => (day >= '2026-02-14' && day <= '2026-02-21' ? 0.95 : day >= '2025-12-05' && day <= '2025-12-09' ? 0.15 : away(day) ? 0.45 : 1);
	const spike = (day: string, kind: 'elec' | 'gas') => (kind === 'gas' ? (day === '2026-01-17' ? 38000 : 0) : day === '2026-03-08' ? 15000 : 0);
	for (let d = first; d.toISOString().slice(0, 10) < today; d.setUTCDate(d.getUTCDate() + 1)) {
		const day = d.toISOString().slice(0, 10);
		const winter = Math.max(0, Math.cos(((d.getUTCMonth() * 30.4 + d.getUTCDate() - 20) / 365) * 2 * Math.PI));
		const weekend = d.getUTCDay() === 0 || d.getUTCDay() === 6 ? 1.15 : 1;
		const gasWh = (3 + 46 * winter * winter) * 1000;
		if (day >= '2024-11-08' && day <= '2025-11-07') {
			const m = billed.get(day.slice(0, 7)) ?? { month: day.slice(0, 7), kwh: 0, days: 0 };
			m.kwh += Math.round(gasWh / 1000);
			m.days++;
			billed.set(m.month, m);
		}
		const home = away(day) ? 0.35 : 1;
		readings.push([day, Math.round((6.2 + 11 * winter * winter) * weekend * home * (0.85 + rand() * 0.3) * 1000 + spike(day, 'elec'))]);
		gasReadings.push([day, Math.round(gasWh * awayGas(day) * (0.8 + rand() * 0.4) + spike(day, 'gas'))]);
	}
	const months = [...billed.values()];
	const gasKwh = months.reduce((s, m) => s + m.kwh, 0);
	const gasInvoice = {
		energy: 'gas' as const,
		supplier: 'EDF',
		number: 'ZQX251120001',
		date: '2025-11-20',
		total: Math.round((gasKwh * 0.0912 + 12 * 22.5) * 100) / 100,
		from: '2024-11-08',
		to: '2025-11-07',
		kwh: gasKwh,
		kwhPrice: 0.0912,
		monthly: 22.5,
		supplyHT: { base: 0.06 },
		subscriptionYearHT: 240,
		nextInvoice: '2026-11-10',
		months,
		schedule: Array.from({ length: 11 }, (_, i) => ({ month: i ? `2026-${String(i).padStart(2, '0')}` : '2025-12', amount: 48.35 }))
	};
	const invoice = { supplier: 'EDF', number: 'XYZ260000002', date: '2026-09-02', debitDate: '2026-09-09', total: 61.5, from: '2026-08-02', to: '2026-09-01', kwh: 214, kwhPrice: 0.1847, monthly: 16.85, supplyHT: { base: 0.1312 }, subscriptionYearHT: 152.4, nextInvoice: '2026-10-02' };
	return { prm: '00000000000000', readings, syncedOn: today, invoices: [gasInvoice, invoice], gas: { pce: 'GI000000', readings: gasReadings, syncedOn: today }, home: { surface: 58, dpeClass: 'E' as const } };
}

/** Synthetic half-hour load curve of the 60 days before `today`: night standby, morning and evening use, an old freezer plugged in for the last six days (standby alert). */
function demoCurve(today: string) {
	const rand = seededRandom(145);
	const curve: Record<string, number[]> = {};
	for (let back = 60; back >= 1; back--) {
		const d = new Date(`${today}T12:00:00Z`);
		d.setUTCDate(d.getUTCDate() - back);
		curve[d.toISOString().slice(0, 10)] = Array.from({ length: 48 }, (_, i) => {
			const h = i / 2;
			const shape = 150 + (h >= 7 && h < 8.5 ? 1100 : 0) + (h >= 18 && h < 22 ? 1500 : 0) + (h >= 19 && h < 20 ? 1400 : 0) + (h >= 22 || h < 2 ? 250 : 0);
			return Math.round(shape * (0.85 + rand() * 0.3)) + (back <= 6 ? 70 : 0);
		});
	}
	return { days: curve, syncedOn: today };
}

/** Fictitious SwitchBot sensors of the demo flat (hex ids like the real ones). */
const DEMO_SENSORS = [
	{ id: 'D0C0FFEE0001', name: 'Séjour', type: 'MeterPlus', outdoor: false, battery: 86, base: 205, swing: 10, hum: 49 },
	{ id: 'D0C0FFEE0002', name: 'Chambre', type: 'Meter', outdoor: false, battery: 64, base: 188, swing: 8, hum: 54 },
	{ id: 'D0C0FFEE0003', name: 'Bureau', type: 'Meter', outdoor: false, battery: 14, base: 199, swing: 14, hum: 46 },
	{ id: 'D0C0FFEE0004', name: 'Buanderie', type: 'Hub 2', outdoor: false, battery: null, base: 176, swing: 6, hum: 58 },
	{ id: 'D0C0FFEE0005', name: 'Balcon', type: 'WoIOSensor', outdoor: true, battery: 91, base: 98, swing: 45, hum: 78 }
];

/** Fictitious Meross plugs: a metering dehumidifier plug and office plug, and a lamp plug without metering nor IP yet. */
const DEMO_PLUGS = [
	{ uuid: '2101aa00bb11cc22dd33ee44ff550001', name: 'Déshumidificateur', type: 'mss310', online: true, ip: '192.168.1.42', channel: 0 },
	{ uuid: '2101aa00bb11cc22dd33ee44ff550002', name: 'Bureau', type: 'mss310', online: true, ip: '192.168.1.43', channel: 0 },
	{ uuid: '2101aa00bb11cc22dd33ee44ff550003', name: 'Lampe de chevet', type: 'mss210', online: true, ip: null, channel: 0 }
];
const LAUNDRY_SENSOR = 'D0C0FFEE0004';

/**
 * Maison keys: five sensors (one outdoor), their readings every 5 minutes over the 26 hours before
 * `now` and 30 days of hourly means; the day follows the clock (warmest mid-afternoon), the rooms
 * drift slowly with a little noise. The laundry's humidity and the dehumidifier plug come from one
 * simulation: the air gains about 1.4 %RH an hour, loses 5 with the dehumidifier on (≈ 210 W),
 * switched by the very rule the server runs (on at 60 %, off at 50 %, 20 minutes each way), whose
 * switches fill the log. The office plug draws ≈ 65 W in work hours; 30 days of daily kWh per plug.
 * Three Miele cycles logged over the last two days.
 */
function demoMaison(now: number) {
	const rand = seededRandom(168);
	const iso = (ms: number) => new Date(ms).toISOString();
	const minute = Math.floor(now / 300_000) * 5;
	const pointAt = (s: (typeof DEMO_SENSORS)[number], m: number, noise: number): ClimatePoint => {
		const hour = new Date(m * 60_000).getHours() + new Date(m * 60_000).getMinutes() / 60;
		const day = Math.cos(((hour - 15) / 24) * 2 * Math.PI);
		const wobble = Math.sin(m / 97 + s.base);
		return [m, Math.round(s.base + s.swing * day + wobble * 3 + noise), Math.round(s.hum - (s.outdoor ? 14 : 3) * day + wobble * 2 + noise)];
	};
	const history: Record<string, ClimatePoint[]> = {};
	for (const s of DEMO_SENSORS) {
		const points: ClimatePoint[] = [];
		for (let m = Math.floor((minute - 30 * 1440) / 60) * 60; m <= minute; m += m < minute - 1560 ? 60 : 5) points.push(pointAt(s, m, rand() - 0.5));
		history[s.id] = points;
	}
	const archive: ClimateArchive = {};
	for (const [id, points] of Object.entries(history))
		for (const [m, t, h] of points.filter((p) => p[0] % 60 === 0 && p[0] < minute - 1560)) {
			const at = new Date(m * 60_000);
			const row = ((archive[id] ??= {})[localDay(m * 60_000)] ??= Array.from({ length: 48 }, () => null));
			row[at.getHours() * 2] = t;
			row[at.getHours() * 2 + 1] = h;
		}
	const readings: PlugReading[] = [];
	const humidity = new Map<number, number>();
	const rule = newRule('r-demo', LAUNDRY_SENSOR, DEMO_PLUGS[0]!.uuid);
	let log: AutomationLog = { entries: [], last: {}, held: {} };
	let rh = 57;
	let on = false;
	for (let m = minute - 1555; m <= minute; m += 5) {
		const d = decide(rule, { humidity: Math.round(rh), humidityAt: m * 60_000, plugOn: on, lastSwitchAt: log.last[rule.plugUuid]?.at ?? null, now: m * 60_000 });
		if (d.switchTo !== null) {
			on = d.switchTo;
			log = appendLog(log, { at: m * 60_000, plug: rule.plugUuid, rule: rule.id, on, humidity: Math.round(rh), reason: d.reason });
		}
		rh += on ? -0.42 : 0.1 + 0.04 * Math.sin(m / 180);
		humidity.set(m, Math.round(rh));
		const hour = new Date(m * 60_000).getHours();
		const working = (hour >= 9 && hour < 12) || (hour >= 14 && hour < 18);
		const dehumidifier = on ? 204 + Math.round(rand() * 120) / 10 : 0.4;
		readings.push({ uuid: DEMO_PLUGS[0]!.uuid, at: m * 60_000, on, watts: dehumidifier, volts: 231.4, amps: Math.round((dehumidifier / 231.4) * 100) / 100, days: [] });
		readings.push({ uuid: DEMO_PLUGS[1]!.uuid, at: m * 60_000, on: true, watts: working ? 58 + Math.round(rand() * 140) / 10 : 1.8, volts: 231.4, amps: null, days: [] });
	}
	const recent = addPoints({}, history, now);
	recent[LAUNDRY_SENSOR] = recent[LAUNDRY_SENSOR]!.map(([m, t, h]): ClimatePoint => [m, t, humidity.get(m) ?? h]);
	const dayWh = (uuid: string, day: string) => Math.round(readings.filter((r) => r.uuid === uuid && localDay(r.at) === day).reduce((sum, r) => sum + (r.watts ?? 0) * (5 / 60), 0));
	const days = (uuid: string, base: number, spread: number) =>
		Array.from({ length: 30 }, (_, i) => {
			const date = localDay(now - (29 - i) * 86_400_000);
			return { date, wh: i >= 28 ? dayWh(uuid, date) : Math.round(base + rand() * spread) };
		});
	const plugLog = addPlugReadings({}, [...readings, ...[0, 1].map((i): PlugReading => ({ uuid: DEMO_PLUGS[i]!.uuid, at: now, on: null, watts: null, volts: null, amps: null, days: days(DEMO_PLUGS[i]!.uuid, i ? 420 : 1300, i ? 160 : 900) }))], now);
	return {
		'budget:maison': { sensors: DEMO_SENSORS.map(({ id, name, type, outdoor, battery }) => ({ id, name, type, outdoor, battery })), plugs: DEMO_PLUGS },
		'budget:maison-plugs': plugLog,
		'budget:maison-rules': [rule],
		'budget:maison-log': log,
		'budget:maison-climate-recent': recent,
		'budget:maison-climate': closeHours(archive, recent, now).archive,
		'budget:miele': {
			cycles: [
				{ device: '000149000001', name: 'Lave-linge', program: 'Coton 40 °C', start: iso(now - 50 * 3_600_000), end: iso(now - 48.3 * 3_600_000), kwh: 0.62, liters: 48 },
				{ device: '000149000002', name: 'Sèche-linge', program: 'Coton prêt à ranger', start: iso(now - 48 * 3_600_000), end: iso(now - 46 * 3_600_000), kwh: 1.18, liters: null },
				{ device: '000149000001', name: 'Lave-linge', program: 'Express 20', start: iso(now - 5 * 3_600_000), end: iso(now - 4.6 * 3_600_000), kwh: 0.21, liters: 39 }
			],
			open: {}
		}
	};
}

/** Sample report (AI analysis page → Reports), self-contained like the ones Claude produces. */
const SAMPLE_REPORT = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Rapport de septembre 2026</title><style>:root{--bg:#fbfaf7;--tx:#1f1e1c;--mu:#6b6b66;--ac:#9a7b3c}@media (prefers-color-scheme:dark){:root{--bg:#1a1a19;--tx:#ecebe7;--mu:#8e8e8e;--ac:#c9a86c}}body{margin:0;padding:24px;font:14px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--tx)}h1{font-size:20px;margin:0 0 4px}p{color:var(--mu)}.k{display:flex;gap:24px;flex-wrap:wrap;margin:16px 0}.k b{display:block;font-size:20px;color:var(--tx)}.k span{color:var(--mu);font-size:12px}</style></head><body><h1>Rapport de septembre 2026</h1><p>Données de démonstration.</p><div class="k"><div><b>3 878 €</b><span>revenus</span></div><div><b>2 410 €</b><span>dépenses</span></div><div><b>38 %</b><span>taux d'épargne</span></div></div><p>Analyse, pas un conseil en investissement agréé.</p></body></html>`;

// ---------- Command line ----------

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
	const { openDataStore } = await import('../server/base.ts');
	const store = await openDataStore(DEMO_DIR, { nom: 'demo' });
	const dateArg = process.argv.find((a) => a.startsWith('--date='))?.slice('--date='.length);
	const n = store.importer(generateDemo(dateArg || undefined, Date.now()), 'démo');
	store.fermer();
	console.log(`\n  Base de démo écrite : ${n} clés dans ${DEMO_DIR} (clé « demo » dans le trousseau).`);
	if (!process.argv.includes('--ecrire-seulement')) {
		console.log(`  Lancement de l'app de démo sur http://localhost:${DEMO_PORT}\n`);
		const vite = spawn(join(APP, 'node_modules', '.bin', 'vite'), ['--port', String(DEMO_PORT), '--strictPort'], {
			cwd: APP,
			stdio: 'inherit',
			env: { ...process.env, BUDGET_DATA_DIR: DEMO_DIR, BUDGET_DB_NOM: 'demo' }
		});
		vite.on('exit', (code) => process.exit(code ?? 0));
	}
}
