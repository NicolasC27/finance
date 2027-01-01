/**
 * What changed in each version, written for the user (« Nouveautés » panel, #242). Newest first:
 * the first release is the running version. An entry with a `route` gets a « Voir » link and, while
 * its release is unseen, a « nouveau » dot on that page in the navigation. Never real amounts or
 * names here: the file is published.
 */

export interface ChangelogEntry {
	text: string;
	route?: string;
	/** CSS selector of what changed on that page, ringed after « Voir » (else the page header). */
	target?: string;
}

export interface Release {
	version: string;
	date: string;
	title: string;
	entries: readonly ChangelogEntry[];
}

export const CHANGELOG: readonly Release[] = [
	{
		version: 'v43',
		date: '2027-01-01',
		title: 'Chiffres 2027 et lecture sur téléphone',
		entries: [
			{ text: 'Impôt : le barème des revenus 2026 est celui de la loi de finances publiée le 31 décembre, plus celui du projet.', route: '/impot' },
			{ text: 'Chiffres officiels 2027 : flat tax crypto, plafond de la Sécurité sociale du plan d’épargne et taux d’usure du 1er trimestre sont à jour.', route: '/simulateur' },
			{ text: 'Téléphone : le titre de l’accueil reprend toute la largeur, Portage ne déborde plus, et les pièces de Maison, les factures d’Énergie et les années du Bilan se lisent sans chevauchement.', route: '/' },
			{ text: 'Portage : la page s’ouvre en haut, et les dates de l’an dernier tiennent dans les notes de frais et dans « Mois par mois ».', route: '/portage' },
			{ text: 'Maison : la courbe d’humidité passe sous les chiffres de chaque pièce au lieu de les traverser.', route: '/maison' }
		]
	},
	{
		version: 'v42',
		date: '2026-11-10',
		title: 'Plan d’épargne et synchronisation des avantages',
		entries: [
			{ text: 'Serveur de la maison : la reconnexion d’une banque revient bien dans l’app sur budget.maison, et les scripts ameli, Interépargne et Envies ainsi que l’extension Envies envoient vers budget.maison (réinstalle-les une fois depuis leur page).', route: '/' },
			{ text: 'Serveur de la maison : l’app tourne dans Docker et s’ouvre en HTTPS sur budget.maison depuis le PC ou le téléphone, comme les autres services du serveur qui ont chacun leur nom en .maison.', route: '/' },
			{ text: 'Serveur de la maison : l’app peut tourner sur un serveur du réseau local (ou par VPN) et s’ouvrir depuis n’importe quel appareil derrière un mot de passe ; sur le PC, localhost reste sans mot de passe.', route: '/' },
			{ text: 'Bulletin AXA : le n° de sécurité sociale s’accepte avec ses 13 chiffres seuls (la clé devient facultative), et il s’enregistre aussi au clic sur « Remplir le bulletin ».', route: '/simulateur' },
			{ text: 'Bulletin AXA : ton n° de sécurité sociale se saisit une fois, reste dans le trousseau du système (jamais dans tes données) et se remplit sur le bulletin ; l’app n’en montre que les deux derniers chiffres.', route: '/simulateur' },
			{ text: 'Simulateur › Portage salarial : « Bulletin AXA » remplit et signe le bulletin de versement 42d avec ton virement par plan et par fonds ; tes coordonnées se saisissent une fois et restent dans tes données chiffrées ; envoi à InfoPortage sur ta confirmation.', route: '/simulateur' },
			{ text: 'Analyse › Épargne par mois : le mois en cours ne déforme plus le graphique ; l’échelle suit les mois complets, et une barre du mois en cours qui dépasse est coupée au bord avec son montant écrit au-dessus.', route: '/analyse' },
			{ text: 'Changement de page : la nouvelle page apparaît sur place avec une mise au point (de légèrement flou à net), sans se superposer à l’ancienne ni glisser, et le surlignage du menu glisse jusqu’à la page ouverte ; le bandeau du solde ne bouge plus et les graphiques ne se redessinent plus après coup.', route: '/' },
			{ text: 'Patrimoine : à côté d’une fiche ouverte, plus d’escalier dans la colonne — « Disponible » garde son montant et ses flèches qui sautent d’un déblocage à l’autre ; les « +N € » de l’escalier ne se chevauchent plus, la tête de fiche dit en une phrase quand l’argent est accessible, et la fiche Crypto montre ses positions et sa courbe.', route: '/patrimoine' },
			{ text: 'Mise à jour automatique : tant que l’app est ouverte, chaque compte relié est relu toutes les 30 min (la banque toutes les 6 h), et une seule notification, sur demande dans Réglages › Connexions, dit ce qui est arrivé — chèques culture crédités, opérations à valider, compte à reconnecter.', route: '/' },
			{ text: 'Transactions : le panneau d’une opération glisse depuis la droite et repart de même, la liste lui fait place au même rythme, et passer d’une opération à l’autre ne fait plus sauter le contenu.', route: '/transactions' },
			{ text: 'Transactions s’ouvre sur le mois en cours. Dans le sélecteur de période, « À l’ouverture » permet de préférer la dernière période regardée ou tout l’historique.', route: '/transactions' },
			{ text: 'Échéancier : « Passé » tient en une ligne et s’ouvre en entier au clic, au lieu d’une petite liste à faire défiler.', route: '/echeancier' },
			{ text: 'Avantages : le solde des chèques culture additionne tous les portefeuilles Culture de Swile. Un nouveau crédit ouvre un portefeuille à part, avec sa propre date de validité, et seul le premier était compté.', route: '/avantages' },
			{ text: 'Design Instrument (Carbone et Craie) : les titres de blocs retrouvent leurs petites capitales numérotées, les gains reprennent le vert du design, la phrase d’en-tête suit sa typographie, le bandeau de solde en double disparaît et les petits libellés du haut sont plus lisibles.', route: '/' },
			{ text: 'Simulateur : survole un exemple pour voir son effet avant de l’ajouter, la courbe porte ses valeurs et l’écart se teinte ; Analyse IA et Envies : les notices se replient une fois branchées, la question et la liste prennent la page.', route: '/simulateur' },
			{ text: 'Voiture : le coût par mois en une barre sous la voiture, reliée au détail par poste, et les liens de cote rangés dans un encart discret. Maison : chaque pièce dessine son humidité et sa température en couleur sur 24 h, avec la plage du déshumidificateur ; le pointeur lit toutes les pièces à la même heure.', route: '/maison' },
			{ text: 'Crypto : une couleur par actif (tableau, courbe, ventes), le tableau des positions suit la date survolée sur la courbe et allume l’actif qui a le plus bougé ce jour-là ; Patrimoine : la courbe a ses deux bouts écrits et survoler une ligne allume sa part sur l’escalier « Disponible ».', route: '/crypto' },
			{ text: 'Portage, Impôt et Rapport : une seule alerte à la fois sur Portage (virements reçus en vert, impôt attendu en encre), barres de l’Impôt unifiées avec survol qui relie le montant, sa barre et son étape, et couverture du Rapport qui porte les quatre chiffres du mois, chapitres titrés en serif avec leur chiffre clé.', route: '/rapport' },
			{ text: 'Budget : des barres plus lisibles à la couleur de chaque enveloppe, le rythme du mois en un seul trait à travers le quotidien avec la marge sous le rythme en vert ; À traiter : chaque touche prend la couleur de sa catégorie et celle que l’IA propose se remplit.', route: '/budget' },
			{ text: 'Échéancier : la bande du mois en pleine couleur (hachuré = pas encore au relevé), le solde prévu tracé par-dessus jusqu’à la veille de la paie, et bande et listes qui se répondent au survol ; le début du mois déjà passé s’affiche sous « Ce mois ».', route: '/echeancier' },
			{ text: 'Accueil : le Fil du mois monte sur le premier écran et dessine le cumul des dépenses face au mois précédent ; survoler un jour lit ce jour et réécrit la phrase du mois, et « À faire ce mois » se replie sur deux lignes.', route: '/' },
			{ text: 'Transactions : huit opérations visibles dès l’ouverture — « À venir » replié sur la ligne de saisie, et la frise des mois, montée à côté du titre, prend les couleurs des trois premières catégories de chaque mois ; pointer une couleur l’allume sur tous les mois.', route: '/transactions' },
			{ text: 'Les cartes s’arrêtent où finit leur contenu : avec le zoom de l’app, chaque carte des pages en tuiles gardait un tiers de vide en bas.', route: '/analyse' },
			{ text: 'Titres des cartes en minuscules, plus lisibles, sans le point ni les majuscules espacées qui rendaient toutes les cartes identiques.', route: '/' },
			{ text: 'Couleurs : un bleu plus vif sur Porcelaine et, sur les huit thèmes, un vert pour les bonnes nouvelles (revenu reçu, solde positif, gain). Le bleu ne dit plus que « sélectionné » ou « cliquable ». Les mois d’Énergie gardent la couleur de leur énergie.', route: '/analyse' },
			{ text: 'Analyse, Échéancier et Transactions disent leur conclusion en une phrase sous le titre. Sur l’Accueil, les trois chiffres clés sont plus grands, centimes en petit.', route: '/analyse' },
			{ text: 'Analyse : survole un mois de « Épargne par mois », les chiffres de la carte et la phrase du haut passent sur ce mois, puis reviennent à la moyenne.', route: '/analyse', target: '[data-block="analyse:savings"]' },
			{ text: 'Réparations : le sommaire du Rapport reste visible en défilant, plus de texte qui se chevauche dans les factures d’Énergie, le Bilan a ses couleurs de nuit sur les thèmes sombres, et Portage ne met en rouge que la prochaine chose à faire.', route: '/rapport' },
			{ text: 'Analyse : « Où va l’argent » a sa frise des mois. Glisse dessus pour choisir les mois à regarder, clique un mois pour le voir seul ; ↺ revient à la période de la page. La frise se masque dans les options du bloc.', route: '/analyse', target: '[data-block="analyse:flows"]' },
			{ text: 'Nouvelle page « Bilan » (menu Comprendre, G puis Q), dessinée comme une carte marine : ce qui entre et sort chaque mois, les 12 derniers mois puis la trajectoire du patrimoine sur 10 ans qui se trace à l’ouverture, avec sa fourchette. Une barre à deux poignées répartit l’épargne mensuelle entre livret, actions et crypto et redessine la route ; une barre montre où va chaque centaine d’euros gagnée, « Points à surveiller » ce que l’app relève avec ses seuils (coussin, argent qui dort, crédit plus cher que le livret, part de crypto, catégories qui dérivent)', route: '/bilan', target: '[data-review]' },
			{ text: 'Bilan : « La lecture de l’IA » commente ces chiffres par le relais local — dépenses, épargne, placements, points d’attention et 1 à 3 choses à faire d’abord. L’IA ne reçoit que les chiffres de la page et toute phrase citant un montant que l’app n’a pas calculé est écartée. Relancer le relais IA une fois après la mise à jour', route: '/bilan', target: '[data-review] .pilot' },
			{ text: 'Patrimoine › Essentiel : curseur « Disponible… » au-dessus du tableau, dessiné comme un escalier — une marche par date de déblocage de l’épargne salariale, puis la retraite. Glisser sur la courbe (ou ← →) additionne ce qui peut être sorti à cette date, aux valeurs d’aujourd’hui, et estompe les lignes qui ne le peuvent pas ; ↺ revient à aujourd’hui', route: '/patrimoine', target: '[data-we-cursor]' },
			{ text: 'Patrimoine › Essentiel : la fiche des comptes courants et celle des livrets montrent les 10 derniers mouvements de ces comptes ; un clic sur une ligne ouvre l’opération dans Transactions', route: '/patrimoine', target: '[data-wealth-essential]' },
			{ text: 'Patrimoine › Essentiel : un clic sur une ligne ouvre sa fiche à côté du tableau, sans fenêtre par-dessus — le tableau se range en colonne et le vrai bloc s’affiche à droite, modifiable sur place (pointer un solde, corriger une mensualité, importer un avis…). ↑ et ↓ passent d’une fiche à l’autre, Échap referme ; « Projection », « Rendement réel » et « Biens » s’ouvrent de la même façon', route: '/patrimoine', target: '[data-wealth-essential]' },
			{ text: 'Patrimoine : vue « Essentiel » en un écran — le patrimoine net, sa courbe sur 12 mois et un seul tableau « Ce que j’ai » avec une ligne par poche (comptes, livrets, crypto, épargne salariale, crédits, impôt à venir), quand l’argent est disponible, et des barres en escalier qui s’arrêtent sur le patrimoine net. « Détails » garde la page complète, bloc par bloc', route: '/patrimoine', target: '[data-wealth-essential]' },
			{ text: 'Calculatrice flottante sur toutes les pages (touche =, icône du menu, palette) : elle reste ouverte d’une page à l’autre et par-dessus une fenêtre, garde un ruban des calculs, et lit « 1 234,56 », « 850 + 20 % » ou « 20 % de 1500 ». Dans un champ de montant, = calcule puis écrit le résultat dans le champ ; Alt+clic sur un montant de la page l’ajoute au calcul' },
			{ text: 'Calculatrice : tes chiffres par leur nom — « tjm × 20 », « solde − 500 », « reste », « paie »… La liste se propose pendant la frappe (Tab complète) ou par le bouton de l’en-tête' },
			{ text: 'Calculatrice : conversions du portage — net( ) donne le salaire net d’un chiffre d’affaires, ca( ) l’inverse, jours( ) les jours de travail que coûte une dépense' },
			{ text: 'Calculatrice : surligne du texte sur une page, elle affiche la somme et la moyenne des montants sélectionnés ; un clic envoie la somme dans le calcul' },
			{ text: 'Calculatrice : « → dépense » ouvre la saisie d’une dépense avec le résultat comme montant' },
			{ text: 'Patrimoine › Épargne salariale : la carte se met à jour toute seule depuis Natixis Interépargne — total, fonds, parts, dates de disponibilité et montant versé — dès que tu ouvres le site connecté (script « Budget — Interépargne »). Un avis PDF importé après garde la main', route: '/patrimoine', target: '[data-interepargne]' },
			{ text: 'Patrimoine › Épargne salariale : un script Tampermonkey « Budget — Interépargne » envoie à l’app ce que le site Natixis Interépargne affiche une fois connecté (épargne du jour, mouvements, historique), sans rien demander de plus au site. Première étape : la lecture est gardée dans le coffre, la mise à jour des montants suivra', route: '/patrimoine', target: '[data-interepargne]' },
			{ text: 'Simulateur du plan d’épargne : chaque fonds indique son niveau de risque (sur 7), la durée conseillée et ses frais annuels, du plus prudent au plus risqué ; une note signale que la gestion par défaut du PERECO-I est calée sur la retraite et propose le fonds monétaire en un clic', route: '/simulateur', target: '#plan-epargne' },
			{ text: 'Simulateur du plan d’épargne : la sortie du PERECO-I se termine par « Net pour l’achat », ce qu’il te reste après l’impôt sur ton virement et les prélèvements sur les gains, pour une durée et un rendement que tu choisis (0 % par défaut)', route: '/simulateur', target: '[data-savings-exit]' },
			{ text: 'Simulateur du plan d’épargne : « Ce que le mois permet » retire aussi tes vraies notes de frais du mois d’avant (remboursées avec la paie) et tes demandes Wawashi en attente avec leurs 5 % de frais, au lieu de s’en tenir aux parts habituelles', route: '/simulateur', target: '[data-savings-room]' },
			{ text: 'Simulateur du plan d’épargne : la sortie du PERECO-I (retraite ou achat de la résidence principale) est chiffrée — pas d’impôt sur l’abondement, ton virement déduit imposé à la tranche que tu choisis, et ce que la déduction te laisse au bout du compte', route: '/simulateur', target: '[data-savings-tax]' },
			{ text: 'Simulateur : une vue « Portage salarial » avec le plan d’épargne, qui compare le même chiffre d’affaires en salaire ou en abondement (PEI ou PERECO-I) : ce que tu verses, ce qui est placé, le salaire net en moins et le gain, avec la fenêtre de versement, le plafond restant et les deux plans côte à côte', route: '/simulateur', target: '#plan-epargne' },
			{ text: 'Simulateur du plan d’épargne : le gain est aussi donné en pourcentage du salaire net auquel tu renonces', route: '/simulateur', target: '[data-savings-band]' },
			{ text: 'Banques : « Oublier l’application Enable Banking » demande confirmation et dit ce qu’il fait (toutes les banques déconnectées, clé effacée) au lieu d’agir au premier clic' },
			{ text: 'Simulateur du plan d’épargne : « Optimiser avec l’IA » propose en un clic le réglage qu’elle choisirait parmi ceux que l’app a chiffrés (paie, virement, impôt, compte, échéances à venir) et dit pourquoi, ou réponds à ta propre question ; « Appliquer » règle les curseurs et épingle l’ancien réglage pour comparer', route: '/simulateur', target: '[data-savings-ai]' },
			{ text: 'Simulateur du plan d’épargne : « Épingler » garde un réglage en mémoire et chaque chiffre montre ensuite l’écart avec lui ; « Copier les consignes » copie le mail en un clic', route: '/simulateur', target: '[data-savings-band]' },
			{ text: 'Simulateur du plan d’épargne : « Ce que le mois permet » refait le calcul du mois (jours travaillés, frais, réserve, chèques, abondement) et dit ce qu’il reste pour ta paie ; « Consignes à envoyer » écrit le mail avec les montants ; un fonds par plan ; la page tient sur un écran en grand, les cartes de référence se replient', route: '/simulateur', target: '[data-savings-room]' },
			{ text: 'Simulateur du plan d’épargne : les deux plans dans la même simulation, avec un montant à saisir et un curseur chacun, des montants à viser d’un clic (maximum, solde d’impôt à zéro, sortie de tranche, paie du mois à zéro), un bandeau de résultat daté en haut et le solde du compte attendu après le virement', route: '/simulateur', target: '[data-savings-band]' },
			{ text: 'Plan d’épargne : les droits d’entrée de chaque fonds et les frais fixes sont comptés ; l’abondement est pris sur la paie du mois des consignes et le versement se vire au début du mois suivant ; un versement noté baisse la paie attendue de l’Échéancier et l’estimation de la page Impôt, et l’Accueil rappelle le virement', route: '/simulateur', target: '[data-savings-plan]' },
			{ text: 'Simulateur du plan d’épargne : une carte « Impôt » donne l’impôt de l’année et le solde à régler l’an prochain, sans et avec le versement (prélèvement à la source en moins et versement déductible du PERECO-I compris) ; « Quand l’argent bouge » date la paie en moins, le virement, le solde d’impôt et le retour de l’argent ; marge avant que le salaire fasse mieux', route: '/simulateur', target: '[data-savings-tax]' },
			{ text: 'Avantages : un bouton « Synchroniser » lit en un clic tous les comptes de la page (Swile, Wawashi, InfoPortage), dit de quand date la lecture la plus ancienne et résume ce que chacun a rapporté', route: '/avantages', target: '[data-benefits-sync]' },
			{ text: 'À faire ce mois : un rappel pendant la fenêtre de versement du plan d’épargne (du 5 au 20, sauf janvier et décembre) et un autre pour le formulaire des chèques cadeaux avant le 15 novembre', route: '/' }
		]
	},
	{
		version: 'v41',
		date: '2026-11-10',
		title: 'Impôt : PER, fourchette et année fiscale',
		entries: [
			{ text: 'Partout : la reconnaissance des marchands est environ trente fois plus rapide, avec exactement les mêmes catégories ; les pages se recalculent plus vite après un import ou un changement de catégorie', route: '/budget' },
			{ text: 'Impôt : les « + », le changement d’année et les saisies répondent tout de suite (les opérations de l’année ne sont plus relues à chaque clic)', route: '/impot', target: '.more-btn' },
			{ text: 'Impôt : « N % lu » dit quelle part de l’estimation vient de documents ; sous 80 % le montant porte un ≈, et un lien nomme la saisie qui la ferait le plus monter', route: '/impot', target: '[data-tax-reliability]' },
			{ text: 'Accueil : la tâche « mettre de côté pour l’impôt » et la tuile Impôt suivent l’année en cours, plus celle affichée sur la page Impôt', route: '/' },
			{ text: 'Impôt : une carte « le moment » dit la seule chose à faire maintenant ; en novembre et décembre, ce qui expire le 31 (PER, emploi à domicile, ventes crypto sous le seuil), au printemps la déclaration, l’été l’avis', route: '/impot', target: '[data-tax-moment]' },
			{ text: 'Impôt : le curseur « Et si » propose ta réserve de portage versée en salaire, et va maintenant au-delà de la tranche suivante', route: '/impot', target: '[data-tax-reserve]' },
			{ text: 'Impôt : vue « essentiel » par défaut, montants à l’euro et phrases raccourcies ; un « + » par carte ouvre le tableau des mois, le calcul ligne par ligne, le détail crypto et les cases de la déclaration (ouvertes toutes seules d’avril à juin)', route: '/impot', target: '.more-btn' },
			{ text: 'Impôt : le curseur « Et si » va dans les deux sens ; vers la gauche, un versement sur un PER, avec l’impôt économisé, l’effort réel et le versement qui vide ta tranche. « Versements PER » dans Saisies remplit la case 6NS', route: '/impot', target: '.what-if' },
			{ text: 'Impôt : sous le montant à payer, la fourchette selon ta fiche de paie la plus basse et la plus haute de l’année', route: '/impot' },
			{ text: 'Échéancier : le solde estimé de l’impôt y figure dès maintenant (≈, septembre à décembre), avant même l’avis', route: '/echeancier' },
			{ text: 'Impôt : les saisies passent dans le panneau de droite (bouton « Saisies ») et une frise montre où en est l’année fiscale : revenus, déclaration, avis, solde', route: '/impot', target: '[data-tax-timeline]' },
			{ text: 'Impôt : les mois en barres (pleines = fiche lue, hachurées = estimé, min et max marqués), le tableau reste derrière le « + »', route: '/impot', target: '[data-tax-months]' },
			{ text: 'Impôt : les cases de la déclaration en grille, comme sur le formulaire ; un clic copie le montant', route: '/impot', target: '[data-tax-boxes]' },
			{ text: 'Impôt : à côté de l’avis reçu, l’écart avec ce que l’app avait estimé', route: '/impot' },
			{ text: 'Impôt : le taux de la ligne France Travail suit ce qui a vraiment été prélevé', route: '/impot' }
		]
	},
	{
		version: 'v40',
		date: '2026-11-09',
		title: 'Budget, CRA, Patrimoine, Crypto et Envies',
		entries: [
			{ text: 'Envies : un cœur sur les pages produit, un clic et c’est gardé, installé d’un clic dans Tampermonkey', route: '/envies', target: '[data-wish-install]' },
			{ text: 'Envies : un bouton à glisser dans les favoris pour garder un produit depuis Firefox, sans compte', route: '/envies', target: '[data-wish-bookmark]' },
			{ text: 'Envies : garde un produit depuis le navigateur, il refroidit trente jours avant de te redemander', route: '/envies' },
			{ text: 'Crypto : ton portefeuille face à un jumeau des mêmes apports, en BTC, Livret A ou euros', route: '/crypto' },
			{ text: 'Crypto : glisse sur la courbe pour revoir tes positions à n’importe quelle date', route: '/crypto' },
			{ text: 'Crypto : simule une vente en glissant sur chaque actif, impôt et répartition en direct', route: '/crypto' },
			{ text: 'Crypto : la journée du marché en une phrase, le détail par actif en un clic', route: '/crypto' },
			{ text: 'Crypto : ce que l’argent envoyé vers la carte vaudrait aujourd’hui', route: '/crypto' },
			{ text: 'Patrimoine : une seule frise à balayer, hier et demain, et un escalier de ce que tu peux toucher', route: '/patrimoine' },
			{ text: 'Chèques culture : la demande est suivie jusqu’au crédit, une relance est prête si rien n’arrive', route: '/avantages', target: '[data-culture-tracking]' },
			{ text: 'Chèques culture : ton solde et ta dépense habituelle sont repérés sur le carnet', route: '/avantages', target: '[data-culture-request]' },
			{ text: 'Accueil : du 5 au 15, la même demande de chèques que le mois d’avant en deux gestes', route: '/' },
			{ text: 'Chèques culture : simule la part à céder à un proche face au salaire net', route: '/avantages', target: '[data-culture-request]' },
			{ text: 'CRA : le mois est déjà rempli, un glissé enlève les jours, le PDF signé sort en un clic', route: '/cra' },
			{ text: 'Avantages : du 5 au 15, la demande de chèques culture se prépare signée et part en un clic', route: '/avantages', target: '[data-culture-request]' },
			{ text: 'Budget : les enveloppes deviennent un tableau, chaque budget se tape au montant exact', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Budget : glisse une barre, elle devient une règle graduée avec des crans sur ta moyenne, le mois dernier et ta dépense', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Budget : pendant un réglage, des pastilles rejouent ce montant sur tes derniers mois', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Budget : amène la règle sur une autre ligne pour transférer entre deux enveloppes, et vois ce qui reste à répartir', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Budget : une ligne dit combien de mois ton réglage fait gagner ou perdre sur ton objectif', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Budget : les prélèvements à venir sont déjà réservés sur les enveloppes', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Budget : un bouton propose toutes les enveloppes, à valider ligne par ligne', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Impôt : les salaires classés « Salaire / prime » par la banque sont comptés', route: '/impot' },
			{ text: 'Infobulles : elles attendent que la souris soit vraiment arrêtée' }
		]
	},
	{
		version: 'v39',
		date: '2026-11-09',
		title: 'Impôt repensé, soldes vérifiés',
		entries: [
			{ text: 'Raccourcis : l’aide-mémoire (touche ?) s’ouvre de nouveau' },
			{ text: 'Import : le CSV d’activité Krak est reconnu, et le remappage montre toutes les lignes et toutes les erreurs', route: '/transactions' },
			{ text: 'Banques connectées : un ✓ ou l’écart entre le solde de la banque et celui de l’app' },
			{ text: 'Notes de frais : une jauge du remboursement attendu ce mois', route: '/portage' },
			{ text: 'Transactions : ce que la Sécu a remboursé et ce qui reste, sur une dépense santé', route: '/transactions' },
			{ text: 'Santé : l’attestation de droits est signalée après 3 mois', route: '/sante' },
			{ text: 'Repas Swile : un trait de fin de mois sur les jours de repas', route: '/avantages' },
			{ text: 'Impôt : une jauge montre ce qui est déjà mis de côté', route: '/impot' },
			{ text: 'Accueil : cocher « mis de côté pour l’impôt » le retire du reste du budget et l’inscrit dans l’Échéancier', route: '/' },
			{ text: 'Accueil : s’il reste de l’impôt à payer en septembre, la liste du mois dit combien mettre de côté', route: '/' },
			{ text: 'Impôt : la simulation donne le taux de prélèvement qui éviterait de payer en septembre', route: '/impot' },
			{ text: 'Impôt : un clic place le curseur juste avant la tranche suivante', route: '/impot' },
			{ text: 'Impôt : un curseur « Et si je gagnais » montre l’impôt en plus, sans rien enregistrer', route: '/impot' },
			{ text: 'Impôt : page refaite, le résultat d’abord, le barème en règle graduée', route: '/impot' },
			{ text: 'Avantages : tu peux revendre une partie d’une carte à un prix choisi, le reste compte comme ta dépense', route: '/avantages' },
		]
	},
	{
		version: 'v38',
		date: '2026-11-08',
		title: 'Transactions repensées, banques connectées',
		entries: [
			{ text: 'Ctrl+Z annule aussi les divisions, les opérations masquées à l’écran, les revues et les recherches enregistrées' },
			{ text: 'Raccourci G puis G : retour à la page d’avant, avec ses filtres et sa position' },
			{ text: 'Menu du haut : quand la place manque, il garde visibles les pages que tu ouvres le plus' },
			{ text: 'Menu du haut : sur un écran étroit, les pages sans place passent sous « Plus », plus aucun mot coupé' },
			{ text: 'Transactions : la barre de recherche reste en haut quand tu défiles, et la frise des mois devient une fine bande qui se déplie au survol', route: '/transactions' },
			{ text: 'Transactions : le rail des dates n’apparaît qu’une fois la frise passée, et le solde n’est plus affiché deux fois', route: '/transactions' },
			{ text: 'Transactions : tous les montants s’alignent sur le bord droit du tableau, et le libellé profite de la place libre', route: '/transactions' },
			{ text: 'Transactions : le panneau de détail laisse le menu du haut entier', route: '/transactions' },
			{ text: 'Transactions : détails techniques rangés sous « Détails » dans le panneau, suggestions plus discrètes', route: '/transactions' },
			{ text: 'Portage : bloc « Documents InfoPortage », un tableau par mois de paie (fiche de paie, compte d’activité, note de frais). Un clic ouvre le PDF avec, à côté, tout ce que l’app en a lu, pour vérifier ; « non lu » signale un PDF jamais importé ; « Tout récupérer » rapatrie tous les mois que le portail garde.', route: '/portage' },
			{ text: 'Sauvegarde : « Classeur Excel de secours » (opérations et catégories, budget par mois, paies, notes de frais, santé) et CSV des opérations, lisibles même sans l’app (Réglages › Sauvegarde ou Ctrl+K).', route: '/' },
			{ text: 'Fenêtre des documents plus grande, avec « Agrandir » en plein écran ; le PDF se déplace en le glissant à la souris, Ctrl + molette pour zoomer, « Largeur » ou « Page entière ».', route: '/portage' },
			{ text: 'Sauvegarde : copie automatique dans le cloud (Google Drive, OneDrive, Dropbox… via rclone) de la sauvegarde chiffrée par ta phrase secrète : le fichier à jour plus une copie par jour, 7 gardées ; « Tester la restauration » relit la copie du cloud et vérifie qu’elle se déchiffre (avec ta phrase si tu la tapes).', route: '/' },
			{ text: 'Accueil : « À faire ce mois » rassemble les tâches du mois (PDF à importer, achats à confirmer, note Lucca à valider, télétravail à déclarer, achats pro, ameli, copie cloud) avec un bouton pour y aller et « ✓ fait ».', route: '/' },
			{ text: 'Portage : « À déclarer » liste les achats carte chez des commerçants que tu déclares d’habitude mais qui ne sont dans aucune note, avec « Brouillon » Lucca ; le télétravail du mois se prépare en un clic, justificatif compris.', route: '/portage' },
			{ text: 'Fenêtre « Vérifier » : « ✗ » à côté d’une valeur mal lue la signale ; le rapport se copie depuis Portage › Documents.', route: '/portage' },
			{ text: 'Impôt : « Ta déclaration case par case » (1AJ, 1AP, 8HV, 7DB) avec les montants tirés de tes fiches de paie et relevés, ≈ quand c’est estimé, et « Copier ».', route: '/impot' },
			{ text: 'Portage › Documents : « Dossier location » range dans un ZIP tes 3 dernières fiches de paie et ton attestation de droits, avec la liste de ce qu’il reste à ajouter.', route: '/portage' },
			{ text: 'Corrections après la revue de toute l’app : prévisions de solde et « avant la paie » plus justes, périodes de paie avec un salaire versé en avance, Krak au jour de Paris, une même opération sur deux comptes n’est plus perdue à l’import, plus de déconnexion Swile en double lecture.', route: '/' },
			{ text: 'Sauvegarde : « Classeur vivant » (.xlsx) qui calcule tout seul, même sans l’app : tableau de bord avec choix du mois (revenus, dépenses, taux d’épargne, reste du budget, projection, 5 plus grosses dépenses, 12 mois, 2 graphiques), 36 mois en carte de chaleur, simulateur (réduire une catégorie, date d’un objectif, intérêts composés) ; une opération tapée dans l’onglet Opérations compte aussitôt.', route: '/' },
			{ text: 'Crypto : plus-values 2026 au PFU de 31,4 % (CSG à 10,6 %) ; 2025 aussi, à confirmer avec ton avis.', route: '/crypto' },
			{ text: 'Impôt : les plus-values crypto de l’année (12,8 % d’impôt + prélèvements sociaux, exonération sous le seuil des ventes), le total avec la crypto, ce qui tombe sur l’avis de l’été, et les cases 3AN / 3BN et 8UU (compte Kraken à l’étranger, formulaire 3916-bis).', route: '/impot' },
			{ text: 'Banque connectée (Imports) : ton Crédit Mutuel par l’accès officiel des banques (DSP2, via Enable Banking), en lecture seule. Tu valides sur la page de ta banque et tu recolles l’adresse où elle te renvoie, puis les opérations arrivent seules toutes les 6 h quand tu ouvres Transactions, vérifiées comme un import et sans doublon avec tes CSV ; accès valable 180 jours.', route: '/transactions' },
			{ text: 'Banques connectées : une carte par banque (logo, solde, anneau du temps d’accès qui reste) et une fenêtre pour ajouter une banque en 3 étapes ; au retour de la banque, Ctrl+V n’importe où dans la fenêtre finit la connexion.', route: '/transactions' },
			{ text: 'Alma : tes paiements en plusieurs fois sont reconnus dans tes relevés (prélèvements « ALMA ») ; pour un achat en cours, dis une fois en combien de fois et les échéances suivantes apparaissent en « 2/3 · à venir » dans Transactions et l’Échéancier, avec le reste à payer sur la carte Alma (Imports).', route: '/transactions' },
			{ text: 'À faire ce mois : « Importer le relevé Krak » dès qu’un mois manque (tes dépenses Krak n’arrivent que par ce PDF) ; « Importer » ouvre les imports.', route: '/' },
			{ text: 'Transactions plus légères (bouton Affichage, tout réglable) : catégorie en texte coloré, badge de compte seulement s’il change, un en-tête par jour avec son total, une seule colonne de montant, lignes Swile allégées. Nouvelle vue « Fil » : un bloc par jour avec logos, dépense du jour comparée à ta journée habituelle et échéances à venir repliées en haut.', route: '/transactions' },
			{ text: 'Transactions : filtres actifs en pastilles colorées, note / masquer / supprimer au survol d’une ligne, gros montants en gras et petite monnaie atténuée, fiche dépliée avec l’historique du commerçant à droite ; logos Paddle et Roon, Wise reconnu à son adresse.', route: '/transactions' },
			{ text: '« À trier » devient « À traiter » : en plus des opérations à classer, tout ce qui attend une décision au même endroit (achat Alma à préciser, montant inhabituel, achat pro à déclarer, saisie absente du relevé), chacun réglé en un clic ; le badge du menu compte le tout.', route: '/trier' },
			{ text: 'Réglages Énergie, Maison, Crypto et Analyse IA : tes comptes reliés en cartes en tête (état, ce qui manque), un clic amène au réglage du compte ; chargements en squelettes au lieu de « … ».', route: '/energie' },
			{ text: 'Réglages › Connexions : tous tes comptes en cartes, banques connectées et comptes Portage compris.' },
			{ text: 'Bandeau du solde en haut de chaque page : solde, ce qui restera le jour de la paie, reste du budget ; un clic mène à la page, « × » le masque (Réglages › Apparence pour le remettre).', route: '/budget' },
			{ text: 'Couleur d’accent au choix (Réglages › Apparence › Accent), par-dessus les thèmes, en clair comme en sombre.' },
			{ text: 'Les totaux disent de quoi ils sont faits : au survol du dépensé, du reste du budget et du bandeau du solde, le détail par enveloppe, par compte ou par prélèvement.', route: '/budget' },
			{ text: 'Graphiques harmonisés : dépenses en gris encre partout, la couleur d’accent pour la sélection, le jour en cours et les revenus.', route: '/transactions' },
			{ text: 'Revue de la semaine (Accueil) : 5 cartes à faire défiler, la semaine comparée à d’habitude, la plus grosse dépense, la catégorie qui bouge, la semaine prochaine et ce qui attend une décision ; une pastille l’annonce le week-end.', route: '/' },
			{ text: 'Portage › ⚙ : tes comptes reliés (InfoPortage, Swile, Wawashi, Lucca) en cartes avec leur fraîcheur et ce qui manque ; un clic ouvre une fenêtre pour te connecter, lire ou oublier, et « Tout relire » les lit tous d’un coup.', route: '/portage' },
			{ text: 'Rapport du mois : ligne Santé (payé par la Sécu, franchises, cumul de l’année) quand le module Santé a des données.', route: '/rapport' },
			{ text: 'Transactions : avec un seul compte affiché, le solde en fin de journée sur l’en-tête du jour (ou dans une colonne Solde).', route: '/transactions' },
			{ text: 'Transactions : ↻ sur les prélèvements récurrents, avec la prochaine date et la hausse de prix au survol.', route: '/transactions' },
			{ text: 'Transactions › Affichage : « Regrouper les achats répétés » replie les achats d’un commerçant dans le mois en une ligne (« Lidl × 4 »).', route: '/transactions' },
			{ text: 'Transactions : les opérations arrivées depuis ta dernière visite ont un liseré, et « N nouvelles » les liste.', route: '/transactions' },
			{ text: 'Transactions : une recherche affiche son bilan (nombre, net, moyenne par mois, la plus grosse, la dernière).', route: '/transactions' },
			{ text: 'Transactions › Ce qui change : ce mois-ci contre le mois d’avant, commerçant par commerçant (nouveaux, en hausse, disparus).', route: '/transactions' },
			{ text: 'Transactions : le moyen de paiement en petite icône (carte, sans contact, prélèvement, virement, retrait, chèque, PayPal) ; un clic liste seulement celui-là.', route: '/transactions' },
			{ text: 'Diviser une opération (clic droit › Diviser…) : un achat en plusieurs catégories, le budget compte chaque part.', route: '/transactions' },
			{ text: 'PayPal : la ligne « PAYPAL » de la banque ou de la carte Krak montre la vraie boutique (logo, catégorie), et l’achat n’est compté qu’une fois.', route: '/transactions' },
			{ text: 'Transactions : barre des dates à droite (essai), un clic sur un mois y mène directement, quelle que soit la page.', route: '/transactions' },
			{ text: 'Transactions › Affichage : modèles Compact, Équilibré, Détaillé, une ligne exemple où l’on clique sur ce qu’on veut voir, les réglages en trois groupes.', route: '/transactions' },
			{ text: 'Transactions : « doublon ? » sur deux débits du même commerçant et du même montant à 2 jours d’écart ; un clic dit que c’est normal.', route: '/transactions' },
			{ text: 'Transactions › Par commerçant : une ligne par commerçant (achats, total, moyenne, 12 mois, dernière fois).', route: '/transactions' },
			{ text: 'Transactions : les prélèvements des 7 prochains jours en gris au-dessus de la liste.', route: '/transactions' },
			{ text: 'Amazon : une commande d’articles de catégories différentes est divisée toute seule, article par article.', route: '/transactions' },
			{ text: 'Transactions › Revue : les opérations du mois une par une au clavier (Entrée valide, C catégorie, D diviser, N note, M masquer), avec le compte des vues.', route: '/transactions' },
			{ text: 'Masquer une opération à l’écran (cadenas au survol ou clic droit) : libellé, logo et montant floutés partout pour un partage d’écran, toujours comptée.', route: '/transactions' },
			{ text: 'Recherche : les filtres en pastilles dans le champ, « + Filtre » pour en ajouter, Retour arrière retire la dernière.', route: '/transactions' },
			{ text: 'Recherche : suggestions pendant la frappe (commerçants avec logo et total, catégories, tags, recherches récentes), ↑ ↓ et Entrée.', route: '/transactions' },
			{ text: 'Recherche : un montant (« 63,23 » ou « 63 ») trouve les opérations de ce montant ; « -uber » exclut, « lidl | carrefour » cherche l’un ou l’autre, « ? » rappelle la syntaxe.', route: '/transactions' },
			{ text: 'Transactions : raccourcis sous la recherche : le mois en cours, les grosses dépenses, les non classées, les remboursements attendus.', route: '/transactions' },
			{ text: 'Clic droit › Trouver les semblables : le même commerçant à ±40 % du montant, avec le bilan par mois.', route: '/transactions' },
			{ text: 'Recherches enregistrées : « ☆ Enregistrer » en fait un raccourci nommé avec sa dépense du mois ; « + Filtre » reste ouvert pour en choisir plusieurs.', route: '/transactions' },
			{ text: 'Transactions plus reposante : catégorie et montant rapprochés du libellé, libellés courts sans la ville ni la forme juridique, lignes de même hauteur sans rayures, un espace à chaque nouveau jour, montants plus doux.', route: '/transactions' },
			{ text: 'Règle de lecture : la ligne sous la souris ou le curseur en bande, avec des pointillés jusqu’à la colonne suivante (Affichage › Lignes).', route: '/transactions' },
			{ text: 'Les totaux des opérations filtrées passent au-dessus de la liste, avec Réinitialiser et Enregistrer : la barre de recherche ne bouge plus quand on choisit un filtre.', route: '/transactions' },
			{ text: 'Lignes de Transactions repensées : toutes à la même hauteur, catégories jamais coupées, repères (Portage, via PayPal…) en petites capitales alignées à droite du libellé, note sur la même ligne, plus d’infobulle sur le libellé.', route: '/transactions' },
			{ text: 'Focus mois : sur toute la période, les lignes des autres mois s’estompent un peu et redeviennent nettes au survol (Affichage › Liste).', route: '/transactions' },
			{ text: 'Survol plus discret : la catégorie reste du texte avec une petite flèche, la ligne prend un fond doux sans traits.', route: '/transactions' },
			{ text: 'Détail d’une opération dans un panneau à droite (grand écran) : la liste ne bouge plus, ↑ ↓ passent à la précédente ou la suivante, Échap ferme ; champs vides en « + tag », « + note ».', route: '/transactions' },
			{ text: 'En tête du panneau, la fiche de l’opération : logo, nom, montant, date, moyen de paiement, compte, catégorie, son rythme et son historique chez ce commerçant.', route: '/transactions' },
			{ text: 'Suggestions selon l’opération : prochain prélèvement d’un abonnement, division d’une commande Amazon, doublon possible, classement des « Autre », dépense exceptionnelle, semblables.', route: '/transactions' }
		]
	},
	{
		version: 'v37',
		date: '2026-11-05',
		title: 'Tes papiers ameli',
		entries: [
			{ text: 'Santé : le script ameli range aussi tes relevés mensuels et ton attestation de droits (une fois par mois) dans le coffre ; un bloc « Documents » les ouvre en un clic. Réinstalle le script depuis la page Santé pour en profiter.', route: '/sante' },
		]
	},
	{
		version: 'v36',
		date: '2026-11-04',
		title: 'Pour qui, en un clic',
		entries: [
			{ text: 'Transactions : le clic droit « Pour qui ? » propose directement les personnes que tu as déjà nommées (« Pour Camille… ») ; le formulaire s’ouvre avec le nom rempli.', route: '/transactions' },
			{ text: 'Transactions : clic droit sur un achat carte → « Note de frais Lucca… ». Nature proposée d’après tes notes passées, date d’achat, montant (en devise si le relevé l’indique), commentaire et justificatif : l’app crée un brouillon dans Lucca, que tu vérifies et ajoutes toi-même à ta note de frais.', route: '/transactions' },
			{ text: 'Portage › Notes de frais : « + Note Lucca » (ou Ctrl+K « Nouvelle note de frais Lucca ») crée le brouillon d’une dépense sans achat carte, comme le télétravail ; « Comme le mois dernier » reprend en un clic la nature, le montant et le commentaire des dépenses qui reviennent chaque mois.', route: '/portage' },
			{ text: 'Notes de frais : un bouton « PDF » ouvre dans une fenêtre le justificatif envoyé à Lucca, lu à la demande (rien n’est gardé sur le disque), avec « Ouvrir dans Lucca » ; « Valider dans Lucca ↗ » sur une note créée mais pas encore envoyée, et « Lucca ↗ » en tête du bloc.', route: '/portage' },
			{ text: 'Brouillon Lucca : aperçu du justificatif choisi, justificatif du mois dernier repris avec « Comme le mois dernier », et la liste des brouillons qui attendent dans Lucca.', route: '/portage' },
			{ text: 'Nouveau module Santé (G S) : un script Tampermonkey envoie tes paiements ameli depuis ta propre session (l’app ne voit jamais ton numéro ni ton mot de passe) pour voir ce que la Sécu a payé cette année, à toi et aux soignants, tes franchises et participations face à leur plafond annuel, et chaque paiement en détail avec son décompte PDF.', route: '/sante' },
			{ text: 'Santé : une frise par année (payé à toi, aux soignants, franchises) ; un clic sur une année affiche ses chiffres et ses paiements.', route: '/sante' },
			{ text: 'Un bandeau prévient quand le disque des données est presque plein, avant que l’app ne puisse plus rien enregistrer.', route: '/' }
		]
	},
	{
		version: 'v35',
		date: '2026-11-04',
		title: 'Portefeuille de cartes cadeaux',
		entries: [
			{ text: 'Chèques culture : une seule liste, propre (pastille de la marque, expiration des cartes, montant) ; un clic sur une ligne ouvre à côté son détail : la carte cadeau en grand aux couleurs de la marque (code et PIN masqués jusqu’au clic, « copier », e-billet, « utilisée ») ou la fiche de la dépense, avec « Pour qui ? » en un clic sur les personnes déjà nommées, la facture et le lien Swile.', route: '/avantages' },
			{ text: 'Nouvelle page « Avantages » (G K) : titres-restaurant Swile, chèques culture et ardoise, cartes cadeaux, Wawashi et le bilan de l’année quittent Portage, qui garde le salaire, l’impôt et les notes de frais. En haut, un récap : ce qu’il te reste à dépenser, une barre repas / culture / cartes (un clic mène au bloc) et la prochaine expiration avec le temps qu’il reste.', route: '/avantages' }
		]
	},
	{
		version: 'v34',
		date: '2026-11-04',
		title: 'Plus clair au moment de valider',
		entries: [
			{ text: 'Portage : les e-billets de tes commandes de la boutique Swile (chèques culture) se téléchargent seuls dans le coffre ; 📄 ouvre le e-billet, 🧾 la facture.', route: '/portage' },
			{ text: 'Chèques culture : 🎟 sur une commande de la boutique Swile montre la fin du code de la carte cadeau et sa date d’expiration (orange à moins d’un mois) ; un clic affiche le code et le PIN avec « copier », pour payer en caisse sans ouvrir le PDF.', route: '/portage' },
			{ text: 'Notes de frais : une ligne « à confirmer » dit pourquoi : l’écart avec l’achat carte (le change de ta banque pour une dépense en devise), le jour de l’achat et s’il y a d’autres achats possibles ; le détail est dans l’infobulle.', route: '/portage' },
			{ text: 'Ardoise : « annuler » (ou Échap) referme « Il m’a rendu… » sans rien noter, et après « en liquide » ou « par virement » le message propose « Annuler », qui remet la dette et retire l’argent du porte-monnaie.', route: '/portage' }
		]
	},
	{
		version: 'v33',
		date: '2026-11-04',
		title: 'Retouches de couleur',
		entries: [
			{ text: 'Portage : la touche de couleur des cartes reste derrière le titre (plus de rectangle blanc sur « Mois par mois ») et « Mois par mois » prend la couleur de ton thème.', route: '/portage' }
		]
	},
	{
		version: 'v32',
		date: '2026-11-04',
		title: 'Portage en couleurs',
		entries: [
			{ text: 'Portage plus vivant : chaque bloc a son icône dans la couleur de son argent (repas, chèques culture, Wawashi, impôt…), les lignes montrent le logo de la marque ou l’initiale du commerçant, les soldes sont en couleur et un point par jour de repas restant s’affiche à côté du solde Swile ; chaque carte a une touche de sa couleur dans le coin, et l’icône des repas se vide à mesure que tes jours de repas baissent.', route: '/portage' },
			{ text: 'Portage : connecte Lucca (⚙ Portage › Compte Lucca) pour voir tes notes de frais dès leur déclaration, avec leur statut (créée, approuvée, payée) et les achats CB retrouvés, sans attendre le PDF de fin de mois qui les remplace ensuite.', route: '/portage' }
		]
	},
	{
		version: 'v31',
		date: '2026-11-04',
		title: 'Remboursements bien rangés',
		entries: [
			{ text: 'Ardoise : « Il m’a rendu… par virement » retrouve le virement de ce montant sur ton relevé (« relié au virement du … ») et le relie, pour qu’il ne compte pas une seconde fois dans ton budget ; s’il n’est pas encore importé, il est relié dès son arrivée.', route: '/portage' },
			{ text: 'Wawashi : le virement de remboursement reçu à la banque ne compte plus comme un revenu ; il est réparti en lignes « Remboursement Wawashi » dans la catégorie de chaque dépense qu’il rembourse (ménage, vacances…).', route: '/transactions' },
			{ text: 'App de test : un bandeau en haut de page dit sur quelle branche et quelles données tu es, ce qu’il y a à tester (avec « Voir › » et une case à cocher par ligne), et donne la phrase « ok fusion … » à copier une fois tout coché.' },
			{ text: 'Portage : bloc « Avantages » de l’année. Titres-restaurant, chèques culture et Wawashi, avec ce qu’ils valent, ce qu’ils te coûtent vraiment en salaire net après impôt, et combien ils te rapportent de plus qu’un salaire.', route: '/portage' }
		]
	},
	{
		version: 'v30',
		date: '2026-11-04',
		title: 'Entre amis et avantages',
		entries: [
			{ text: 'Dépenses pour un proche : « Pour qui ? » sur une dépense en chèques culture ou une opération (clic droit), avec sa part en % ou en €, rendue par virement, en liquide, ou offerte ; l’ardoise montre ce que chacun te doit et « Il m’a rendu » solde ses plus vieilles dépenses d’abord.', route: '/portage' },
			{ text: 'Portage : connecte Wawashi pour suivre tes dépenses envoyées, leur validation et leur remboursement ; ce qui reste à rembourser apparaît dans l’Échéancier vers le jour prévu.', route: '/portage' },
			{ text: 'Chèques culture revendus à un ami : « revendu à 55 % » (modifiable) sort la dépense des catégories, l’argent reçu ne compte pas comme un revenu et seule la décote baisse tes revenus ; l’infobulle compare à ce que les chèques coûtent vraiment en salaire. Les dépenses partagées comptent ta seule part dès le mois de la dépense, et « On est quittes » offre ce qui reste.', route: '/portage' }
		]
	},
	{
		version: 'v29',
		date: '2026-11-04',
		title: 'Au clavier',
		entries: [
			{ text: 'Clavier : ← et → changent de mois sur chaque page qui en a (Accueil, Budget, Rapport, Transactions, Énergie, Portage) ; d’autres touches au choix dans Réglages › Clavier et aide.' },
			{ text: 'Infobulles : elles attendent que la souris les rejoigne ; passer dessus ouvre le détail du « + ».' },
			{ text: 'Portage : les titres-restaurant comptent en revenu le jour où Swile les crédite sur ta carte, et non plus en fin de mois.', route: '/portage' },
			{ text: 'Portage : tes commandes de la boutique Swile (cartes cadeaux…) apparaissent sur les chèques culture, avec leur PDF à ouvrir ou à joindre.', route: '/portage' }
		]
	},
	{
		version: 'v28',
		date: '2026-11-04',
		title: 'Ce qui rentre aussi',
		entries: [
			{ text: 'Échéancier : le salaire et les remboursements attendus s’affichent en « + », et le solde prévu remonte le jour où ils arrivent.', route: '/echeancier' },
			{ text: 'Échéancier : la régularisation annuelle du gaz, à recevoir ou à payer, à sa date probable.', route: '/echeancier' },
			{ text: 'Énergie : la prochaine facture d’électricité reste estimée même sans importer la dernière ; le 📄 dit combien de factures payées manquent.', route: '/energie' },
			{ text: 'Échéancier : un nouvel abonnement prélevé deux fois au même prix annonce le prochain, en grisé « nouveau » et hors des totaux jusqu’au troisième.', route: '/echeancier' },
			{ text: 'Portage : le cycle du mois perd l’étape « Facture payée », connue seulement une fois par mois et sans effet sur ton salaire ; les factures client en attente restent au survol de la réserve.', route: '/portage' },
			{ text: 'Portage : connecte ton compte Swile (⚙ Portage) pour lire tes titres-restaurant et chèques culture : soldes, repas et achats arrivent seuls, avec les jours de repas qu’il te reste.', route: '/portage' },
			{ text: 'Zoom : changer le zoom garde à l’écran ce que tu lisais, et Retour revient au même endroit même si le zoom a changé entre-temps.' }
		]
	},
	{
		version: 'v27',
		date: '2026-11-04',
		title: 'Santé, portage et zoom',
		entries: [
			{ text: 'Échéancier : la prochaine facture d’électricité est estimée d’après ta conso Linky du mois (≈), au lieu de reprendre la dernière.', route: '/echeancier' },
			{ text: 'Réglages › Apparence › Zoom : tout grandit de 80 à 150 %, texte, icônes et graphiques.' },
			{ text: 'Échéancier : un fournisseur qui prélève deux fois par mois (mensualité et facture) donne deux lignes, l’électricité et le gaz comptent dans les charges fixes.', route: '/echeancier' },
			{ text: 'Transactions : le total des opérations filtrées reste visible en bas de l’écran ; les derniers imports s’affichent au survol d’« Importer ».', route: '/transactions' },
			{ text: 'Portage : le salaire attendu le jour où la banque le verse, et « Récupérer » va chercher bulletin, compte d’activité et note de frais du mois.', route: '/portage' },
			{ text: 'Santé : une consultation chez un médecin attend son remboursement Sécu et mutuelle, « C.P.A.M. » écrit avec des points compris.' }
		]
	},
	{
		version: 'v26',
		date: '2026-11-03',
		title: 'Le grand rangement d’automne',
		entries: [
			{ text: 'Accueil : trois chiffres clés, la bande « À faire » et la barre « Avant la paie ».', route: '/', target: '[data-block="dashboard:figures"]' },
			{ text: 'Une seule alerte orange à la fois, la plus urgente ; les autres restent grises.' },
			{ text: 'Budget : les enveloppes d’abord avec ce qui reste, le rythme en €/jour, les enveloppes reportées et les cagnottes, la date probable des objectifs.', route: '/budget', target: '[data-block="budget:categories"]' },
			{ text: 'Échéancier : un mois à la fois, les jours ouvrés, le solde prévu jour par jour et l’alerte de montant inhabituel.', route: '/echeancier', target: '[aria-label="Solde prévu"]' },
			{ text: 'Analyse : une seule période, « Pourquoi ce mois ? » et « Où va l’argent » en flux.', route: '/analyse', target: '[data-block^="analyse:"]' },
			{ text: 'Mois de paie à paie au choix, dans Réglages › Budget.' },
			{ text: 'Transactions : règles apprises dans un panneau, bande des mois, revue avant chaque import, et l’IA modifie des opérations sur demande.', route: '/transactions' },
			{ text: 'Recherche : comparer deux périodes en une phrase, fautes de frappe corrigées ; Ctrl+Z annule partout.' },
			{ text: 'Énergie : relevés Linky et Gazpar, factures, régularisations, coût de la veille et usages estimés.', route: '/energie' },
			{ text: 'Maison : pièces SwitchBot, prises Meross, lumières Hue et déshumidificateur automatique.', route: '/maison' },
			{ text: 'Portage sur un écran avec « Le cycle du mois ».', route: '/portage' },
			{ text: 'Crypto : la vraie courbe du portefeuille et « Si je vends aujourd’hui ».', route: '/crypto', target: '[data-block="crypto:summary"]' },
			{ text: 'Impôt : aide à domicile, crédit de 50 % et avance immédiate CESU+.', route: '/impot' },
			{ text: 'Trois nouveaux looks dans Réglages › Apparence › Design : Instrument, Magazine et Carte.' },
			{ text: 'Même en-tête sur chaque page avec la fraîcheur des données, initiale des marchands sans logo, infobulles claires.' }
		]
	},
	{
		version: 'v25',
		date: '2026-10-14',
		title: 'L’édition du mois',
		entries: [
			{ text: 'Thème Aube : papier chaud et un seul signal orange.' },
			{ text: 'Rapport du mois en édition à faire défiler, avec le relevé annoté.', route: '/rapport' },
			{ text: 'Accueil : en-tête éditorial, ruban du mois et ligne « depuis ta dernière visite ».', route: '/' },
			{ text: 'Les pastilles de catégorie se remplissent selon leur enveloppe.' },
			{ text: 'Cartes plus douces : coins arrondis et ombre chaude.' }
		]
	},
	{
		version: 'v24',
		date: '2026-10-13',
		title: 'Clic droit et retour en arrière',
		entries: [
			{ text: 'Retour, Avancer et rechargement rendent chaque page comme tu l’as laissée.' },
			{ text: 'Menus au clic droit avec les actions de la page, partout.' },
			{ text: 'Transactions : tri par catégorie repliable, flèches pour changer de mois, détail d’opération avec l’historique du marchand.', route: '/transactions' },
			{ text: 'L’IA propose une catégorie pour chaque opération à trier, tu valides.', route: '/trier' },
			{ text: 'Paiements en espèces dans la saisie rapide, avec un porte-monnaie à part.' }
		]
	},
	{
		version: 'v23',
		date: '2026-10-13',
		title: 'Pages plus fluides',
		entries: [
			{ text: 'Changement de page en un seul mouvement.' },
			{ text: 'Chaque page retrouve son défilement au retour.' },
			{ text: 'Les pages se préparent dès le survol de leur lien.' }
		]
	},
	{
		version: 'v22',
		date: '2026-10-13',
		title: 'Colonne date',
		entries: [{ text: 'La colonne date n’affiche que la date ; le total du jour passe dans l’infobulle.', route: '/transactions' }]
	},
	{
		version: 'v21',
		date: '2026-10-13',
		title: 'Dépenses partagées',
		entries: [
			{ text: 'Dates courtes, sans l’année en cours : la corbeille reste visible.', route: '/transactions' },
			{ text: 'Saisie « pour <prénom> » : dépense partagée, soldée par un virement de 40 à 110 %.' }
		]
	},
	{
		version: 'v20',
		date: '2026-10-12',
		title: 'Sélection en glissant',
		entries: [
			{ text: 'Une seule date par jour et le total du jour dans le tri par date.', route: '/transactions' },
			{ text: 'Appuyer puis glisser sélectionne plusieurs opérations, avec leur total en direct.' }
		]
	},
	{
		version: 'v19',
		date: '2026-10-12',
		title: 'Paiements en plusieurs fois',
		entries: [
			{ text: 'Le solde de l’accueil part du relevé daté le plus récent.', route: '/' },
			{ text: 'Saisie rapide « en 3 fois » ou « 4x » : les échéances attendues se rapprochent seules des prélèvements.' }
		]
	}
];

/** Number of a version label ('v26' → 26), NaN when it is not one. */
export function versionNumber(version: string): number {
	const m = /^v(\d+)$/.exec(version);
	return m ? Number(m[1]) : NaN;
}

/** The running version: the newest release. */
export function currentVersion(log: readonly Release[] = CHANGELOG): string {
	return log[0]?.version ?? '';
}

/**
 * Releases newer than `seen`, newest first. Nothing seen yet (first run, or an unknown label): the
 * running release alone, so a new device is not flooded with the whole history.
 */
export function unseenReleases(log: readonly Release[], seen: string | null): Release[] {
	const seenNumber = seen === null ? NaN : versionNumber(seen);
	if (Number.isNaN(seenNumber)) return log.slice(0, 1);
	return log.filter((r) => versionNumber(r.version) > seenNumber);
}

/** Pages touched by these releases. */
export function changedRoutes(releases: readonly Release[]): Set<string> {
	const out = new Set<string>();
	for (const r of releases) for (const e of r.entries) if (e.route) out.add(e.route);
	return out;
}

/** Pages that still carry a « nouveau » dot: changed since `base`, not visited since. */
export function newRoutes(log: readonly Release[], base: string | null, visited: readonly string[]): Set<string> {
	const out = changedRoutes(unseenReleases(log, base));
	for (const v of visited) out.delete(v);
	return out;
}

/** Stored state of the dots: reset when the running version changes, keeping the version seen before as the base. */
export interface RouteDots {
	version: string;
	base: string | null;
	visited: string[];
}

/** Dots state for the running version: the stored one, or a fresh one based on the last seen version. */
export function routeDotsFor(stored: RouteDots | null, current: string, seen: string | null): RouteDots {
	if (stored && stored.version === current && Array.isArray(stored.visited)) return stored;
	return { version: current, base: seen, visited: [] };
}
