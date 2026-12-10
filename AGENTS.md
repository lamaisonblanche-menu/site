# Caisse La Maison Blanche : consignes pour travailler sur ce projet

Ce document est pour toute IA ou tout développeur qui modifie la caisse (Claude, ChatGPT/Codex…).
À lire en entier avant de toucher à quoi que ce soit.

## 1. C'est quoi

Logiciel de caisse sur mesure du restaurant **La Maison Blanche** (23 rue des Frères Ben Ali, Hydra, Alger).
Il remplace FrontCash. Il est utilisé en service réel : une erreur publiée arrive au restaurant toute seule.

- **Application Windows (Electron)** installée sur le PC de caisse et sur les écrans des salles.
- **PC « Caisse principale »** : fait tourner le serveur Node (données, imprimantes) et l'affiche en plein écran.
- **PC « Écran de salle / cuisine »** : affiche la caisse principale (http://IP:8080) et la trouve seul sur le réseau (UDP 41234).
- Fonctionne **sans internet** : internet sert seulement aux mises à jour.
- Interface et textes **en français**, simples, pour du personnel de salle. Écrans tactiles 1024×768 minimum (HFPOS).
- Monnaie : dinar algérien (DA), entiers. Paiement le plus courant : **espèces**.

## 2. Où est le code

Dépôt GitHub : `lamaisonblanche-menu/site`, **branche `caisse` uniquement**.

> ⚠️ La branche `main` de ce dépôt est le **site web public du restaurant** (lamaisonblanchehydra.com).
> Ne jamais modifier `main`, ne jamais fusionner `caisse` dans `main` ni l'inverse.

```
AGENTS.md            ce document
README.md
app/                 code source
  main.js            coquille Electron (mode principale/poste, lancement du serveur, mises à jour, découverte réseau)
  maj.js             téléchargement + vérification SHA-256 des mises à jour du cœur
  preload.js         pont window.caisseApp (quitter, réglages du PC, dossier des données…)
  setup.html         écran du premier lancement (choix principale / écran de salle)
  attente.html       écran « connexion à la caisse principale… »
  outils/publier.js  publie app/core vers maj/ (calcule les empreintes)
  outils/installeur.nsi, outils/icone-exe.js   fabrication de l'installateur Windows
  core/              LE CŒUR DE LA CAISSE (c'est presque toujours ici qu'on travaille)
    VERSION          numéro de version du cœur (ex. 3.2.0)
    server.js        serveur Node sans dépendance : API, données JSON, impressions ESC/POS
    seed-menu.json   carte de départ (seulement pour une installation neuve)
    logo-ticket.bin  logo imprimé sur les tickets (image 1 bit)
    public/index.html, app.js, style.css, logo.png   interface (JS natif, sans framework ni build)
maj/                 DERNIÈRE VERSION PUBLIÉE du cœur, lue par les caisses du restaurant
  version.json       { version, date, notes, fichiers: [{chemin, sha256}] }
  core/…             copie exacte de app/core au moment de la publication
```

## 3. Comment les mises à jour arrivent au restaurant

1. Toutes les 15 min, la caisse principale lit
   `https://raw.githubusercontent.com/lamaisonblanche-menu/site/caisse/maj/version.json`.
2. Si `version` est plus grande que la sienne, elle télécharge chaque fichier de `maj/core/`
   et vérifie son SHA-256. Un seul fichier faux = mise à jour refusée.
3. Elle l'installe quand personne n'a touché la caisse depuis 3 min (`GET /api/calme`, qui sauvegarde les données ;
   depuis 3.4.0 les tables ouvertes n'empêchent plus l'installation, elles sont gardées). « Installer maintenant » dans Gestion → Réglages force l'installation, puis redémarre le serveur. Les écrans de salle se rechargent seuls (`/api/version`).
4. Si la nouvelle version **plante 2 fois au démarrage**, elle est abandonnée et la caisse revient à l'ancienne.
   ⚠️ Une erreur JavaScript dans l'interface (app.js) ne fait PAS planter le serveur : il n'y a aucun retour
   en arrière automatique dans ce cas. Il faut donc tester avant de publier.

Seul `app/core/` se met à jour à distance. Toute modification de `app/main.js`, `maj.js`, `preload.js`,
`setup.html`, `attente.html` demande un **nouvel installateur** (à éviter, à signaler au patron).

## 4. Règles pour modifier (obligatoire)

1. `git pull` de la branche `caisse` avant de commencer : deux IA travaillent dessus.
2. Modifier **`app/core/`** (jamais `maj/` à la main).
3. Tester en local :
   ```
   cd app/core
   CAISSE_DATA=/tmp/test-caisse PORT=8080 node server.js
   # ouvrir http://localhost:8080 — codes : responsable 1234, caisse 1111, serveur 2222
   node --check server.js && node --check public/app.js
   ```
   Faire au moins : ouvrir une table, ajouter des plats (dont une viande → cuisson obligatoire), Envoyer,
   Encaisser en espèces, vérifier les impressions simulées dans `/tmp/test-caisse/impressions-simulees/`.
   Ne jamais commiter de dossier `data/` (il contient les vraies ventes au restaurant, pas dans git).
4. Augmenter `app/core/VERSION` (3.2.0 → 3.2.1 pour une correction, 3.3.0 pour une nouveauté).
5. Publier : `cd app && node outils/publier.js "Ce qui change, en français, en une phrase"`
6. Commit (message en français) + `git push origin caisse`.
7. **Ne jamais republier un numéro déjà publié**, et ne jamais publier une version plus petite.
8. Garder la compatibilité des données : le fichier `data/caisse.json` du restaurant contient des mois de ventes.
   Toute nouvelle donnée passe par une migration dans server.js (voir les blocs `if (db.version < N)`),
   sans jamais supprimer ou renommer un champ existant.

## 5. Ce que fait la caisse (version 3.2.3)

- **Plans de salle** repris de FrontCash : Gastro (1-12, 14-18), Brunch (20-38), Terrasse (100-129), modifiables (glisser-déposer).
- **Onglet À emporter** : commandes E1, E2… par journée, nom/téléphone client, heure de retrait. Vente rapide au comptoir.
- **Prise de commande** : ticket à gauche rangé par suite (Direct, Entrées, Plats, Desserts), carte à droite par
  onglets (Brunch, La carte, Asiatique, Desserts, Boissons, ★ Top). Appui long ou ✎ = fiche du plat :
  options (cuisson obligatoire sur les viandes), commentaires rapides, texte libre avec clavier à l'écran,
  à emporter par plat, suite. Note pour toute la commande. Réclame des suites.
- **Encaissement** : espèces en 2 gestes (compte juste, billets suggérés, rendu en grand), TPE, chèque, facture société,
  offert (code responsable), plusieurs paiements, partage ÷N, séparation par articles, remise (faite par le caissier, sans code).
- **Imprimantes ESC/POS**, en réseau (IP, port 9100) ou **en USB sur le PC de caisse** (type `usb` : envoi brut par le spouleur Windows via `core/impression-usb.ps1`, nom de l'imprimante Windows dans `windows`). L'imprimante des tickets (`ticket`) est en USB. 5 postes : `ticket` (caisse + tiroir), `cuisine` (principale), `cuisine2`,
  `asiatique`, `comptoir`. Chaque groupe de la carte choisit son imprimante. Bons groupés par suite, réclame,
  messages, annulations, addition, ticket avec logo + QR code, rapport X, rapport Z.
  Sans IP configurée, les impressions sont écrites dans `data/impressions-simulees/`.
- **Écran cuisine** (rôle « cuisine ») : bons par poste, couleurs selon l'attente, bouton PRÊT → cloche chez le serveur, ruptures.
- **Annulation d'un plat déjà envoyé : seuls les caissiers** (et le responsable). Un serveur doit faire passer le badge ou le code d'un caissier.
- **Équipe** : serveurs, caissiers et comptes « cuisine » (bar et cuisine) ajoutés en 3.2.3 (une seule fois, drapeau `db.equipeInitiale`). Codes imposés par le patron en 3.3.3 (drapeau `db.equipe3`) : Mustapha 2000, Zoheir 1993 (chef de rang), Zahir 1996 ; Lyes (maître d’hôtel) 1515 en 3.3.4 (`db.equipe4`).
- **Badges** (lecteur USB qui tape comme un clavier) pour se connecter, autoriser, pointer arrivée/départ.
- **Gestion** : rapports, carte et prix, options, équipe/codes/badges, plans, imprimantes, pointage, réglages, journal.
- **Rase envoyée par mail** (Gmail, mot de passe d'application dans `config.mail`, jamais envoyé aux écrans) au format de la collection `caisse` de l'appli de gestion (ligne `DONNEES-CAISSE {json}`), rangée chaque nuit par une tâche planifiée Claude.
- **Rase** de fin de journée avec écart, sorties de caisse, exports CSV.

## 6. Repères techniques

- `server.js` : une seule base `db` en mémoire, sauvegardée dans `CAISSE_DATA/caisse.json` (+ copie quotidienne).
  Routes dans l'objet `routes` : `'POST /api/...': (body, user, req, query) => …`. Erreur utilisateur : `E('message', code)`.
  Rôles : cuisine 0, serveur 1, caissier 2, admin 3 (`peut(u, 'caissier')`). Les écrans sont prévenus par SSE (`/api/events`).
- Impression : classe `Doc` (texte, `bold`, `size`, `center`, `lr`, `qr`, `logo`, `cut`, `drawer`) puis `imprimer(poste, doc)`.
- `public/app.js` : état global `S`, actions dans l'objet `A` (appelées par `onclick="A.xxx()"`), rendu complet par `render()`.
  Fonctions de vue : `viewTables`, `viewCommande`, `viewCaisse`, `viewKds`, `viewAdmin`. Fenêtres : `modal()`.
- Pas de dépendance npm dans `core/` : garder ça ainsi (le cœur est téléchargé tel quel).

## 7. Ce qui reste à faire / à savoir

- La carte a été reprise du site (sushis, rolls et lattes en 3.3.1 ; Rigatoni au saumon et Cromesquis d’escargots en 3.3.2). Il manque des groupes de FrontCash (Plats traditionnels, Formules, Suppléments).
- Aucun groupe n'est encore envoyé sur l'imprimante « Cuisine 2 » : c'est au patron de dire lesquels.
- 3.3.5 (`db.postes5`) : groupes « Desserts » (desserts du brunch + Fondant chocolat glace) et « Crêpes et gaufres » imprimés au **comptoir** ; desserts gastro (profiteroles, pavlova, crème brûlée, nougat) dans le groupe « Desserts de la carte », en cuisine.
- 3.3.6 (`db.partout6`) : champ produit `partout: true` → le bon sort sur toutes les imprimantes de bons branchées (`postesDe(pid)`). Activé pour NY roll (×2), Pavlova, Profiteroles, Mochis glacés.
- 3.3.7 : commande commune (asiatique + cuisine/cuisine2 dans le même envoi) → chaque bon de cuisine ajoute en bas « POUR INFO - FAIT PAR … » avec la partie de l'autre cuisine (`bon(…, infos)`), à l'envoi seulement (pas sur l'écran cuisine).
- 3.3.8 (`db.postes8`) : champ produit `postes: ['cuisine','comptoir']` → bon sur ces imprimantes précises. Fondant chocolat glace et Nougat glacé : cuisine + comptoir.
- 3.3.9 (`db.boissons9`) : Eau minérale / pétillante PM 150 et GM 200 ; « Soda » désactivé, remplacé par Coca, Coca zéro, Selecto, Hamoud blanche (250) ; Sprite et Schweppes 250 en 3.3.10 (`db.boissons10`). Prix confirmés par le patron : Piña colada 700, Matcha latte 900.
- **Réservations (3.5.0)** : `db.reservations` [{id R…, date, heure HH:MM, nom, tel, couverts, salle, table, note, statut a_confirmer|prevue|arrivee|annulee|absent, source telephone|site, par}].
  Vue `viewResa` (onglet « Résa » du rail), création/modif réservée aux caissiers (`POST /api/reservation`, conflit de table ±2 h → 409 sauf `forcer`).
  Une table réservée est bloquée (violette, avertissement à l’ouverture) de 30 min avant l’heure à 1 h après (`resaBloquante`) ; l’ouvrir entre -30 min et +90 min la passe en « arrivée » (`arriveeAuto`). Une table bloquée ne peut être ouverte que par un caissier (un serveur doit donner le badge ou code d’un caissier, `pin` dans `POST /api/commande/ouvrir`, 3.5.2).
  Notification : mail au patron (`notifier`, file `db.mailsAttente` renvoyée toutes les 5 min si pas d'internet).
  Site : la caisse lit Gmail en IMAP (`imapLire`, mails de web3forms des 4 derniers jours, toutes les 5 min, même mot de passe d'application) et crée des réservations « à confirmer » (`resaDepuisMail`, déjà lues dans `db.siteVus`).
- **Pointage** : seulement sur la caisse principale (requête venant de 127.0.0.1) ; le bouton est caché sur les écrans de salle et l'API refuse.
- Pas encore testé sur les vraies imprimantes ni sur Windows au restaurant.
- Le patron ne code pas : expliquer simplement, en français, ce qui a changé et ce qu'il doit faire.

## 8. Passation (23/11/2026, version 3.5.2 publiée)

État : caisse lancée au restaurant le 23/11/2026. Versions du jour : 3.3.2 → 3.5.0 (voir `git log`).
Toutes les modifications de la carte ou des codes passent par une **migration avec drapeau** dans server.js
(`if (!db.xxx) { …; db.xxx = true; }`) placée juste avant le bloc « Carte complétée avec le site (version 3.3.1) ».

À faire / en attente du patron :
- Groupes à envoyer sur l'imprimante « Cuisine 2 » (aucun pour l'instant).
- Groupes FrontCash manquants : Plats traditionnels, Formules, Suppléments (le patron doit donner articles + prix).
- Jus de banane : pas sur la carte (prix à demander).
- Sociétés payées par chèque : proposé un récap par société (Gestion → Rapports) + envoi du détail dans le suivi des chèques de l'appli de gestion. Pas encore validé.
- Lyes (maître d'hôtel, code 1515) est « serveur » : il ne peut ni annuler un plat ni prendre une réservation. Le passer en caissier seulement si le patron le demande.
- Réservations : vérifier au restaurant que la lecture IMAP de Gmail marche (Gestion → Réglages : mot de passe d'application Gmail, puis Résa → « Lire maintenant »). En cas d'erreur, le message s'affiche en bas de l'écran Résa.
- Pas encore testé sur les vraies imprimantes ni sur l'imprimante USB des tickets.

Tester avant chaque publication (obligatoire) : `node --check`, une commande complète au navigateur en 1024×768
(ouvrir une table, plats, Envoyer, encaisser en espèces) et lire `impressions-simulees/`.

### Pour ChatGPT / Codex (comment publier)
- Travailler depuis **Codex** (chatgpt.com/codex), environnement relié au dépôt `lamaisonblanche-menu/site`, **branche de base `caisse`**.
- Dans la même pull request : le changement dans `app/core/`, `app/core/VERSION` augmenté, ET le dossier `maj/` régénéré par
  `cd app && node outils/publier.js "notes"`. Sans `maj/`, rien n'arrive au restaurant.
- La pull request doit viser **base: caisse** (jamais `main`). Le patron la fusionne (« Merge pull request ») : c'est ce qui publie.
- Si Claude et Codex travaillent le même jour : toujours repartir de la dernière version de `caisse` et prendre un numéro de version
  plus grand que celui de `maj/version.json`.

Changements du 23/11 au soir (3.4.0 → 3.5.2) :
- 3.4.0 : mise à jour installée même avec des tables ouvertes (après 3 min sans activité) ; « Installer maintenant » toujours possible.
- 3.5.0 : réservations (onglet Résa, téléphone + site via Gmail IMAP, mail au patron).
- 3.5.1 : table réservée bloquée de 30 min avant à 1 h après l'heure.
- 3.5.2 : une table bloquée ne s'ouvre que par un caissier (badge/code d'un caissier pour un serveur).

### 3.5.6 (24/11/2026, Claude) — part de la 3.5.5 de Codex, sans la remplacer
- Groupe d'options « Supplément » : Gruyère et Parmesan ajoutés à 500 DA (l'article `supplement-fixe` de Codex reste pour les autres).
- Sociétés sur facture ajoutées : SPA SGS QUALITEST ALGERIE, ALGERIENNE VIE, SPA FRERES RAHMOUNE DISMAC, SPA SARPI (mêmes noms que l'appli de gestion).
- `config.raseAuto` ACTIVÉ (02:00, extinction) par migration `db.supp3` : demande du gérant.
- `extinctionDeNuit()` : si la rase a déjà été faite à la main, le PC s'éteint quand même une fois par nuit (fenêtre d'1 h après l'heure,
  pas de table ouverte, aucune activité depuis 5 min ; drapeau `db.extinctionNuit` = date). Windows + CAISSE_APP seulement.
- Gestion → Réglages : infos de mise à jour rechargées à l'affichage (après « Enregistrer », l'écran affichait à tort « hors de l'application »).

### 3.5.7 (24/11/2026, Claude) — analyse complète et corrections
- BUG GRAVE corrigé : `POST /api/pointage/autoriser` (3.5.5) avait une regex `127\\.` (double barre) → refusait tout, le pointage était impossible.
- Tables « ouvertes » (rase, rase auto, écran Caisse) = seulement celles avec des articles à payer ; les tables vides sont fermées à la rase (`fermerTablesVides`). Avant, une table ouverte puis laissée vide bloquait la rase et repoussait la rase automatique toutes les 30 min.
- Rase automatique : mail au même format que la rase normale (`mailRase` : sujet « Rase du … », sans « \n » littéraux ni [LOGO]), drapeau `raseAuto` dans `mailsAttente`, `db.extinctionNuit` posé (pas de 2e extinction). Rapport Z/Rapports : écart « à vérifier » / « à compter » au lieu de 0.
- Supplément (`supplement-fixe`) : plus de doublon « >> olives » sur les bons ; rangé dans un groupe « Suppléments » (`db.supp4`) au lieu de « Brunch œufs ».
- Connexions gardées sur disque (`data/sessions.json`) : une mise à jour ne déconnecte plus les écrans.
- Déconnexion automatique des écrans de salle : le réglage « Déconnexion automatique (secondes) » est de nouveau respecté (3.5.5 l'avait figé à 30 s).
- Rapports : tableau « Sur facture, par société » (`rapport().parSociete`). Ticket payé sur facture : « Bon pour facture », signature et cachet.
- Wafi : caissier, code 1009 (`db.equipe5`). Sauvegarde du jour nommée en date locale.

### 3.6.0 (24/11/2026, Claude) — commandes des clients par QR code (validées par Manil)
- Module `app/core/qr.js` (chargé par server.js), éteint par défaut : Gestion → Commandes QR (adresse du relais, clé secrète, horaires, pause par table, impression des QR). Détails, contrat d'API et passation : `docs/qr-commandes.md`.
- `server.js` : `verifierLignes()` + `envoyerLignes()` partagés par « Envoyer » et l'acceptation QR (même circuit de bons, mêmes règles). Ne pas recréer un second chemin d'envoi.
- Migration `db.prixSite6` : prix alignés sur le site (le site fait foi), changements notés au journal.
- Relais : Cloudflare Worker `relais/` en ligne sur https://mb-commandes.lamaisonblanche.workers.dev (compte Cloudflare de Manil). Page client : `commande/index.html` sur la branche `main`.
- Interface : bouton 📱 flottant + panneau latéral (rôle serveur et plus), son, accepter / refuser / retirer un article, addition, alerte si bons non imprimés.
- QR des 66 tables : `docs/QR-tables-La-Maison-Blanche.pdf` (jetons fixes `QR_INITIAUX`).

### 3.6.3 (24/11/2026, Claude) — clavier partout + Iced/Hot sur les lattes (demandes de Manil)
- Clavier à l'écran GLOBAL (`VKB` dans app.js, `#vkb` dans style.css) : s'ouvre seul en bas de l'écran dès qu'un champ texte, mot de passe, e-mail, téléphone ou nombre est touché (pas les champs date/heure/case à cocher ; `data-nokb` pour l'exclure). Pavé numérique pour les nombres et téléphones (bouton ABC/123), Maj, accents, OK (= Entrée + `change`), ⌄ pour fermer. Les touches ne volent pas le focus ; `input` et `change` sont envoyés comme au clavier. Si l'écran est redessiné, le champ est retrouvé par son `id`. L'ancien `clavier(id)` renvoie '' (gardé pour compatibilité).
- Migration `db.latte7` : groupe d'options obligatoire `iced-hot` (« Iced ou Hot » : Iced / Hot, 0 DA) sur tous les articles de la catégorie Lattes et tout article dont le nom contient « latte ».

### 3.6.4 (24/11/2026, Claude) — correctif saisie
- BUG corrigé : un champ en cours de saisie était vidé à chaque mise à jour automatique de l'écran (`render()` après un événement SSE, ex. synchro QR toutes les 3 s) : la clé du relais « s'effaçait ». `render()` garde maintenant le champ actif (même id ou même rang, même vue) : valeur, focus et curseur, et le `change` part en quittant le champ.
- Gestion → Commandes QR : adresse et clé du relais enregistrées dès la frappe (`oninput`), espaces retirés.

### 3.6.5 (24/11/2026, Claude)
- `qr.js` : adresse du relais pré-remplie si vide (https://mb-commandes.lamaisonblanche.workers.dev). La clé secrète n’est JAMAIS mise dans le code (dépôt public) : le gérant la tape lui-même.

### 3.6.6 (24/11/2026, Claude)
- Commandes QR : champ « Clé secrète du relais » affiché en clair + bouton « 📋 Coller » (l’appui long ne colle pas dans Electron).

### 3.6.7 (24/11/2026, Claude)
- Youcef (serveur) : code 0110 (`db.equipe6`). Ne touche pas « Youcef D. » (sushiman).

### 3.6.8 (24/11/2026, Claude) — alerte QR plus grosse (demande de Manil)
- Nouvelle commande QR / addition : grande bannière rouge en haut (`qrAlerte`, `#qralerte`) au lieu du petit toast ; reste 12 s, un appui ouvre le panneau QR.
- Bouton 📱 en alerte : plus grand, rouge, texte « Commande(s) QR » + nombre. Panneau remonté (bottom 112px).

### 3.7.2 (24/11/2026, Claude) — nouveaux plats (demande de Manil)
- Migration `db.carte8` : famille « Plats du jour » (cuisine, juste avant Pâtes fraîches) avec l'article « Plat du jour » 4 500 DA (le serveur précise le plat dans le commentaire) ; « Spaghettis pesto burrata » 2 300 DA et « Linguine aux crevettes » 2 800 DA ajoutés comme articles normaux dans « Pâtes fraîches ». Les avant-premières QR `essai-…` ne sont pas touchées.

### 3.7.3 (24/11/2026, Claude) — codes refusés à tort (signalé par Manil : « un serveur n'a pas pu rentrer »)
- Cause : l'anti-essais bloquait l'écran (par IP) 5 min après 5 erreurs en 5 min, et la vérification automatique pendant la frappe (`/api/code-valide`) comptait chaque début de code comme une erreur. Un écran de salle partagé était donc vite bloqué ; pendant le blocage, même un bon code était refusé, et l'écran n'affichait RIEN (la réponse 429 était ignorée).
- Maintenant : 10 erreurs en 5 min → blocage 2 min (`ESSAIS_MAX/FENETRE/BLOCAGE`) ; un début de code qui peut encore devenir un code valide (codes de 5-6 chiffres) ne compte pas et ne connecte pas la mauvaise personne ; un badge connu passe toujours ; l'écran affiche « Code incorrect, retapez-le » ou le message de blocage.

### 3.7.7 (24/11/2026, Claude) — veille des écrans, sortie après Envoyer, correctifs (demande de Manil)
- Veille (`verifierInactivite`, `VEILLE_SEC` = 30 s dans app.js) : sur un écran de salle, TOUT compte (serveur, caissier, responsable ; pas « cuisine ») est déconnecté après 30 s sans toucher l'écran. Le réglage « Déconnexion automatique » peut raccourcir, jamais allonger ni couper (0 = 30 s). Sur la caisse principale : un serveur est déconnecté pareil ; un caissier/responsable revient au plan de salle (sauf fenêtre ouverte, ex. encaissement). Les articles non envoyés sont gardés (`brouillonsVerrouilles`) et rendus à la même personne.
- Envoyer : on sort TOUJOURS de la table dès que la caisse a enregistré la commande. Si une imprimante n'a pas répondu, une fenêtre le dit sur le plan avec « Réimprimer les bons » (`A.rebonsTable`). Sans réponse de la caisse (réseau), on reste sur la table avec les articles.
- Supplément : « Ajouter » bloqué tant que le nom du supplément n'est pas écrit ; un supplément part avec le plat juste avant lui (même suite) ; groupe « Suppléments » passé en suite Plats (`db.supp9`) — il sortait en « Entrées ».
- Rase automatique : seulement dans les 6 h qui suivent l'heure réglée (avant l'ouverture). Avant, si le PC était éteint à 2 h ou qu'une table restait ouverte, elle se déclenchait en plein service le lendemain et mettait les ventes du matin dans la journée de la veille.
- Regroupement de tables : les bons (écran cuisine, « prêt », réclame) suivent la table regroupée (`fusionDans`).


### 3.7.8 (25/11/2026, Claude) — analyse complète et corrections (demande de Manil : « corrige tout »)
- Carte : l'écran envoie `base` (stock et prix de chaque article à l'ouverture de l'onglet). `POST /api/admin/carte` garde le stock/prix actuel quand le responsable n'y a pas touché, et garde les familles/articles ajoutés entre-temps. Avant, « Enregistrer » remettait en vente un plat mis en rupture par la cuisine.
- Commandes QR : de nouveau visibles et validables par les serveurs et le maître d'hôtel (`peut(u, 'serveur')` dans qr.js, `qrWidget`) — demande initiale du gérant ; 3.7.4 les avait réservées aux caissiers.
- Regroupement de tables : champ ligne `lance` (déjà lancée en cuisine sur l'ancienne table) ignoré par la réclame, `enAttente` et les suites actives ; une ligne en attente sur l'ancienne table mais déjà réclamée sur la table d'arrivée part tout de suite (bon « RÉCLAME — Tables regroupées »). Avant, la réclame réimprimait des plats déjà faits.
- Rase automatique : plus de fenêtre de 6 h. Elle se fait dès le démarrage du PC s'il était éteint à l'heure réglée, tant qu'aucun ticket n'a été encaissé depuis cette heure. Une table oubliée la reporte de 30 min en 30 min jusqu'à +3 h, puis la rase se fait quand même (table laissée ouverte, encaissée sur la journée suivante, signalée dans le commentaire de la rase). Journal : « le PC reste allumé » (l'extinction reste désactivée, décision du gérant du 24/11).
- Écrans : articles non envoyés gardés dans `localStorage` (`mb_brouillons`, 12 h) : ils survivent à un rechargement (mise à jour, F5) après la veille.
- Impression réseau : une seule impression à la fois par imprimante (`filesReseau`, clé ip:port). Acceptation QR : `signalerSimulation` (une imprimante sans adresse n'est plus comptée « imprimée »).
- Sauvegarde : `sauverSansPlanter()` (nouvel essai 2 s plus tard) et `renommer()` (réessais EPERM/EBUSY de Windows) : une sauvegarde bloquée ne fait plus planter le serveur.
- Mails : un mail refusé passe en fin de file au lieu de bloquer les suivants. Rase envoyée à l'appli : identifiant `J<date>-<n>` pour une 2e rase le même jour (plus d'écrasement).
- Relais (dépôt seulement, pas déployé) : contrôle de géolocalisation de 3.6.1 retiré (ni Wi-Fi ni géolocalisation imposés au client). Le Worker en ligne n'avait pas ce contrôle.
- Tests : `tests-qr/*.js` n'utilisent plus un chemin fixe ; `app/tests/integration.test.js` adapté (un serveur peut valider un QR).
- Non changé volontairement : un ticket annulé ne remet pas le stock des ruptures (le plat a en général été servi).

### 3.8.0 (25/11/2026, Claude) — reprise de l'audit de ChatGPT (branche `analyse/2026-11-25`, PR à valider par Manil)
- BUG P1 confirmé et corrigé : `POST /api/ticket/annuler` marquait le ticket annulé AVANT de vérifier si la table pouvait être rouverte → le CA baissait malgré le message d'erreur. Toutes les vérifications passent maintenant avant toute modification.
- BUG P2 confirmé et corrigé : `POST /api/admin/pointage` écrivait l'heure avant de vérifier (départ avant l'arrivée enregistré). Heures vérifiées avant écriture, y compris pour un ajout.
- Sauvegarde durable : chaque requête POST (sauf `SANS_ECRITURE`) écrit la base sur le disque (fsync) AVANT de répondre. En cas d'échec : en-tête `X-Sauvegarde: echec`, nouvel essai 2 s plus tard, bannière rouge à la caisse (`etat.alertes.sauvegarde`). `etatSauvegarde` garde le dernier résultat.
- Impressions : historique `db.impressions` (600 dernières : transmis / imprimé (USB) / simulé / échec). Une impression en échec garde ses données 24 h pour une réimpression ciblée (`POST /api/impression/reimprimer`, une seule fois, 409 sinon) ou « Déjà sorti » (`/api/impression/ignorer`). Bannière « impression(s) n'ont pas pu sortir » pour caissiers et responsable. « Transmis » ne garantit pas le papier.
- Tables : `ouvrir` et le transfert refusent une salle/table qui n'existe pas sur le plan (comptoir et à emporter inchangés).
- Mises à jour : `/api/calme` répond non pendant une requête ou une impression en cours. Vérification toujours toutes les 15 min (décision de Manil : pas de nouvel installateur).
- Gestion → Diagnostic (responsable) : `GET /api/admin/diagnostic` et `POST /api/admin/diagnostic/imprimantes` (questions ESC/POS DLE EOT 1 et 4 aux imprimantes réseau ; sans réponse = « inconnu », jamais « OK » ; USB = présence dans Windows seulement).
- Commandes QR : NON changé — serveurs et maître d'hôtel valident toujours (Manil a confirmé le 25/11, contrairement à l'audit).
- Non fait, à décider : HTTPS entre écrans et caisse (demande un nouvel installateur + certificat), codes employés chiffrés (la vérification pendant la frappe a besoin des codes), sauvegarde automatique sur SRV MB (demande une modification de l'appli Rapports).
- Livraisons du site (demande de Manil) : le mail Web3Forms « Livraison … » est lu avec les réservations (`livraisonDepuisMail` dans `lireSite`) → `db.livraisons` (statut a_valider|acceptee|refusee). Bannière 🛵 pour caissiers ; « Client rappelé : créer la commande » (`POST /api/livraison/accepter`) ouvre une commande À emporter (client, heure, note « LIVRAISON · adresse ») avec les articles en brouillon : le caissier vérifie (cuissons) puis Envoyer. Article du site retrouvé par `produitDuSite` (nom identique, ou mots principaux + même prix) ; sinon « à ajouter à la main », jamais remplacé par un autre plat.
- Tests : `app/tests/audit-3.8.test.js` (base isolée, 13 groupes de scénarios) et `app/tests/livraisons.test.js` (faux Gmail IMAP local).

### 3.8.1 (25/11/2026, Claude) — numéro de table bien visible sur les tickets (demande de Manil)
- Ticket de caisse et addition : `grosTitre()` imprime « TABLE 17 » (ou « A EMPORTER E3 ») centré, double taille, gras, blanc sur noir (GS B). Salle et couverts passent sur la ligne en dessous. Si l'imprimante ignore GS B, le titre reste en double taille.
- Site (branche main) : l'objet du mail de livraison est « LIVRAISON À DOMICILE 🛵 : … ». Il doit toujours commencer par « Livraison » (`livraisonDeMail`, test `^\s*Livraison`).

### 3.8.2 (25/11/2026, Claude) — table 18 toujours offerte (demande de Manil)
- La table du patron (`config.tablePatron`, 18) est offerte automatiquement à l'encaissement (`estTablePatron` dans server.js) : mode `offert`, net 0, aucun code responsable, quel que soit le mode choisi (même l'encaissement rapide en espèces). Comptoir et à emporter non concernés.
- Pas dans le CA ni dans « Offerts » : une seule ligne « Table 18 offerte » (valeur consommée, `valeurPatron`) dans la rase, le rapport Z/X, le mail et Gestion → Rapports (`rapport().patron`).
- Écran : fenêtre simple « Table 18 offerte » → « Valider (offerte) ». Test : `app/tests/table-patron.test.js`.

### 3.9.0 (25/11/2026, Claude) — demandes de Manil
- Sortie de caisse : un caissier peut la supprimer sans code du responsable (fenêtre « Oui, supprimer »). Le journal garde qui l'a supprimée et qui l'avait saisie. Un serveur ne peut pas.
- Ruptures du jour obligatoires : le premier caissier connecté de la journée (à partir de 5 h, `jourRuptures()`) voit l'écran `viewRupturesJour` et ne peut rien faire (API → 423 sauf `LIBRE_RUPTURES`) avant `POST /api/ruptures/valider` (`db.rupturesJour` = {date, par, ts, epuises, limites}). Le responsable n'est pas bloqué. À l'installation, la journée en cours est considérée comme faite (pas de blocage en plein service).

### 3.9.1 (25/11/2026, Claude) — bons qui n'arrivent pas ou arrivent en retard
- `essaiReseau` : on lit et jette ce que renvoie l'imprimante, et on attend qu'elle ferme la connexion (2 s max) au lieu de tout couper 200 ms après l'envoi. Avant : octets d'état non lus + fermeture brutale (RST) → l'imprimante pouvait jeter le bon alors qu'il était noté « transmis ».
- Imprimante injoignable (connexion jamais établie) : 2 nouveaux essais automatiques (1,5 s puis 4 s). Jamais de nouvel essai si la connexion a été établie (pas de doublon).
- « Envoyer » imprime sur toutes les imprimantes en même temps (`Promise.all`) : une imprimante en panne ne retarde plus les autres.
- `reessayerBons()` toutes les 20 s : un bon (hors ticket) en échec depuis moins de 10 min est réimprimé seul avec « BON EN RETARD / Envoyé à HH:MM » en tête (`rec.auto` pour la copie, exclue des alertes). Après 10 min, il reste dans les alertes pour la main. `rec.cmd` = id de la commande ; « Réimprimer les bons » d'une table règle ses échecs (pas de double bon).

### 3.9.3 (26/11/2026, Claude) — tiroir qui ne s'ouvrait pas (signalé par Manil)
- `Doc.drawer()` envoie l'impulsion sur les deux broches (`ESC p 0` et `ESC p 1`, 100 ms) : le tiroir répond selon son câblage à l'une ou l'autre.
- Encaissement en espèces : la commande du tiroir part au DÉBUT du ticket (juste après l'initialisation), plus après la coupe.

### 3.10.2 (27/11/2026, Claude) — analyse quotidienne (branche `analyse/2026-11-27`, PR à valider par Manil)
- Remise (sans code depuis 3.9.4) : une remise qui ramène l'addition à 0 (100 %, ou montant en DA égal au total) est refusée sans le code du responsable (`pin`), avec le message « choisissez Offert ». Avant, un caissier pouvait offrir une table entière sans code en passant par « Remise en DA ». Les autres remises restent sans code.
- Reprise de la correction de la PR #25 (jamais fusionnée, son numéro 3.9.2 a été pris depuis) : imprimante de bons qui ne répond pas du tout → un seul essai de 5 s (`muette`), plus 3 essais (20 à 40 s de blocage sur « Envoyer ») ; `reessayerBons()` ne garde plus ses essais ratés dans l'historique et n'insiste pas sur une imprimante qui vient d'échouer (`enPanne`).
- Gestion → Imprimantes → « Tester » : `imprimer(…, { direct: true, auto: true })` imprime sur l'imprimante choisie, sans le renvoi Cuisine 2 → Cuisine de 3.10.1 (sinon impossible de vérifier Cuisine 2 après réparation) et sans nouvel essai automatique.
- Test `audit-3.8.test.js` mis à jour (il attendait encore le code du responsable pour toute remise).
- À savoir : `config.cuisine2Panne` n'a pas de bouton. Quand Cuisine 2 est réparée, il faut une mise à jour (ou un réglage à ajouter) pour arrêter le renvoi.
- Proposé, non fait : code du responsable au-dessus d'un seuil de remise (ex. 50 %) ; le maître d'hôtel (3.10.0) peut transférer une table vers la table 18 (toujours offerte) : lister les tickets de la table 18 dans le mail de rase ; limiter les essais sur les codes d'autorisation.

### 3.11.0 (27/11/2026, Claude) — carte (demande de Manil)
- Migration `db.carte311` : « Rigatoni au saumon » renommé « Tagliatelles au saumon » (même article, même prix 2 800 DA).
- Article système `gateau-anniv` « Gâteau d'anniversaire » (famille Desserts, `prixLibre: true`, `horsQr`, prix 0) : la fiche du plat
  demande le prix (obligatoire), envoyé dans la ligne (`x.prix`, entier 1 à 1 000 000, vérifié par `verifierLignes`). Gardé à prix libre par « Enregistrer » de la carte.
- À faire si Manil le demande : le site (branche main) affiche encore « Rigatoni au saumon ».


### 3.11.1 (28/11/2026, Claude) — analyse quotidienne (branche `analyse/2026-11-28`, PR à valider par Manil)
- Rase faite à la main sans internet : le mail de rase est gardé dans `db.mailsAttente` (`important`, `rase: <id du jour>`) et repart tout seul
  toutes les 5 min, comme pour la rase automatique. Avant, il n'était envoyé qu'une fois : sans internet à la fermeture, la rase n'arrivait
  jamais dans l'appli de gestion si personne n'appuyait sur « Renvoyer la rase ».
- `envoyerAttente()` : le mail envoyé est retiré par identité (plus de `shift()` : la file peut changer pendant l'envoi) ; une rase
  (manuelle ou automatique) partie plus tard passe à « envoyée » (`mailEnvoye`, `mailErreur` vidé) — avant, l'alerte rouge restait à l'écran Caisse.
  « Renvoyer la rase » réussi retire la copie en attente (pas de doublon).
- « Recommander le même » sur un article à prix libre (gâteau d'anniversaire) reprend le prix tapé. Avant : ligne à 0 DA et envoi refusé.
- Test : `app/tests/mail-rase.test.js` (faux serveur SMTP local).
- Proposé, non fait : sur le site (branche main), « Rigatoni au saumon » → « Tagliatelles au saumon » ; prix du gâteau modifiable par un caissier
  après l'envoi (aujourd'hui : annuler puis retaper) ; rappel des propositions du 27/11 (seuil de remise, tickets de la table 18 dans le mail de rase).

### 3.11.2 (28/11/2026, Claude) — moins de tickets (demande de Manil)
- `config.ticketAuto` (false, migration `db.ticket3112`) : à l'encaissement, la case « Imprimer le ticket » est décochée par défaut (table et vente rapide au comptoir ; l'ancien réglage par écran `mb_ticket` n'est plus lu). Le tiroir s'ouvre toujours en espèces (`tiroirAuto`). Gestion › Réglages : case « Imprimer le ticket automatiquement à chaque encaissement » pour revenir en arrière. Duplicata toujours possible.
- 3.11.3 : à la caisse (caissier/responsable), bouton « 🧾 Addition » directement sous le ticket entre « Envoyer » et « Encaisser » (`.tk-a3`, 3 colonnes) ; avant il fallait passer par le menu « ⋯ ». Les serveurs avaient déjà le bouton.

### 3.12.0 (28/11/2026, Claude) — planning des serveurs + retards au pointage
- `db.planning` = { userId: [dim…sam] } avec « HH:MM-HH:MM » ou null (repos). Migration `db.planning1` : feuille du gérant du 28/11
  (Zoheir, Youcef, Zahir, Mustapha, Abdou extra jeu/ven/sam, Ihab, Moncef, Wael). Wael créé ou repassé en « serveur » (commis de salle).
- Le restaurant ferme désormais à minuit (Mustapha et Abdou 16:00-00:00) ; vendredi ouverture 16h.
- Gestion → Pointage : tableau du planning modifiable + colonne « Prévu » + retard en minutes (arrivée − début prévu) par pointage
  et total par personne. API : `GET/POST /api/admin/planning`. Zoheir n'a pas de repos fixe (il cumule ses repos).

### 3.12.1 (29/11/2026, Claude) — commandes QR visibles sans être connecté + sonnerie (demande de Manil)
- `GET /api/qr/alerte` (publique, dans la liste `publique` de server.js, `alerte()` dans qr.js) : commandes QR en attente sans le détail des plats (salle, table, type).
- Écran de connexion : `qrVeiller()` interroge toutes les 3 s ; grand bandeau rouge `qrBanniereVeille()` « Nouvelle commande QR · Table X — connectez-vous pour la valider ». La validation demande toujours un serveur/caissier connecté.
- Son : `sonQr()` (3 × ding-dong, fort) à chaque nouvelle commande, connecté ou non, puis rappel toutes les 30 s tant qu'une commande attend (`qrSonner`). Toujours coupé par la case « Son à chaque nouvelle commande ».

### 3.12.2 (29/11/2026, Claude) — commande à emporter passée sur une table (demande de Manil)
- Commande À emporter : bouton « 🍽 Passer sur une table (le client mange sur place) » sous le bandeau client, et dans le menu ⋯. Ouvre la fenêtre de transfert (qui plantait avant pour une commande à emporter : la salle « emporter » n'existe pas dans le plan).
- `POST /api/commande/modifier` : à emporter → table autorisé pour tout serveur (`versTable`) ; table → table reste réservé à la caisse et au maître d'hôtel. Table occupée = regroupement (confirmation). `retrait` vidé, bons rattachés à la nouvelle table.
- `avisSurPlace()` : si des bons étaient déjà partis, bon « MESSAGE » aux mêmes postes : « ETAIT A EMPORTER E3 -> MAINTENANT SUR PLACE TABLE 17. NE PAS EMBALLER ».

### 3.12.3 (29/11/2026, Claude) — bon cuisine d'une commande QR jamais sorti (signalé par Manil : boureks + gambas tempura)
- Commande rejouée à l'identique en test : bons cuisine et asiatique bien produits → pas de bug d'aiguillage. Cause la plus probable : imprimante cuisine sans papier / capot ouvert, qui accepte le bon sur le réseau sans l'imprimer (noté « transmis »).
- `avantEnvoi(p)` dans `imprimerReseau` : avant chaque envoi réseau, état demandé (`etatImprimanteReseau(p, 1200)`, DLE EOT 1/4). « PLUS DE PAPIER » ou « hors ligne » → échec « … — rien imprimé » (alertes, carte QR rouge, `reessayerBons` toutes les 20 s). Imprimante qui ne répond pas à la question d'état : envoi normal, plus interrogée pendant 10 min (`sansEtat`).
- À vérifier au restaurant : Gestion → Diagnostic → historique des impressions de la commande du 29/11 vers 19h30.

### 3.12.4 (30/11/2026, Claude) — analyse quotidienne (branche `analyse/2026-11-30`, PR à valider par Manil)
- BUG corrigé : numéro des commandes à emporter (`POST /api/commande/ouvrir`). Il était calculé en comptant les commandes à emporter du jour :
  après « Passer sur une table » (3.12.2) le compte baissait, le numéro suivant était déjà pris et « Nouvelle commande à emporter » (ou
  l'acceptation d'une livraison du site) rouvrait la commande à emporter d'un autre client. Le numéro suit maintenant le plus grand numéro
  donné dans la journée ; une commande passée sur une table garde son ancien numéro dans `exEmporter` (nouveau champ, facultatif).
- « Passer sur une table » par un serveur : refusé si la table est réservée (bloquée), comme l'ouverture d'une table. Caisse et maître d'hôtel : inchangé.
- Reprise de la PR #29 (jamais fusionnée, son numéro 3.12.1 a été pris depuis) : retard au pointage compté seulement à la première arrivée
  du jour (`avecPlanning`), heures impossibles refusées dans le planning, tableau du planning qui tient en 1024 px.
- Tests : `app/tests/emporter-table.test.js`, `app/tests/planning-retard.test.js`.
- À observer au restaurant (non modifié) : depuis 3.12.3, la caisse ouvre une première connexion pour demander l'état de l'imprimante, la coupe,
  puis en ouvre une seconde tout de suite pour le bon. Testé seulement avec une fausse imprimante. Si une imprimante de bons sort moins de bons
  qu'avant ou affiche « hors ligne » à tort, le signaler (piste : petite pause entre les deux connexions, ou contrôle désactivable par imprimante).
- Proposé, non fait : un serveur peut toujours ouvrir la table 18 (offerte) ou y passer une commande à emporter — lister les tickets de la
  table 18 dans le mail de rase ; « Prévu » et « Retard » dans l'export des pointages ; seuil de remise avec code du responsable.

### 3.12.5 (30/11/2026, Claude) — suite de l'analyse (demande de Manil : « corrige tout », même branche et même PR #30)
- Mail de rase (`mailRase`) : bloc « Table 18 offerte — détail » (heure, n° de ticket, montant, serveur, caissier) juste avant la ligne
  `DONNEES-CAISSE`, qui ne change pas. Rien de plus sur le rapport Z imprimé.
- Export des pointages : colonnes « Prévu » et « Retard (min) » ajoutées à la fin (`avecPlanning`).
- `avantEnvoi` : pause de 150 ms entre la question d'état à l'imprimante et l'envoi du bon (même délai qu'entre deux bons). Précaution,
  testée seulement avec une fausse imprimante.
- Test : `app/tests/detail-patron-export.test.js`.
- Non fait, en attente de la réponse de Manil : code du responsable au-dessus d'un seuil de remise (quel seuil ?) ; interdire aux serveurs
  d'ouvrir la table 18.


### 3.12.6 (01/12/2026, Claude) — analyse quotidienne (branche `analyse/2026-12-01`, PR à valider par Manil ; contient aussi 3.12.4 et 3.12.5 de la PR #30)
- BUG corrigé (`POST /api/ticket/annuler`, « Remettre les articles sur la table ») : si la table avait été regroupée sur une autre après un
  paiement partiel, l'annulation de ce ticket rouvrait l'ancienne table (vide) et les articles restaient marqués « payés » par un ticket annulé :
  le chiffre baissait et les articles n'étaient plus jamais réclamés. On suit maintenant `fusionDans` jusqu'à la table d'arrivée ; si les articles
  du ticket ne sont plus sur aucune table, l'annulation « avec remise sur la table » est refusée avec un message (rien n'est modifié).
- Sécurité : `etatPublic()` masque `config.qr.secret` (clé du relais des commandes QR), comme le mot de passe du mail. Elle partait en clair dans
  `GET /api/etat` vers tous les écrans connectés (serveurs et cuisine compris). L'écran Gestion → Commandes QR utilise `GET /api/qr/admin` (déjà masqué).
- Test : `app/tests/annulation-regroupee.test.js`.
- Vu, non changé : `verifierLignes` accepte un article désactivé si un écran l'envoie encore (l'interface ne le propose pas) ; les comptes
  « cuisine » peuvent appeler réclame / message / addition par l'API (pas de bouton pour eux).
- Proposé, non fait : changer la clé du relais QR si un doute existe (elle a été visible des écrans depuis 3.6.0) ; rappel : seuil de remise avec
  code du responsable, table 18 réservée à la caisse, essais limités sur les codes d'autorisation.

### 3.12.7 (01/12/2026, Claude) — bons de serveurs qui ne sortaient pas à l'Asiatique (signalé par Manil, au hasard, autres imprimantes OK)
- Cause la plus probable : depuis 3.12.3, `avantEnvoi` ouvrait une 1re connexion pour l'état (DLE EOT), la fermait, puis en rouvrait une 2e
  150 ms après pour le bon. Certaines imprimantes acceptent cette 2e connexion sans imprimer → bon « transmis » jamais sorti (risque déjà noté en 3.12.4).
- `essaiReseau(p, buf, verifier)` : état demandé puis bon envoyé sur la MÊME connexion. Sans réponse à l'état en 1,2 s → bon envoyé quand même,
  état plus demandé pendant 10 min (`sansEtat`). « PLUS DE PAPIER » / « hors ligne » → échec, alerte et réessai auto comme avant. `avantEnvoi` supprimé.
- Pause entre deux bons sur la même imprimante : 150 → 400 ms (aussi après un échec).
- Testé avec de fausses imprimantes (répond / muette / sans papier / éteinte) : 1 seule connexion par bon. À vérifier au restaurant.

### 3.13.0 (01/12/2026, Claude) — Wafi gère les codes (demande de Manil)
- Champ utilisateur `gereCodes: true` (migration `db.codes313`, donné à Wafi ; Rayan en 3.13.1, `db.codes3131`). `gereCodes(u)` = responsable, ou caissier avec ce champ. Gardé par `POST /api/admin/users`.
- Onglet « Codes » du rail (`viewCodes`, `A.codeNouveau/codeChanger/codeEnregistrer`) : `GET /api/equipe/codes` (sans les responsables) et `POST /api/equipe/code`
  ({id, pin} = changer le code seulement, le rôle envoyé est ignoré ; {nom, role, pin} = créer, rôle serveur/maitre/caissier/cuisine, jamais admin). Code unique (409), journalisé.

### 3.13.2 (01/12/2026, Claude) — veille de la caisse principale (demande de Manil)
- `verifierInactivite` : à la caisse principale, un caissier ou le responsable est maintenant DÉCONNECTÉ (écran du code) après 30 s sans toucher l'écran, comme partout ailleurs. Avant, il revenait seulement au plan de salle, connecté : n'importe qui pouvait ouvrir une table sous son nom. Fenêtre ouverte (encaissement…) : 2 min (`VEILLE_FENETRE_SEC`). Brouillon gardé comme avant.
- `A.envoyer` : envoi réussi (toutes les impressions OK) → retour à l'écran du code, sauf caissier/responsable à la caisse principale (il reste sur le plan, la veille de 30 s s'applique). Si une imprimante n'a pas répondu, on reste sur le plan avec la fenêtre « Réimprimer les bons » (la veille déconnecte ensuite).

### 3.13.3 (01/12/2026, Claude) — Wael gère les codes (demande de Manil)
- `gereCodes(u)` accepte maintenant un serveur / maître d'hôtel qui a `gereCodes: true` (jamais un compte cuisine). Migration `db.codes3133` : Wael (serveur) reçoit le droit. Onglet « Codes » du rail, mêmes règles que Wafi/Rayan : pas les responsables, pas de changement de poste.

### 3.14.0 (02/12/2026, Claude) — « Arrivé avant le caissier » au pointage (demande de Manil)
- Écran de pointage (après l'autorisation du caissier) : case « Arrivé avant le caissier » que le caissier coche quand l'employé était là avant lui. Stocké `avantCaissier: true` sur le pointage (arrivée seulement).
- Simple marque : le retard reste calculé pareil (choix de Manil, il juge à la paie).
- Gestion → Pointage : pastille « ● avant le caissier » sur la ligne (cliquable pour ajouter/enlever via POST /api/admin/pointage {id, avantCaissier}), total « arrivé avant le caissier : N fois » par personne ; colonne ajoutée à la fin de l'export CSV ; mention dans le journal.

### 3.14.1 (03/12/2026, Claude) — Fraisier (demande de Manil)
- Migration `db.fraisier3141` : produit `ps-fraisier` « Fraisier », 1000 DA, catégorie `desserts-carte` (bon en cuisine). S'il existe déjà un « Fraisier », il est remis à 1000 DA et réactivé.
- Test : `app/tests/fraisier.test.js`.

## 3.14.2 — plus de confirm() natif
- Sous Electron/Windows, après une fenêtre `confirm()` de Windows (ex. « Annuler cette réservation ? »), les champs ne prenaient plus le clavier (nom du client impossible à écrire) jusqu'au redémarrage.
- Tous les `confirm()`/`alert()` de `public/app.js` sont remplacés par `await demander(msg)` (fenêtre Oui/Non de la caisse, `#dlg`) ou `toast`. Ne plus jamais utiliser `confirm`, `alert` ni `prompt`.

### 3.15.0 (04/12/2026, Claude) — pointages envoyés à l'appli de gestion (demande de Manil)
- Le mail de rase (`mailRase`) ajoute une ligne `DONNEES-POINTAGE {json}` après `DONNEES-CAISSE` (qui ne change pas) : `donneesPointage(date)` = 8 derniers jours de service (`jourServiceTs` : avant 5 h = la veille), chaque jour avec ses pointages {id, userId, nom, in, out, avantCaissier, corrige} (jour vide = liste vide), `planning` par nom d'employé, `equipe` (sans les responsables).
- La tâche planifiée de 0 h 41 range chaque jour dans la collection `pointagesCaisse` (id = date) et le planning dans `planningCaisse/actuel` de l'appli « Gestion La Maison Blanche ». La page Pointeuse de l'appli calcule retards, absences, oublis et les retenues/primes de la paie. Renvoyer 8 jours à chaque rase permet de prendre en compte les départs pointés après la rase et les corrections.
- L'ancienne pointeuse QR + selfie de l'appli de gestion est supprimée : le pointage se fait uniquement sur la caisse principale.
- Test : `app/tests/mail-rase.test.js` vérifie la ligne DONNEES-POINTAGE.

### 3.15.1 (04/12/2026, Claude) — plus jamais deux caisses principales
- Incident du 04/12 au soir : un écran de salle était réglé en « Caisse principale » (caisse vide, code 1234). Les tables lancées dessus n'arrivaient ni à la vraie caisse ni aux imprimantes.
- `chercherDoublon()` (server.js, seulement sous l'application, `CAISSE_APP=1`) : toutes les 60 s, la caisse envoie `MB-CAISSE?` sur le port 41234 ; pour chaque autre caisse principale qui répond, elle lit `/api/version` (qui donne maintenant `tickets` = nombre de tickets). Si l'autre a PLUS de tickets, ce PC passe en `doublon` : toutes les API sauf `/api/version` et `/api/calme` répondent 409 avec l'adresse de la vraie caisse.
- `public/app.js` (`verifierPrincipale`, toutes les 20 s) affiche alors un écran rouge bloquant « Mauvaise caisse » avec l'adresse et le bouton « Réglages de ce PC ». Il s'affiche aussi sur un écran de salle relié par erreur à ce faux PC.
- Limite : le choix du mode (setup.html, attente.html, main.js) est dans l'application Windows, pas dans le cœur mis à jour : il n'est pas protégé par un code sans nouvel installateur.

### 3.19.1 (06/12/2026, Claude) — analyse quotidienne (branche `analyse/2026-12-06`, PR à valider par Manil ; remplace la PR #36)
- Versions du 05/12 relues (non décrites plus haut) : 3.16.0 pointage libre tant qu'aucun caissier n'a pointé (`caissierPointe`), 3.17.0 historique
  rangé par mois dans `data/archives/archive-AAAA-MM.json` (`partagerBase`, `chargerArchives` ; `caisse.json` ne garde que le service en cours),
  3.18.0 réservations obligatoires à l'ouverture (`resasAFaire`, `db.resasJour`), 3.19.0 manques sur les additions (`db.manques`).
- BUG corrigé (3.18.0) : les réservations obligatoires utilisaient la date du calendrier. À minuit, le caissier encore en service (dernières tables,
  rase) était de nouveau bloqué par l'écran « Réservations obligatoires » (réservations du lendemain) : plus d'encaissement ni de rase (423).
  Maintenant `jourResas()` = journée de service (avant 5 h = la veille, comme `jourRuptures()`), pour `resasDuJour`, `resasAFaire`,
  `/api/reservation/appel`, `/api/reservations/valider` et `resasControle.aujourdhui`.
- BUG corrigé (3.19.0) : un manque encore « à compléter » restait après l'annulation de son ticket (espèces attendues fausses à la rase, puis
  retenue sur la paie). `POST /api/ticket/annuler` retire ces manques (journal « manque supprimé »). Plusieurs manques sur un même ticket ne
  peuvent plus dépasser le montant de l'addition.
- Veille : à la caisse principale, l'écran « Réservations obligatoires » laisse 2 min (comme une fenêtre ouverte) au lieu de 30 s : le caissier
  est au téléphone, le numéro doit rester affiché. Écrans de salle : toujours 30 s.
- Reprise de la PR #36 (jamais fusionnée, son numéro 3.15.2 a été dépassé) :
  - `POST /api/equipe/code` : le message « code déjà utilisé » permettait à une personne chargée des codes (Wafi, Rayan, Wael) de deviner le code
    d'un responsable, sans limite. Maintenant 5 refus par heure et par personne (`refusCodes`), chacun noté au journal ; le responsable n'est pas limité.
  - `essaiReseau` : l'envoi du bon ne peut partir qu'une fois par connexion (`parti`).
  - Gestion → Réglages : le texte disait encore « la caisse éteint le PC » ; il dit maintenant qu'elle ne l'éteint jamais, case « Éteindre le PC » retirée.
- Tests : `app/tests/analyse-3.19.1.test.js`, `codes-equipe.test.js`. `app/tests/fausse-heure.js` (chargé par `node -r`, variable `FAUSSE_HEURE=HH:MM`)
  fixe l'heure du serveur dans un test : à utiliser pour tout test qui dépend de l'heure (`resas-obligatoires.test.js` échouait entre 0 h et 5 h).
- Vu, non changé : un manque sur un ticket payé par carte ou chèque est aussi retiré des espèces attendues ; le texte « la caisse se rebloque dans
  30 min » de l'écran Réservations n'est vrai que tant que l'écran n'a pas été validé (ensuite seul le bandeau rouge reste) ; sans caissier pointé,
  n'importe qui peut pointer avec le code d'un collègue (choix de 3.16.0).
- Rappels en attente de Manil : codes de l'équipe lisibles dans le dépôt public (les changer depuis l'écran « Codes », vérifier que le responsable
  n'est plus 1234) ; code du responsable au-dessus d'un seuil de remise ; « mauvaise caisse » (3.15.1) : séparer le Wi-Fi des clients du réseau de la caisse.

### 3.19.2 (07/12/2026, Claude) — analyse quotidienne (branche `analyse/2026-12-07`, PR à valider par Manil ; contient la 3.19.1 et remplace la PR #37)
- Aucun changement sur `caisse` depuis le 05/12 : relecture par rotation (encaissement, remises, manques, sorties, rase, rase automatique, pointage, codes, carte).
- BUG corrigé (rase automatique, `verifierRaseAuto`) : une table encore ouverte à l'heure de la rase la reportait de 30 min, mais dès que cette
  table était encaissée (ticket après l'heure de la rase), la rase automatique était abandonnée pour toute la nuit : la journée restait ouverte
  et les ventes du lendemain s'ajoutaient à celles de la veille (une seule rase et un seul mail pour deux jours). `venteApresRase(j, debut)` :
  seul le ticket d'une commande OUVERTE APRÈS l'heure de la rase (le service continue) fait attendre la rase à la main ; le ticket d'une table
  ouverte avant ne compte plus. Même règle pour `raseAutoEtat` (bandeau). Les reports sont rattachés à la journée (`raseAutoJour`) : une rase
  faite à la main ne retarde plus la rase automatique de la nuit suivante.
- Fenêtre « Rase de fin de journée » : ligne « − Manques sur additions non complétés » (depuis 3.19.0 le total affiché ne correspondait plus
  aux deux lignes au-dessus) ; le pavé accepte « 0 » (journée sans espèces à retirer : « Clôturer » restait grisé).
- Test : `app/tests/analyse-3.19.2.test.js` (utilise `fausse-heure.js`, dure environ 1 min).
- Vu, non changé : `verifierLignes` ignore sans message un article supprimé de la carte pendant qu'un écran l'a encore en brouillon ;
  espèces à retirer négatives (sorties > espèces du jour) impossibles à taper à la rase (le caissier tape 0 et l'écart s'affiche).
- Rappels en attente de Manil : codes de l'équipe lisibles dans le dépôt public, seuil de remise avec code du responsable, manques sur tickets
  payés par carte ou chèque retirés des espèces attendues.

### 3.20.0 (07/12/2026, Claude) — pointage fiable : les départs se mettent à jour (signalé par Manil)
- Cause n°1 (caisse) : un pointage « ouvert » restait valable 20 h. Un départ oublié la veille faisait prendre l'ARRIVÉE du lendemain pour le départ de la veille, puis le vrai départ du soir devenait une nouvelle arrivée. `pointageOuvert(userId)` ne regarde plus que la journée de service en cours (`jourServiceTs`, avant 5 h = la veille). Même règle pour `caissierPointe()` (un caissier qui avait oublié son départ bloquait le pointage libre du matin). L'oubli est signalé à l'écran et dans le journal (réponse `oubli: {jour, arrivee}`), à corriger dans Gestion → Pointage.
- Cause n°2 (caisse) : double pointage (badge lu deux fois, double appui, réseau lent puis nouvel essai). Un 2e passage juste après un départ créait une nouvelle arrivée. Délai `PT_DOUBLON_MS` = 3 min dans les deux sens (« arrivée/départ déjà pointé à HH:MM (rien n'a changé) »). Écran (`pointer` / `pointerSuite`) : une seule demande à la fois, saisie ignorée 2,5 s après un pointage réussi, état « sans caissier » attendu avant de choisir le chemin (`S.ptLibre = null` au départ), après une erreur on reste sur l'écran de pointage.
- Cause n°3 (appli de gestion) : la rase part avant que le caissier et les serveurs pointent leur départ → dans le mail de rase, départs vides → « départ non pointé » (moitié de la journée) dans la paie jusqu'à la rase suivante. Chaque nuit à 4 h 30 (`verifierMailPointages`, une fois par journée `db.mailPointagesJour`), la caisse envoie « [Caisse MB] Pointages du JJ/MM/AAAA » avec la même ligne `DONNEES-POINTAGE` (8 jours). Envoi à la main : `POST /api/admin/mail-pointages {jour?}` (responsable). La tâche planifiée qui range les données dans l'appli passe de 0 h 41 à 4 h 41 et lit aussi ces mails.
- Test : `app/tests/pointage-fiabilite.test.js`.

### 3.20.1 (08/12/2026, Claude) — mail des pointages rattrapé
- Le 08/12, aucun mail « [Caisse MB] Pointages du 07/12 » n'est parti (PC éteint à 4 h 30 ou mise à jour pas encore installée). `verifierMailPointages` : après 5 h, si le mail de la journée de service de la veille n'est pas parti (`db.mailPointagesJour`), il part dès que le PC est allumé.
- Analyse des données du 06-07/12 : Walid, Imad, Wafi — arrivée du matin du 07/12 (9 h 05-9 h 12) prise pour le départ du 06/12, puis 2e pointage quelques secondes après. C'est le bug corrigé en 3.20.0 (publiée le 07/12 à 10 h 09, donc APRÈS ces pointages). À corriger à la main dans Gestion → Pointage.

### 3.21.0 (08/12/2026, Claude) — réparation automatique des pointages décalés (demande de Manil : « corrige tout »)
- Migration `db.pointage3210` → `reparerPointages()` : chaque pointage non corrigé à la main dont l'arrivée et le départ sont sur deux journées de service (signature du bug d'avant 3.20.0) est remis en ordre : l'heure du soir ferme l'arrivée ouverte du jour, sinon devient un « départ seul » (`in = out`, `arriveeManquante: true`) ; l'heure du matin devient l'arrivée (doublon < 3 min fusionné). Puis, par jour passé : deux pointages ouverts = arrivée + départ ; un pointage ouvert seul à 21 h ou plus (ou avant 5 h) = départ seul. Tout est listé dans le journal (« pointages réparés (3.21.0) »), champ `repare: '3.21.0'`.
- Départ seul : pas de retard calculé (`avecPlanning`), « arrivée non pointée » dans Gestion → Pointage (taper l'heure d'arrivée enlève la marque), « non pointée » dans l'export, `arriveeManquante` envoyé dans DONNEES-POINTAGE. Appli de gestion (pointage.js) : « Arrivée non pointée (½ journée) », pardonnable comme un oubli de départ.
- Pendant 3 jours après la réparation (`db.ptLongJusqua`), DONNEES-POINTAGE couvre 16 jours au lieu de 8, pour que l'appli reçoive les jours réparés plus anciens.
- Vérifié sur les vrais pointages du 28/11 au 07/12 (copie de l'appli de gestion) : ~45 corrections (Mustapha, Moh, Said, Walid, Imad, Wafi, Nabil, Hacene, Kamel, Zahir, Ahmed, Lotfi…).

### 3.21.1 (08/12/2026, Claude) — code du responsable
- Migration `db.codeResp3211` : responsable(s) avec le code 1504 → 1305 (demande de Manil). Rien si 1305 est déjà pris ; noté au journal.
### Analyse du 08/12/2026 (branche `analyse/2026-12-08`, PR #39 jamais fusionnée : son numéro 3.20.1 a été pris ; reprise dans la 3.21.2)
- La PR #38 (3.19.2) n'a pas été fusionnée et son numéro a été dépassé par la 3.20.0 : ses corrections (rase automatique abandonnée après la
  dernière table, fenêtre de rase, réservations obligatoires à minuit, manques sur ticket annulé, essais limités sur l'écran « Codes ») sont
  reprises ici telles quelles, par-dessus la 3.20.0. Voir les sections 3.19.1 et 3.19.2 ci-dessus.
- BUG corrigé (3.20.0, `public/app.js`) : après une erreur de pointage (code faux, « déjà pointé »), l'écran du code restait en mode pointage
  sans limite (avant 3.20.0 il revenait à « Caisse » au bout de 5 s). La personne suivante qui tapait son code pour ouvrir la caisse pointait
  à la place : un départ enregistré en plein service (validation automatique au 4e chiffre). `verifierPointageOublie()` (toutes les secondes) :
  sans appui pendant 30 s (`POINTAGE_VEILLE_SEC`, 60 s quand le caissier vient d'autoriser), l'écran revient à « Caisse ». Vaut aussi pour
  un appui sur « Pointer » laissé sans suite. Vérifié au navigateur (1024×768), pas de test Node (minuterie d'écran).
- 3.20.0 relue côté serveur (`pointageOuvert`, `caissierPointe`, délai de 3 min, mail de 4 h 30) : rien à corriger. À savoir : si le PC est
  éteint entre 4 h 30 et 5 h, le mail des pointages ne part pas cette nuit-là ; les départs arrivent alors avec la rase suivante (8 jours renvoyés).
- Relu par rotation, non changé : réclame, messages, annulation d'un plat, transfert et regroupement de tables, livraisons du site.
  `POST /api/commande/modifier` accepte un `serveurId` qui n'existe pas (caissier seulement, l'écran ne le propose pas).
- Rappels en attente de Manil : codes de l'équipe lisibles dans le dépôt public, seuil de remise avec code du responsable, manques sur tickets
  payés par carte ou chèque retirés des espèces attendues, essais limités sur le code du caissier pour annuler un plat.

### 3.21.2 (09/12/2026, Claude) — analyse quotidienne (branche `analyse/2026-12-09`, PR à valider par Manil ; contient les analyses des 06, 07 et 08/12 et remplace la PR #39)
- La PR #39 (3.20.1) n'a pas été fusionnée et son numéro a été pris par la 3.20.1 publiée le 08/12 : toutes ses corrections (écran de pointage
  qui restait ouvert, rase automatique abandonnée après la dernière table, fenêtre de rase, réservations obligatoires à minuit, manques sur
  ticket annulé, essais limités sur l'écran « Codes ») sont reprises ici telles quelles, par-dessus la 3.21.1.
- BUG corrigé (3.21.0, « départ seul » = `arriveeManquante`, `in = out` = heure du départ) quand le départ est après minuit (fermeture à 0 h) :
  - Gestion → Pointage : taper l'heure d'arrivée donnait « Le départ est avant l'arrivée » (l'heure était posée sur le jour du départ, donc
    après lui). `A.ptSet` pose l'arrivée la veille ; corriger seulement le départ garde « arrivée non pointée » (`in = out` envoyés, le
    serveur garde la marque dans ce cas).
  - `avecPlanning` : ce départ seul comptait comme « premier pointage » du lendemain → le retard de l'arrivée de l'après-midi n'était plus
    calculé ; son horaire « Prévu » était celui du lendemain. Il est maintenant rattaché à sa journée de service (date affichée, prévu, export).
  - Mail « Pointages du … » : « arrivée NON POINTÉE » au lieu de l'heure du départ. La ligne DONNEES-POINTAGE ne change pas.
- Test : `app/tests/analyse-3.21.2.test.js` (échoue sur la 3.21.1).
- 3.20.1, 3.21.0 et 3.21.1 relues. Vu, non changé : `reparerPointages` (déjà exécutée au restaurant) transforme en « départ seul » la
  première heure d'une chaîne décalée, même si c'était une vraie arrivée suivie d'un départ oublié (ex. arrivée 16 h, départ oublié) :
  le jour affiche « arrivée non pointée, départ 16 h » au lieu de « arrivée 16 h, départ non pointé ». À corriger à la main dans
  Gestion → Pointage (taper l'arrivée, puis le départ). Une demi-journée est comptée dans les deux cas.
- SÉCURITÉ, à faire par Manil : le nouveau code du responsable (3.21.1) est écrit dans ce dépôt, qui est PUBLIC, comme les codes de l'équipe.
  Le changer à la main dans Gestion → Équipe et ne plus jamais demander un changement de code par mise à jour (ou passer le dépôt en privé,
  ce qui demande un autre moyen de distribuer les mises à jour).
- Relu par rotation, non changé : réservations, ouverture de table, envoi, écran cuisine, ruptures, réimpressions, réglages, exports.
  À savoir : un compte « cuisine » peut marquer une réservation « arrivée » par l'API (pas de bouton) ; `doublon` ne se lève qu'au redémarrage.

### 3.21.3 (10/12/2026, Claude) — analyse quotidienne (branche `analyse/2026-12-10`, PR à valider par Manil ; contient la 3.21.2 et remplace la PR #40)
- Aucun changement sur `caisse` depuis la 3.21.1 du 08/12 : la PR #40 (3.21.2) n'est pas fusionnée, elle est reprise ici telle quelle.
- BUG corrigé (serveur HTTP) : `new URL(req.url)` était hors du `try`. Une seule requête avec une adresse illisible (`GET //`, envoyée par
  n'importe quel appareil du réseau, sans code) faisait planter le serveur (promesse rejetée non gérée) : écran « connexion à la caisse… »
  le temps du redémarrage, et deux plantages dans les 20 s après un démarrage faisaient abandonner la mise à jour en cours (`main.js`,
  `marquerMauvaise`). Réponse 400 « Adresse invalide » maintenant.
- SÉCURITÉ corrigée (`POST /api/login`) : pendant le blocage après 10 codes faux, tout identifiant envoyé dans le champ `badge` passait
  s'il était bon, y compris un simple code. Le blocage ne ralentissait donc pas quelqu'un qui essaie tous les codes depuis le réseau.
  Seul un vrai badge (`u.badge` identique) passe pendant un blocage ; un code dans `badge` est traité comme un code tapé.
- Test : `app/tests/analyse-3.21.3.test.js` (échoue sur la 3.21.2).
- Relu par rotation, non changé : encaissement (remises, séparation, plusieurs paiements, rendu), résumé de journée, rase et mail de rase,
  commandes QR (`qr.js`), suivi du bureau (`suivi.js`), équipe et codes, carte, réglages, exports, veille des écrans.
  À savoir : une table dont tous les articles sont offerts un par un s'encaisse à 0 DA avec le mode « mixte » (affichage seulement) ;
  un corps de requête `null` donne « Erreur interne » (500) sans plantage.
- Prix : site (`main`) et carte inchangés depuis le 04/12.
- Rappels en attente de Manil : codes (dont celui du responsable) lisibles dans le dépôt public, seuil de remise avec code du responsable,
  essais illimités sur le code du caissier pour annuler un plat (même famille que le blocage corrigé ici).
