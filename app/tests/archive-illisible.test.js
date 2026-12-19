'use strict';
// 3.22.7 : une archive mensuelle illisible n'est plus ignorée en silence puis écrasée : copie gardée, historique repris
// dans la dernière sauvegarde quotidienne, bandeau d'alerte à la caisse.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  let token = '';
  const api = async (chemin, data) => {
    const r = await fetch(url + chemin, { method: data === undefined ? 'GET' : 'POST', headers: { 'x-token': token, 'content-type': 'application/json' }, ...(data === undefined ? {} : { body: JSON.stringify(data) }) });
    return { status: r.status, data: await r.json() };
  };
  token = (await api('/api/login', { pin: '1234' })).data.token;
  return { server, api };
}
async function vente(api, table) {
  const etat = (await api('/api/etat')).data;
  const p = etat.produits.find(x => x.actif && x.prix > 100 && !(x.options || []).length && x.id !== 'supplement-fixe' && !x.prixLibre);
  const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table, couverts: 2 })).data;
  assert.equal((await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: p.id, qte: 2 }] })).status, 200);
  const r = await api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: 2 * p.prix, imprimer: false });
  assert.equal(r.status, 200);
  return r.data.ticket;
}
const moisCourant = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); };

test('Archive du mois illisible : copie gardée, tickets repris de la sauvegarde, alerte, puis archive réécrite complète', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-arch-ill-'));
  const arch = path.join(dir, 'archives', 'archive-' + moisCourant() + '.json');
  let { server, api } = await demarrer(dir);
  let t1, t2, ca;
  try {
    t1 = await vente(api, '1'); t2 = await vente(api, '2');
    assert.equal((await api('/api/rase', { compte: t1.net + t2.net })).status, 200);
    ca = t1.net + t2.net;
    const a = JSON.parse(fs.readFileSync(arch, 'utf8'));
    assert.equal(a.tickets.length, 2, 'les 2 tickets de la journée clôturée sont dans l\'archive');
    // la sauvegarde quotidienne suivante (base complète) : on la fabrique comme le fait la caisse au premier enregistrement du jour
    const complet = (await api('/export/sauvegarde.json?t=' + encodeURIComponent((await api('/api/login', { pin: '1234' })).data.token))).data;
    assert.equal(complet.tickets.length, 2);
    fs.writeFileSync(path.join(dir, 'sauvegardes', 'caisse-2099-01-01.json'), JSON.stringify(complet));
  } finally { server.kill(); await sleep(400); }
  // le fichier d'archive est abîmé (tronqué)
  const abime = fs.readFileSync(arch, 'utf8').slice(0, 150);
  fs.writeFileSync(arch, abime);
  ({ server, api } = await demarrer(dir));
  try {
    const copies = fs.readdirSync(path.join(dir, 'archives')).filter(f => f.includes('.illisible-'));
    assert.equal(copies.length, 1, 'le fichier illisible est gardé de côté');
    assert.equal(fs.readFileSync(path.join(dir, 'archives', copies[0]), 'utf8'), abime);
    const etat = (await api('/api/etat')).data;
    assert.ok(etat.alertes.archives && etat.alertes.archives.length === 1, 'alerte affichée à la caisse');
    assert.equal(etat.alertes.archives[0].recupere, 2);
    assert.equal(etat.alertes.archives[0].depuis, '2099-01-01');
    const rap = (await api('/api/rapport?du=2000-01-01&au=2999-12-31')).data;
    assert.equal(rap.ca, ca, 'le chiffre du mois est de nouveau dans les rapports');
    // l'archive est réécrite tout de suite, complète et lisible
    const a = JSON.parse(fs.readFileSync(arch, 'utf8'));
    assert.deepEqual(a.tickets.map(t => t.num), [t1.num, t2.num]);
    // une nouvelle journée + rase : les anciens tickets restent dans l'archive (avant : seul le nouveau ticket restait)
    const t3 = await vente(api, '3');
    assert.equal((await api('/api/rase', { compte: t3.net })).status, 200);
    const a2 = JSON.parse(fs.readFileSync(arch, 'utf8'));
    assert.deepEqual(a2.tickets.map(t => t.num), [t1.num, t2.num, t3.num]);
  } finally { server.kill(); await sleep(400); }
  // redémarrage suivant : plus d'alerte, pas de 2e copie, tout est là
  ({ server, api } = await demarrer(dir));
  try {
    const etat = (await api('/api/etat')).data;
    assert.equal(etat.alertes.archives, null);
    assert.equal(fs.readdirSync(path.join(dir, 'archives')).filter(f => f.includes('.illisible-')).length, 1);
    const tok = (await api('/api/login', { pin: '1234' })).data.token;
    assert.equal((await api('/export/sauvegarde.json?t=' + tok)).data.tickets.length, 3);
  } finally { server.kill(); }
});

test('Archive illisible sans sauvegarde utilisable : la caisse démarre, garde la copie et prévient', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-arch-ill2-'));
  const arch = path.join(dir, 'archives', 'archive-' + moisCourant() + '.json');
  let { server, api } = await demarrer(dir);
  try { const t = await vente(api, '1'); assert.equal((await api('/api/rase', { compte: t.net })).status, 200); } finally { server.kill(); await sleep(400); }
  fs.writeFileSync(arch, '{"mois":');
  for (const f of fs.readdirSync(path.join(dir, 'sauvegardes'))) fs.writeFileSync(path.join(dir, 'sauvegardes', f), 'pas du json');
  ({ server, api } = await demarrer(dir));
  try {
    const etat = (await api('/api/etat')).data;
    assert.equal(etat.alertes.archives[0].recupere, 0);
    assert.equal(fs.readdirSync(path.join(dir, 'archives')).filter(f => f.includes('.illisible-')).length, 1);
    const t = await vente(api, '2');
    assert.equal(t.num, 2, 'la numérotation des tickets continue');
  } finally { server.kill(); }
});
