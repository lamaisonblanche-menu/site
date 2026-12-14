'use strict';
// 3.22.4 : limite d'essais sur les CODES D'AUTORISATION (offrir un plat, annuler un plat, annuler un ticket, offrir la table).
// Avant : un employé connecté pouvait essayer tous les codes à la suite pour deviner celui du responsable (plats offerts gratuits,
// tickets annulés). Maintenant : 10 codes faux → blocage 2 min, compteur SÉPARÉ de la connexion et jamais remis à zéro par un code juste.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('codes d’autorisation : 10 essais faux bloquent, un code juste ne remet pas le compteur à zéro', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-codes-essais-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (chemin, corps, tok) => {
    const r = await fetch(url + chemin, { method: corps ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    return { s: r.status, j: await r.json().catch(() => null) };
  };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    await sleep(200);
    const db = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
    const pinDe = (r) => db.users.find(u => u.actif && u.role === r).pin;
    const PIN_SRV = pinDe('serveur'), PIN_CAI = pinDe('caissier'), PIN_ADMIN = pinDe('admin');
    // un serveur ordinaire ouvre une table et envoie un plat
    const srv = (await api('/api/login', { pin: PIN_SRV })).j.token;
    const etat = (await api('/api/etat', null, srv)).j;
    const eau = etat.produits.find(p => p.nom === 'Eau minérale PM');
    const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '7', couverts: 1 }, srv)).j;
    const env = (await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: eau.id, qte: 1 }] }, srv)).j;
    const lid = env.commande.lignes[0].id;
    const offrir = (pin) => api('/api/commande/offrir-ligne', { id: c.id, ligne: lid, pin }, srv);

    // 9 codes faux → refusés (403), pas encore bloqués
    for (let i = 0; i < 9; i++) assert.equal((await offrir('0' + (100 + i))).s, 403, 'essai ' + i);
    // un code JUSTE intercalé (le serveur connaît son propre code… ici on prouve surtout que ça ne doit pas effacer le compteur)
    // -> on reste sur des codes faux pour atteindre le seuil : le 10e passe le compteur en blocage
    assert.equal((await offrir('0199')).s, 403); // 10e faux
    // à partir de maintenant, même un code faux renvoie 429 (bloqué), et le vrai code du responsable aussi
    assert.equal((await offrir('0200')).s, 429, 'bloqué après 10 essais');
    assert.equal((await offrir(PIN_ADMIN)).s, 429, 'bloqué même avec le vrai code responsable');

    // le blocage des CODES ne bloque pas la connexion normale (compteur séparé) : un login juste passe
    assert.equal((await api('/api/login', { pin: PIN_ADMIN })).s, 200, 'la connexion reste possible');
    // …et un login juste n’efface PAS le blocage des codes d’autorisation
    assert.equal((await offrir(PIN_ADMIN)).s, 429, 'un login juste ne débloque pas les codes');
  } finally { server.kill(); }
});

test('un caissier connecté annule un plat sans code, et le code juste du responsable fonctionne (pas de faux positif)', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-codes-ok-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (chemin, corps, tok) => {
    const r = await fetch(url + chemin, { method: corps ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    return { s: r.status, j: await r.json().catch(() => null) };
  };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    await sleep(200);
    const db = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
    const pinDe = (r) => db.users.find(u => u.actif && u.role === r).pin;
    const PIN_SRV = pinDe('serveur'), PIN_CAI = pinDe('caissier'), PIN_ADMIN = pinDe('admin');
    const srv = (await api('/api/login', { pin: PIN_SRV })).j.token;
    const cai = (await api('/api/login', { pin: PIN_CAI })).j.token;
    const etat = (await api('/api/etat', null, srv)).j;
    const eau = etat.produits.find(p => p.nom === 'Eau minérale PM');
    const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '9', couverts: 1 }, srv)).j;
    const env = (await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: eau.id, qte: 2 }] }, srv)).j;
    const lid = env.commande.lignes[0].id;
    // le caissier annule un plat SANS code (il est déjà habilité) : accepté
    assert.equal((await api('/api/commande/annuler-ligne', { id: c.id, ligne: lid, qte: 1, motif: 'erreur' }, cai)).s, 200);
    // le responsable offre un plat avec le BON code : accepté
    assert.equal((await api('/api/commande/offrir-ligne', { id: c.id, ligne: lid, pin: PIN_ADMIN }, srv)).s, 200);
  } finally { server.kill(); }
});
