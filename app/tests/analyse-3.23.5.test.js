'use strict';
// 3.23.5 (analyse du 23/12/2026) : base temporaire, aucune vraie donnée.
//  - « Réimprimer » d'une commande QR plantait toujours et bloquait ensuite /api/calme (mises à jour automatiques) ;
//  - les copies « rase-auto-J… » faisaient effacer les sauvegardes quotidiennes ;
//  - POST /api/admin/config renvoyait le mot de passe du mail et la clé du relais ;
//  - le mode « mixte » était accepté comme mode de paiement (vente absente de la rase).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, PORT: String(port), CAISSE_DATA: dir }; delete env.CAISSE_APP;
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { server, api, port, dir, stop: async () => { server.kill(); await sleep(300); } };
}
async function comptes(s) {
  const adm = (await s.api('/api/login', { pin: '1234' })).data.token;
  const l = (await s.api('/api/equipe/codes', undefined, adm)).data;
  const id = nom => l.find(x => x.nom === nom).id;
  await s.api('/api/equipe/code', { id: id('Mustapha'), pin: '0827' }, adm);
  await s.api('/api/equipe/code', { id: id('Wafi'), pin: '0813' }, adm);
  const srv = (await s.api('/api/login', { pin: '0827' })).data.token, cai = (await s.api('/api/login', { pin: '0813' })).data.token;
  await s.api('/api/ruptures/valider', { epuises: [], limites: {} }, cai);
  const etat = (await s.api('/api/etat', undefined, adm)).data;
  return { adm, srv, cai, etat };
}
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('Sauvegardes : les copies rase-auto ne font plus effacer les sauvegardes quotidiennes', async () => {
  const dir = tmp('mb-sauv-');
  const sv = path.join(dir, 'sauvegardes'); fs.mkdirSync(sv, { recursive: true });
  // 40 sauvegardes quotidiennes anciennes + 95 copies de rase automatique
  for (let i = 1; i <= 40; i++) fs.writeFileSync(path.join(sv, 'caisse-2026-' + (i <= 30 ? '10-' + String(i).padStart(2, '0') : '11-' + String(i - 30).padStart(2, '0')) + '.json'), '{}');
  for (let i = 1; i <= 95; i++) fs.writeFileSync(path.join(sv, 'rase-auto-J' + i + '.json'), '{}');
  // une copie plus récente avec un petit numéro (base restaurée) : gardée, car c'est la date du fichier qui compte
  const vieux = new Date(Date.now() - 30 * 864e5); for (let i = 1; i <= 95; i++) fs.utimesSync(path.join(sv, 'rase-auto-J' + i + '.json'), vieux, vieux);
  fs.writeFileSync(path.join(sv, 'rase-auto-J3.json'), '{"recent":1}');
  const s = await demarrer(dir);
  try {
    const f = fs.readdirSync(sv);
    const quot = f.filter(x => /^caisse-/.test(x)), auto = f.filter(x => /^rase-auto-/.test(x));
    assert.equal(quot.length, 41, 'les 40 sauvegardes quotidiennes + celle du jour sont gardées');
    assert.equal(auto.length, 10, 'seules les 10 dernières copies rase-auto restent');
    assert.ok(auto.includes('rase-auto-J95.json') && auto.includes('rase-auto-J87.json') && !auto.includes('rase-auto-J86.json'), 'ce sont bien les plus récentes (ordre numérique à date égale)');
    assert.ok(auto.includes('rase-auto-J3.json'), 'la copie la plus récente est gardée même avec un petit numéro');
  } finally { await s.stop(); }
});

