// Licence de la version vendue (sans effet sur la caisse de La Maison Blanche).
// - Chaque PC de caisse principale a un « code poste » (empreinte de Windows, stable).
// - Une clé d'activation = données (poste, restaurant, fin) signées Ed25519 par le vendeur.
//   La clé publique est ici ; la clé privée reste UNIQUEMENT chez le vendeur (générateur de licences).
// - Sans clé : essai de 14 jours, puis la caisse se bloque (consultation possible, plus d'encaissement).
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const { execFileSync } = require('child_process');

const CLE_PUBLIQUE = 'MCowBQYDK2VwAyEAGdD8TTU9gOGvE0tViFWzYkghDHmkqzZF2M5ds9OW2cQ=';
const ESSAI_JOURS = 14;
const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deb64u = s => Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64');

function empreinteSysteme() {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
      const m = /MachineGuid\s+REG_SZ\s+([0-9a-f-]+)/i.exec(out); if (m) return m[1].toLowerCase();
    }
    for (const f of ['/etc/machine-id', '/var/lib/dbus/machine-id']) if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8').trim();
  } catch (e) {}
  return os.hostname();
}
let posteCache = null;
function codePoste() {
  if (posteCache) return posteCache;
  const h = crypto.createHash('sha256').update('caisse:' + empreinteSysteme()).digest();
  const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let s = ''; for (let i = 0; i < 16; i++) s += A[h[i] % 32];
  return (posteCache = s.match(/.{4}/g).join('-'));
}

// clé = base64url(JSON {v, p: code poste, r: restaurant, e: 'AAAA-MM-JJ' ou ''}) + '.' + base64url(signature)
function lireCle(cle) {
  const [d, sig] = String(cle || '').replace(/\s+/g, '').split('.');
  if (!d || !sig) throw new Error('Clé incomplète : copiez-la en entier');
  const pub = crypto.createPublicKey({ key: Buffer.from(CLE_PUBLIQUE, 'base64'), format: 'der', type: 'spki' });
  if (!crypto.verify(null, Buffer.from(d), pub, deb64u(sig))) throw new Error('Clé invalide');
  const p = JSON.parse(deb64u(d).toString('utf8'));
  if (p.p !== codePoste()) throw new Error('Cette clé est pour un autre PC (code poste ' + p.p + ')');
  return p;
}

module.exports = function licence(DATA) {
  const F = path.join(DATA, 'licence.json'), ESSAI = path.join(DATA, 'essai.json');
  const lire = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  // début de l'essai gardé à deux endroits (effacer le dossier des données ne relance pas l'essai)
  const ESSAI2 = path.join(os.homedir(), '.caisse-poste');
  const connus = [lire(ESSAI), lire(ESSAI2)].map(x => x && +x.debut).filter(x => x > 0);
  const debut = connus.length ? Math.min(...connus) : Date.now();
  for (const f of [ESSAI, ESSAI2]) try { fs.writeFileSync(f, JSON.stringify({ debut })); } catch (e) {}
  function etat() {
    const poste = codePoste(), auj = new Date().toISOString().slice(0, 10);
    const l = lire(F);
    if (l && l.cle) {
      try {
        const p = lireCle(l.cle);
        if (!p.e || p.e >= auj) return { statut: 'active', poste, restaurant: p.r || '', fin: p.e || '' };
        return { statut: 'expiree', poste, restaurant: p.r || '', fin: p.e, message: 'Licence terminée le ' + p.e };
      } catch (e) { /* clé d'un autre PC ou abîmée : retour à l'essai */ }
    }
    const reste = Math.ceil(ESSAI_JOURS - (Date.now() - debut) / 864e5);
    return reste > 0 ? { statut: 'essai', poste, joursRestants: reste } : { statut: 'expiree', poste, message: 'Période d\'essai terminée' };
  }
  function activer(cle) {
    const p = lireCle(cle);
    const auj = new Date().toISOString().slice(0, 10);
    if (p.e && p.e < auj) throw new Error('Clé déjà expirée (' + p.e + ')');
    fs.writeFileSync(F, JSON.stringify({ cle: String(cle).replace(/\s+/g, ''), active: Date.now() }));
    return etat();
  }
  return { etat, activer, codePoste };
};
module.exports.codePoste = codePoste;
