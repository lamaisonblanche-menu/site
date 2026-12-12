'use strict';
// 3.22.1 : clôture de nuit (rase automatique 02:00) et pointage autour de minuit.
// Horloge fixée par FAUSSE_TS (fausse-heure.js). Aucune vraie donnée : base temporaire.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const H = (jourDecale, h, m) => { const d = new Date(); d.setDate(d.getDate() + jourDecale); d.setHours(h, m, 0, 0); return d.getTime(); };
const ymd = ts => { const x = new Date(ts); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const lire = dir => JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));

async function demarrer(dir, ts) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const args = ts ? ['-r', path.join(__dirname, 'fausse-heure.js')] : [];
  const server = spawn(process.execPath, [...args, path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, ...(ts ? { FAUSSE_TS: String(ts) } : {}) }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { server, api, stop: async () => { server.kill(); await sleep(300); } };
}
async function attendre(dir, cond, sec) {
  for (let i = 0; i < sec * 2; i++) { await sleep(500); try { const db = lire(dir); if (cond(db)) return db; } catch {} }
  return lire(dir);
}
// Base : journée ouverte hier à midi, rase automatique 02:00, codes de test fictifs.
async function preparer(prefixe) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefixe));
  const s = await demarrer(dir); await s.stop();
  const db = lire(dir);
  const hier = H(-1, 12, 0);
  db.users.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true });
  db.users.push({ id: 't-serv', nom: 'Serveur T', pin: '0827', role: 'serveur', actif: true });
  db.rupturesJour = { date: ymd(hier), par: 'Caissier T', ts: 1 };
  db.resasJour = { date: ymd(hier), par: 'Caissier T', ts: 1, nombre: 0 };
  db.config.raseAuto = { actif: true, heure: '02:00', extinction: false };
  db.config.mail = { actif: false };
  db.seq.jour = (db.seq.jour || 0) + 1;
  db.jours.push({ id: 'J' + db.seq.jour, n: db.seq.jour, date: ymd(hier), ouvert: hier, clos: null, rase: null });
  fs.writeFileSync(path.join(dir, 'caisse.json'), JSON.stringify(db));
  return { dir, journee: 'J' + db.seq.jour };
}
const produitSimple = e => e.produits.find(p => p.actif && !(p.options || []).length && p.prix > 0 && !p.prixLibre && p.id !== 'supplement-fixe');

// 01:50 : dernière table ouverte (avant 2 h), article envoyé.
async function tableDuSoir(dir) {
  const s = await demarrer(dir, H(0, 1, 50));
  try {
    const cais = (await s.api('/api/login', { pin: '0813' })).data.token;
    const e = (await s.api('/api/etat', undefined, cais)).data;
    const p = produitSimple(e);
    const c = (await s.api('/api/commande/ouvrir', { salle: e.config.salles[0].id, table: String(e.config.salles[0].tables[0].n), couverts: 2 }, cais)).data;
    assert.equal((await s.api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: p.id, qte: 1 }] }, cais)).status, 200);
    await sleep(1500);
    return { p, c };
  } finally { await s.stop(); }
}

test('Scénario 1 : dernière table ouverte avant 2 h, encaissée après 2 h → rase gardée, faite à l’échéance malgré un redémarrage', { timeout: 180000 }, async () => {
  const { dir, journee } = await preparer('mb-cloture1-');
  const { p, c } = await tableDuSoir(dir);
  // 02:00 : table encore ouverte → report à 02:30
  let s = await demarrer(dir, H(0, 2, 0));
  try {
    await attendre(dir, d => d.journal.some(x => x.action === 'rase automatique reportée'), 25);
    assert.deepEqual(lire(dir).raseAutoPlan, { jour: journee, report: 1 }, 'report enregistré dans la base');
    const cais = (await s.api('/api/login', { pin: '0813' })).data.token;
    assert.equal((await s.api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: p.prix, imprimer: false }, cais)).status, 200);
    const et = (await s.api('/api/etat', undefined, cais)).data.raseAutoEtat;
    assert.ok(et, 'rase toujours prévue après encaissement de la table de 1 h 50');
    assert.equal(et.ts, H(0, 2, 30), 'échéance annoncée : 02:30');
  } finally { await s.stop(); }
  // 02:15 : redémarrage (mise à jour, coupure) AVANT l'échéance → pas de rase anticipée, échéance toujours 02:30
  s = await demarrer(dir, H(0, 2, 15));
  try {
    const cais = (await s.api('/api/login', { pin: '0813' })).data.token;
    const et = (await s.api('/api/etat', undefined, cais)).data.raseAutoEtat;
    assert.ok(et, 'après redémarrage, la rase reste prévue');
    assert.equal(et.ts, H(0, 2, 30), 'après redémarrage, l’échéance reste 02:30');
    await sleep(17000); // un passage de verifierRaseAuto (toutes les 15 s)
    assert.ok(!lire(dir).jours.find(j => j.id === journee).rase, 'pas de rase avant l’échéance');
  } finally { await s.stop(); }
  // 02:31 : nouveau démarrage → rase faite
  s = await demarrer(dir, H(0, 2, 31));
  try {
    const db = await attendre(dir, d => !!(d.jours.find(j => j.id === journee) || {}).rase, 25);
    const j = db.jours.find(x => x.id === journee);
    assert.ok(j.rase && j.rase.automatique, 'rase automatique faite');
    assert.equal(j.rase.nbTickets, 1);
    assert.equal(db.raseAutoPlan, null, 'plan de report remis à zéro après la rase');
  } finally { await s.stop(); }
});

