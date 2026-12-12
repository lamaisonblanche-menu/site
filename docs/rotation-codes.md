# Rotation des codes de la caisse — fiche à valider par Manil

**Rien ne se fait sur la caisse du restaurant avant votre accord écrit.**

## Pourquoi

Le dépôt `lamaisonblanche-menu/site` est public. Les codes suivants y ont été écrits, en clair, entre la 3.2.3 et la 3.22.0
(et restent dans l'historique, même après la 3.22.1) :

| Compte | Où le code a été visible |
|---|---|
| Responsable (code d'avant le 08/12 **et** nouveau code du 08/12) | migration 3.21.1, AGENTS.md |
| Mustapha, Zoheir, Zahir | migration 3.3.3, AGENTS.md, tests |
| Lyes | migrations 3.2.5 et 3.3.4, AGENTS.md |
| Wafi | migration 3.5.7, AGENTS.md, tests |
| Youcef | migration 3.6.7, AGENTS.md |
| Toute l'équipe de départ (Ihab, Moncef, Abdou, etc.) | migration 3.2.3 (liste initiale) |
| Comptes de démonstration (responsable 1234, Caisse 1, Serveur 1) | depuis la 3.0 |

Les codes eux-mêmes ne sont volontairement pas recopiés ici.

À considérer comme exposés aussi : la clé du relais des commandes QR (visible des écrans de 3.6.0 à 3.12.6).

## Ordre proposé (le matin, avant l'ouverture, 15 min)

1. **Pré-requis** : la 3.22.1 est publiée et installée (sinon l'écran « Codes » affiche encore les codes).
2. **Responsable d'abord** : Gestion → Équipe → « Changer le code » sur chaque responsable → Enregistrer.
   Vérifier qu'aucun compte responsable actif n'a 1234 (se déconnecter, taper 1234 : doit être refusé).
3. **Caissiers chargés des codes** (Wafi, Rayan) et Wael : le responsable leur donne un nouveau code.
4. **Chaque employé** : l'employé tape lui-même son nouveau code dans l'écran « Codes », devant Wafi, Rayan ou vous.
   Personne n'a besoin de lire l'ancien.
5. **Comptes « Caisse 1 » et « Serveur 1 »** : vérifier qu'ils sont désactivés.
6. **Badges** : inchangés (ils ne sont pas dans le dépôt).
7. **Clé du relais QR** : la changer dans le compte Cloudflare puis dans Gestion → Commandes QR (à faire avec Claude, au calme).
8. **Contrôle** : Gestion → Journal : une ligne « code changé » par personne. Chacun se connecte une fois avec son nouveau code.

## Ce qui reste exposé

L'historique public garde les anciens codes : une fois changés, ils ne servent plus à rien.
Pour ne plus jamais avoir ce risque, deux pistes (à décider plus tard) : passer le dépôt en privé
(il faut alors un autre moyen pour que la caisse reçoive ses mises à jour), ou garder la règle
« aucun code dans le dépôt » (en place depuis la 3.22.1, vérifiée par un test).
