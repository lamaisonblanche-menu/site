'use strict';
// 3.19.2 : rase automatique après l'encaissement d'une table restée ouverte à l'heure de la rase.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir, heure) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const args = heure ? ['-r', path.join(__dirname, 'fausse-heure.js')] : [];
  const server = spawn(process.execPath, [...args, path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, ...(heure ? { FAUSSE_HEURE: heure } : {}) }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { server, api };
}
const jour = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
const lire = dir => JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));

// Prépare une base : journée ouverte hier à midi, rase automatique à 02:00, jamais faite.
async function preparer(prefixe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefixe));
  const { server } = await demarrer(dir); server.kill(); await sleep(300);
  const db = lire(dir);
  const hier = new Date(); hier.setDate(hier.getDate() - 1); hier.setHours(12, 0, 0, 0);
  db.users.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true });
  db.rupturesJour = { date: jour(hier), par: 'Caissier T', ts: 1 };
  db.resasJour = { date: jour(hier), par: 'Caissier T', ts: 1, nombre: 0 };
  db.config.raseAuto = { actif: true, heure: '02:00', extinction: false };
  db.config.mail = { actif: false };
  db.seq.jour = (db.seq.jour || 0) + 1;
  db.jours.push({ id: 'J' + db.seq.jour, n: db.seq.jour, date: jour(hier), ouvert: hier.getTime(), clos: null, rase: null });
  fs.writeFileSync(path.join(dir, 'caisse.json'), JSON.stringify(db));
  return dir;
}
// À 1 h 50 (avant l'heure de la rase), une table est ouverte avec un article envoyé, puis la caisse redémarre.
async function tableDuSoir(dir) {
  const { server, api } = await demarrer(dir, '01:50');
  try {
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    const e = (await api('/api/etat', undefined, cais)).data;
    const eau = e.produits.find(p => p.actif && !(p.options || []).length && p.prix > 0 && !p.prixLibre && p.id !== 'supplement-fixe');
    const c = (await api('/api/commande/ouvrir', { salle: e.config.salles[0].id, table: String(e.config.salles[0].tables[0].n), couverts: 2 }, cais)).data;
    assert.equal((await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: eau.id, qte: 1 }] }, cais)).status, 200);
    await sleep(2500);
    return { journee: e.jour.id, eau, c };
  } finally { server.kill(); await sleep(300); }
}
async function attendre(dir, cond, sec) {
  for (let i = 0; i < sec * 2; i++) { await sleep(500); try { const db = lire(dir); if (cond(db)) return db; } catch {} }
  return lire(dir);
}

test('Rase automatique : la table restée ouverte à 2 h, une fois encaissée, ne bloque plus la rase', { timeout: 120000 }, async () => {
  const dir = await preparer('caisse-raseauto-');
  const { journee, eau, c } = await tableDuSoir(dir);
  let { server, api } = await demarrer(dir, '02:00');
  try {
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    // la rase automatique voit la table ouverte : elle se reporte de 30 minutes
    let db = await attendre(dir, d => d.journal.some(x => x.action === 'rase automatique reportée'), 25);
    assert.ok(db.journal.some(x => x.action === 'rase automatique reportée'), 'report attendu (table ouverte)');
    // le caissier encaisse la dernière table à 2 h 00 et s'en va, sans faire la rase à la main
    assert.equal((await api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: eau.prix, imprimer: false }, cais)).status, 200);
    // l'écran annonce toujours la rase automatique (elle n'est pas abandonnée)
    assert.ok((await api('/api/etat', undefined, cais)).data.raseAutoEtat, 'la rase automatique reste prévue après l’encaissement de la table');
    // une vente NOUVELLE après l'heure de la rase (service qui continue) : là, la rase automatique attend la rase à la main
    const k = (await api('/api/commande/ouvrir', { salle: 'comptoir', table: 'comptoir' }, cais)).data;
    await api('/api/commande/envoyer', { id: k.id, lignes: [{ pid: eau.id, qte: 1 }] }, cais);
    assert.equal((await api('/api/commande/encaisser', { id: k.id, mode: 'especes', recu: eau.prix, imprimer: false }, cais)).status, 200);
    assert.equal((await api('/api/etat', undefined, cais)).data.raseAutoEtat, null, 'vente nouvelle après 2 h : pas de rase automatique en plein service');
  } finally { server.kill(); await sleep(300); }
  assert.ok(!lire(dir).jours.find(j => j.id === journee).rase, 'pas de rase pendant le service');
});

test('Rase automatique : à l’échéance du report, la journée est clôturée (table encaissée entre-temps)', { timeout: 120000 }, async () => {
  const dir = await preparer('caisse-raseauto2-');
  const { journee, c, eau } = await tableDuSoir(dir);
  let { server, api } = await demarrer(dir, '02:00');
  try {
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    await attendre(dir, d => d.journal.some(x => x.action === 'rase automatique reportée'), 25);
    assert.equal((await api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: eau.prix, imprimer: false }, cais)).status, 200);
    await sleep(2500); // sauvegarde sur disque
  } finally { server.kill(); await sleep(300); }
  // 2 h 31 : le PC a redémarré entre-temps (mise à jour, coupure) ; la table de 2 h est payée, rien d'autre n'a été vendu
  ({ server, api } = await demarrer(dir, '02:31'));
  try {
    const db = await attendre(dir, d => !!(d.jours.find(j => j.id === journee) || {}).rase, 25);
    const j = db.jours.find(x => x.id === journee);
    assert.ok(j.rase, 'la rase automatique doit se faire');
    assert.equal(j.rase.automatique, true);
    assert.equal(j.rase.nbTickets, 1);
  } finally { server.kill(); }
});