test('Scénario 2 : nouvelles ventes après 2 h → clôture manuelle, pas de rase automatique', { timeout: 180000 }, async () => {
  const { dir, journee } = await preparer('mb-cloture2-');
  const { p, c } = await tableDuSoir(dir);
  let s = await demarrer(dir, H(0, 2, 5));
  try {
    const cais = (await s.api('/api/login', { pin: '0813' })).data.token;
    assert.equal((await s.api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: p.prix, imprimer: false }, cais)).status, 200);
    // le service continue : vente nouvelle ouverte après 2 h
    const k = (await s.api('/api/commande/ouvrir', { salle: 'comptoir', table: 'comptoir' }, cais)).data;
    await s.api('/api/commande/envoyer', { id: k.id, lignes: [{ pid: p.id, qte: 1 }] }, cais);
    assert.equal((await s.api('/api/commande/encaisser', { id: k.id, mode: 'especes', recu: p.prix, imprimer: false }, cais)).status, 200);
    assert.equal((await s.api('/api/etat', undefined, cais)).data.raseAutoEtat, null, 'plus de rase automatique annoncée');
  } finally { await s.stop(); }
  // 05:30 (même après la fenêtre de 3 h) : toujours pas de rase automatique
  s = await demarrer(dir, H(0, 5, 30));
  try {
    await sleep(17000);
    assert.ok(!lire(dir).jours.find(j => j.id === journee).rase, 'aucune rase automatique pendant le service');
    // la rase à la main reste possible
    const cais = (await s.api('/api/login', { pin: '0813' })).data.token;
    // après 5 h, la caisse demande d'abord les ruptures du jour et les réservations (règles 3.9.0 / 3.18.0, inchangées)
    await s.api('/api/ruptures/valider', {}, cais);
    await s.api('/api/reservations/valider', {}, cais);
    const r = await s.api('/api/rase', { compte: p.prix * 2, completePar: '', commentaire: 'test' }, cais);
    assert.equal(r.status, 200, 'rase manuelle acceptée : ' + JSON.stringify(r.data));
    const j = lire(dir).jours.find(x => x.id === journee);
    assert.ok(j.rase && !j.rase.automatique, 'rase faite à la main');
    assert.equal(j.rase.nbTickets, 2);
  } finally { await s.stop(); }
});

test('Pointage autour de minuit avec les boutons Arrivée / Départ', { timeout: 120000 }, async () => {
  const { dir } = await preparer('mb-pointage-');
  const pt = (s, pin, type) => s.api('/api/pointage', { pin, type });
  // 23:50 : arrivée (pointage libre : aucun caissier pointé)
  let s = await demarrer(dir, H(0, 23, 50));
  try {
    const r = await pt(s, '0827', 'arrivee');
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.type, 'arrivee');
  } finally { await s.stop(); }
  // 00:05 (lendemain) : « Arrivée » par erreur → refusé (même journée de service)
  s = await demarrer(dir, H(1, 0, 5));
  try {
    const r = await pt(s, '0827', 'arrivee');
    assert.equal(r.status, 400); assert.match(r.data.error || r.data.erreur || JSON.stringify(r.data), /Départ/);
    // 00:05 : « Départ » → ferme l'arrivée de 23:50 (pas de « départ seul »)
    const d = await pt(s, '0827', 'depart');
    assert.equal(d.status, 200, JSON.stringify(d.data)); assert.equal(d.data.type, 'depart'); assert.ok(!d.data.sansArrivee);
    assert.equal(d.data.duree, 15);
    // double appui juste après : rien ne change
    const dd = await pt(s, '0827', 'depart');
    assert.notEqual(dd.status, 200);
  } finally { await s.stop(); }
  // 09:00 : arrivée du matin = nouvelle journée, pas prise pour un départ
  s = await demarrer(dir, H(1, 9, 0));
  try {
    const r = await pt(s, '0827', 'arrivee');
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.type, 'arrivee'); assert.ok(!r.data.oubli);
  } finally { await s.stop(); }
  const p = lire(dir).pointages.filter(x => x.userId === 't-serv').sort((a, b) => a.in - b.in);
  assert.equal(p.length, 2);
  assert.ok(p[0].in >= H(0, 23, 50) && p[0].in < H(0, 23, 51), 'arrivée 23:50');
  assert.ok(p[0].out >= H(1, 0, 5) && p[0].out < H(1, 0, 6), 'départ 00:05 sur le même pointage');
  assert.ok(!p[0].arriveeManquante);
  assert.equal(p[1].out, null);
});
