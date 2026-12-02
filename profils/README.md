# Version « produit » de la caisse (vente à d'autres restaurants)

Branche `produit/version-vente`. Ne jamais fusionner dans `caisse` ni dans `main` :
la caisse de La Maison Blanche ne change pas (sans `CAISSE_PROFIL`, elle se comporte exactement comme avant).

## Principe
Un **profil** = un dossier qui décrit un restaurant :

| Fichier | Contenu |
|---|---|
| `config.json` | nom, adresse, téléphone, pied de ticket, fond de caisse, imprimantes, sociétés… |
| `menu.json` | carte : `[famille, poste, couleur, [[plat, prix], …]]` |
| `salles.json` | plans de salle (tables et positions) |
| `equipe.json` | comptes de départ (`nom`, `role` admin/caissier/maitre/serveur/cuisine, `pin`) |
| `public/logo.png` | logo affiché dans l'interface |
| `logo-ticket.bin` | (facultatif) logo imprimé sur les tickets |

Avec un profil, les réglages propres à La Maison Blanche (équipe, carte, prix du site, sociétés,
table 18 offerte, suppléments…) ne sont pas appliqués.

## Démo « Le Jardin d'Olive » (restaurant fictif)
```
cd app/core
CAISSE_PROFIL=../../profils/demo CAISSE_DATA=/tmp/demo PORT=8099 node server.js
node ../../profils/demo/remplir-demo.js http://localhost:8099   # service fictif
```
Codes : Gérant 1234 · Caisse (Sofia) 1111 · Serveurs 2222 / 3333 · Maître d'hôtel 4444 · Cuisine 5555.
