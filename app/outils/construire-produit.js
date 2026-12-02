// Fabrique la VERSION VENDUE de la caisse (installateur Windows à mettre sur clé USB).
// Le code de La Maison Blanche n'est pas modifié : tout est fait dans une copie temporaire.
//   node outils/construire-produit.js ["Nom du produit"] [dossier du profil]
// Résultat : ../dist-produit/Installer-<Nom>.exe
// La version vendue : aucune mise à jour par internet, aucun lien avec GitHub ni avec La Maison Blanche.
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');

const APP = path.join(__dirname, '..');
const NOM = process.argv[2] || 'Caisse Resto';
const PROFIL = path.resolve(process.argv[3] || path.join(APP, '..', 'profils', 'vierge'));
const BUILD = path.join(require('os').tmpdir(), 'construire-produit');
const SORTIE = path.join(APP, '..', 'dist-produit');
const fichier = NOM.replace(/[^A-Za-z0-9]+/g, '-');
const sh = (c, cwd) => execSync(c, { cwd, stdio: 'inherit' });

fs.rmSync(BUILD, { recursive: true, force: true });
fs.cpSync(APP, BUILD, { recursive: true, filter: s => !/[\\/](dist|data|node_modules|tests)([\\/]|$)/.test(s.slice(APP.length)) });

// 1. Marque « produit » : nom, pas de canal de mise à jour
fs.writeFileSync(path.join(BUILD, 'produit.json'), JSON.stringify({ nom: NOM, appId: 'caisse.' + fichier.toLowerCase(), canal: '' }, null, 2));

// 2. Textes et images de La Maison Blanche remplacés
const remplacer = (f, de, vers) => { const p = path.join(BUILD, f); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').split(de).join(vers)); };
for (const f of ['setup.html', 'attente.html', 'outils/icone-exe.js']) remplacer(f, 'Caisse La Maison Blanche', NOM);
remplacer('outils/icone-exe.js', 'La Maison Blanche', NOM);
remplacer('core/public/app.js', 'maisonblanchehydra@gmail.com', '');
for (const f of ['core/public/index.html', 'core/public/manifest.webmanifest', 'core/public/suivi.html', 'core/impression-usb.ps1']) {
  remplacer(f, 'Caisse La Maison Blanche', NOM); remplacer(f, 'Caisse MB', NOM); remplacer(f, 'La Maison Blanche', NOM);
}
const icone = path.join(PROFIL, 'icone.png');
for (const f of ['icon.png', 'logo.png', 'core/public/logo.png']) fs.copyFileSync(icone, path.join(BUILD, f));
fs.rmSync(path.join(BUILD, 'core', 'logo-ticket.bin'), { force: true });
fs.mkdirSync(path.join(BUILD, 'build'), { recursive: true });
execSync(`python3 -c "from PIL import Image; Image.open('${icone}').save('${path.join(BUILD, 'build', 'icon.ico')}', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])"`);

// 3. package.json : nom du produit + profil de départ embarqué
const pk = JSON.parse(fs.readFileSync(path.join(BUILD, 'package.json'), 'utf8'));
pk.name = 'caisse-' + fichier.toLowerCase(); pk.productName = NOM; pk.description = NOM; pk.author = NOM;
pk.build.appId = 'caisse.' + fichier.toLowerCase(); pk.build.productName = NOM;
pk.build.files.push('produit.json');
pk.build.extraResources.push({ from: PROFIL, to: 'profil' });
fs.writeFileSync(path.join(BUILD, 'package.json'), JSON.stringify(pk, null, 2));

// 4. Installateur
let nsi = fs.readFileSync(path.join(BUILD, 'outils', 'installeur.nsi'), 'utf8');
nsi = nsi.split('Caisse La Maison Blanche').join(NOM).split('caisse La Maison Blanche').join(NOM)
  .split('Installer-Caisse-La-Maison-Blanche').join('Installer-' + fichier).split('La Maison Blanche').join(NOM);
fs.writeFileSync(path.join(BUILD, 'outils', 'installeur.nsi'), nsi);

sh('npm ci --no-audit --no-fund', BUILD);
sh('npx electron-builder --win --x64', BUILD);
sh('makensis -V2 -DVERSION=' + pk.version + ' installeur.nsi', path.join(BUILD, 'outils'));

fs.mkdirSync(SORTIE, { recursive: true });
const exe = 'Installer-' + fichier + '.exe';
fs.copyFileSync(path.join(BUILD, 'dist', exe), path.join(SORTIE, exe));
console.log('\nInstallateur prêt :', path.join(SORTIE, exe));