test('Sauvegardes : toujours 90 sauvegardes quotidiennes au plus', async () => {
  const dir = tmp('mb-sauv90-');
  const sv = path.join(dir, 'sauvegardes'); fs.mkdirSync(sv, { recursive: true });
  const d = new Date(2026, 0, 1);
  for (let i = 0; i < 100; i++) { const x = new Date(d.getTime() + i * 864e5); fs.writeFileSync(path.join(sv, 'caisse-' + x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0') + '.json'), '{}'); }
  const s = await demarrer(dir);
  try {
    const quot = fs.readdirSync(sv).filter(x => /^caisse-/.test(x)).sort();
    assert.equal(quot.length, 90);
    assert.ok(!quot.includes('caisse-2026-01-01.json'), 'les plus anciennes partent');
  } finally { await s.stop(); }
});

test('Réglages : la réponse ne contient ni le mot de passe du mail ni la clé du relais ; « mixte » refusé à l\'encaissement', async () => {
  const s = await demarrer(tmp('mb-cfg-'));
  try {
    const c = await comptes(s);
    await s.api('/api/qr/reglages', { actif: false, relais: 'http://127.0.0.1:1', relaisSecours: '', secret: 'CLE-RELAIS-SECRETE' }, c.adm);
    const r = await s.api('/api/admin/config', { mail: { actif: false, user: 'x@gmail.com', dest: 'x@gmail.com', pass: 'motdepasse-app' } }, c.adm);
    assert.equal(r.status, 200);
    assert.ok(!JSON.stringify(r.data).includes('motdepasse-app') && !JSON.stringify(r.data).includes('CLE-RELAIS-SECRETE'));
    // le mot de passe est bien enregistré (masqué à l'écran) et gardé si l'écran renvoie les points
    const e = (await s.api('/api/etat', undefined, c.adm)).data;
    assert.match(e.config.mail.pass, /^•+$/);
    await s.api('/api/admin/config', { mail: { ...e.config.mail } }, c.adm);
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.dir, 'caisse.json'), 'utf8')).config.mail.pass, 'motdepasse-app');
    // encaissement
    const salle = c.etat.config.salles[0], coca = c.etat.produits.find(p => p.nom === 'Coca');
    const cmd = (await s.api('/api/commande/ouvrir', { salle: salle.id, table: String(salle.tables[0].n), couverts: 1 }, c.srv)).data;
    await s.api('/api/commande/envoyer', { id: cmd.id, lignes: [{ pid: coca.id, qte: 2 }] }, c.srv);
    const m = await s.api('/api/commande/encaisser', { id: cmd.id, paiements: [{ mode: 'mixte', montant: 500 }] }, c.cai);
    assert.equal(m.status, 400);
    // deux vrais modes : toujours accepté, ticket « mixte », total juste dans la rase
    const ok = await s.api('/api/commande/encaisser', { id: cmd.id, paiements: [{ mode: 'especes', montant: 300 }, { mode: 'tpe', montant: 200 }] }, c.cai);
    assert.equal(ok.status, 200); assert.equal(ok.data.ticket.mode, 'mixte'); assert.equal(ok.data.ticket.net, 500);
    const k = (await s.api('/api/caisse', undefined, c.cai)).data.resume;
    assert.equal(k.ca, 500); assert.equal(k.especes, 300); assert.equal(k.tpe, 200);
  } finally { await s.stop(); }
});

test('Commande QR : « Réimprimer » ressort le bon manquant et ne bloque plus les mises à jour', async () => {
  const relais = { cmds: [], acked: new Set(), tables: [] };
  const faux = http.createServer((req, res) => { let b = ''; req.on('data', x => b += x); req.on('end', () => { let j = {}; try { j = JSON.parse(b); } catch {} relais.tables = j.tables || relais.tables; for (const id of j.acks || []) relais.acked.add(id); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ commandes: relais.cmds.filter(c => !relais.acked.has(c.id)), acksOk: j.acks || [], statutsOk: (j.statuts || []).map(x => x.id) })); }); });
  await new Promise(r => faux.listen(0, '127.0.0.1', r));
  // port d'imprimante libre puis fermé (= imprimante éteinte)
  const libre = net.createServer(); await new Promise(r => libre.listen(0, '127.0.0.1', r)); const portImp = libre.address().port; await new Promise(r => libre.close(r));
  const s = await demarrer(tmp('mb-qrimp-'));
  let imp;
  try {
    const c = await comptes(s);
    const cfg = c.etat.config; cfg.imprimantes.cuisine.ip = '127.0.0.1'; cfg.imprimantes.cuisine.port = portImp;
    await s.api('/api/admin/config', { imprimantes: cfg.imprimantes }, c.adm);
    await s.api('/api/qr/reglages', { actif: true, relais: 'http://127.0.0.1:' + faux.address().port, relaisSecours: '', secret: 'cle-test', ouverture: '00:00', ouvertureVendredi: '00:00', derniereCommande: '23:59', horaires: {} }, c.adm);
    for (let i = 0; i < 40 && !relais.tables.length; i++) await sleep(250);
    const jeton = relais.tables.find(t => t.salle === 'terrasse').jeton;
    const plat = c.etat.produits.find(p => /^Soupe du jour/.test(p.nom));
    relais.cmds.push({ id: 'QX1', sid: 's', type: 'commande', jeton, lignes: [{ pid: plat.id, qte: 1, opts: [] }], ts: Date.now() });
    let vu = false;
    for (let i = 0; i < 40 && !vu; i++) { await sleep(250); vu = ((await s.api('/api/etat', undefined, c.srv)).data.qr.attente || []).some(x => x.id === 'QX1'); }
    assert.ok(vu, 'la commande QR est arrivée');
    const acc = await s.api('/api/qr/accepter', { id: 'QX1' }, c.srv);
    assert.equal(acc.status, 200); assert.ok(acc.data.erreurs.length, 'bon cuisine en échec (imprimante éteinte)');
    const r1 = await s.api('/api/qr/reimprimer', { id: 'QX1' }, c.srv);
    assert.equal(r1.status, 200, 'plus d\'erreur interne'); assert.ok(r1.data.erreurs.length);
    let recus = 0; imp = net.createServer(k => { k.on('data', d => recus += d.length); k.on('error', () => {}); }); await new Promise(r => imp.listen(portImp, '127.0.0.1', r));
    const r2 = await s.api('/api/qr/reimprimer', { id: 'QX1' }, c.srv);
    assert.equal(r2.status, 200); assert.deepEqual(r2.data.erreurs, []); assert.ok(recus > 100, 'le bon est parti à l\'imprimante');
  } finally { await s.stop(); faux.close(); if (imp) imp.close(); }
});
