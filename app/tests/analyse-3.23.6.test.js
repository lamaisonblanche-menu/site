'use strict';
// 3.23.6 (23/12/2026, demande de Manil : « corrige-les ») : base temporaire, aucune vraie donnée.
//  - un serveur chargé des codes ne peut plus prendre les droits d'un caissier par l'écran « Codes » ;
//  - rase quand les sorties dépassent les espèces du jour : plus d'excédent inventé.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const env = { ...process.env, PORT: String(port), CAISSE_DATA: dir }; delete env.CAISSE_APP;
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { server, api, dir, stop: async () => { server.kill(); await sleep(300); } };
}
async function comptes(s) {
  const adm = (await s.api('/api/login', { pin: '1234' })).data.token;
  const l = (await s.api('/api/equipe/codes', undefined, adm)).data;
  const id = nom => l.find(x => x.nom === nom).id;
  await s.api('/api/equipe/code', { id: id('Mustapha'), pin: '0827' }, adm);
  await s.api('/api/equipe/code', { id: id('Wafi'), pin: '0813' }, adm);
  await s.api('/api/equipe/code', { id: id('Wael'), pin: '0844' }, adm);
  const login = async pin => (await s.api('/api/login', { pin })).data.token;
  const srv = await login('0827'), cai = await login('0813'), wael = await login('0844');
  await s.api('/api/ruptures/valider', { epuises: [], limites: {} }, cai);
  const etat = (await s.api('/api/etat', undefined, adm)).data;
  return { adm, srv, cai, wael, etat, id, login };
}
const tmp = p => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('Codes : un serveur chargé des codes ne touche pas aux comptes de la caisse', async () => {
  const s = await demarrer(tmp('mb-codes-'));
  try {
    const c = await comptes(s);
    // Wael (serveur, chargé des codes) : la liste ne montre pas les caissiers
    const liste = (await s.api('/api/equipe/codes', undefined, c.wael)).data;
    assert.ok(liste.length > 3 && liste.every(x => x.role !== 'caissier' && x.role !== 'admin'));
    // il ne change pas le code d'un caissier : l'ancien code de Wafi marche toujours, le nouveau non
    const r1 = await s.api('/api/equipe/code', { id: c.id('Wafi'), pin: '7781' }, c.wael);
    assert.equal(r1.status, 403);
    assert.equal((await s.api('/api/login', { pin: '7781' })).status, 401);
    assert.equal((await s.api('/api/login', { pin: '0813' })).status, 200);
    // il ne crée pas de compte « Caisse »
    const r2 = await s.api('/api/equipe/code', { nom: 'Compte B', role: 'caissier', pin: '7782' }, c.wael);
    assert.equal(r2.status, 403);
    assert.equal((await s.api('/api/login', { pin: '7782' })).status, 401);
    // inchangé : il change le code d'un serveur et crée un serveur ou un compte cuisine
    assert.equal((await s.api('/api/equipe/code', { id: c.id('Mustapha'), pin: '0828' }, c.wael)).status, 200);
    assert.equal((await s.api('/api/equipe/code', { nom: 'Nouveau S', role: 'serveur', pin: '7783' }, c.wael)).status, 200);
    assert.equal((await s.api('/api/equipe/code', { nom: 'Nouveau C', role: 'cuisine', pin: '7784' }, c.wael)).status, 200);
    // inchangé : Wafi (caissier chargé des codes) et le responsable gèrent aussi les caissiers
    assert.ok((await s.api('/api/equipe/codes', undefined, c.cai)).data.some(x => x.role === 'caissier'));
    assert.equal((await s.api('/api/equipe/code', { nom: 'Caisse B', role: 'caissier', pin: '7785' }, c.cai)).status, 200);
    assert.equal((await s.api('/api/equipe/code', { id: c.id('Rayan'), pin: '7786' }, c.adm)).status, 200);
    // un serveur sans le droit : toujours refusé
    assert.equal((await s.api('/api/equipe/codes', undefined, await c.login('0828'))).status, 403);
  } finally { await s.stop(); }
});

async function vente(s, c, table, mode) {
  const salle = c.etat.config.salles[0], coca = c.etat.produits.find(p => p.nom === 'Coca');
  const cmd = (await s.api('/api/commande/ouvrir', { salle: salle.id, table: String(salle.tables[table].n), couverts: 1 }, c.srv)).data;
  await s.api('/api/commande/envoyer', { id: cmd.id, lignes: [{ pid: coca.id, qte: 4 }] }, c.srv);
  const r = await s.api('/api/commande/encaisser', { id: cmd.id, mode, recu: 1000 }, c.cai);
  assert.equal(r.status, 200);
}

test('Rase : sorties supérieures aux espèces → rien à retirer, fond entamé noté, pas d\'excédent inventé', async () => {
  const s = await demarrer(tmp('mb-rase-neg-'));
  try {
    const c = await comptes(s);
    await vente(s, c, 0, 'tpe'); // 1 000 DA par carte, 0 en espèces
    assert.equal((await s.api('/api/sortie', { montant: 8000, motif: 'achat' }, c.cai)).status, 200);
    const k = (await s.api('/api/caisse', undefined, c.cai)).data.resume;
    assert.equal(k.aRemettre, -8000);
    const r = await s.api('/api/rase', { compte: 0, commentaire: 'test' }, c.cai);
    assert.equal(r.status, 200);
    assert.equal(r.data.rase.attendu, 0); assert.equal(r.data.rase.ecart, 0); assert.equal(r.data.rase.fondEntame, 8000);
    assert.match(r.data.rase.commentaire, /^test — Fond de caisse entamé de 8.000 DA/);
    const z = fs.readdirSync(path.join(s.dir, 'impressions-simulees')).sort().map(f => fs.readFileSync(path.join(s.dir, 'impressions-simulees', f), 'utf8')).filter(t => /RASE|RAPPORT Z/i.test(t)).pop();
    assert.match(z, /Fond de caisse entamé de/);
  } finally { await s.stop(); }
});

test('Rase ordinaire : calcul inchangé (espèces − sorties, écart = compté − attendu)', async () => {
  const s = await demarrer(tmp('mb-rase-ok-'));
  try {
    const c = await comptes(s);
    await vente(s, c, 0, 'especes'); // 1 000 DA en espèces
    await s.api('/api/sortie', { montant: 300, motif: 'pain' }, c.cai);
    const r = await s.api('/api/rase', { compte: 650, commentaire: '' }, c.cai);
    assert.equal(r.status, 200);
    assert.equal(r.data.rase.attendu, 700); assert.equal(r.data.rase.ecart, -50);
    assert.equal(r.data.rase.fondEntame, undefined); assert.equal(r.data.rase.commentaire, '');
  } finally { await s.stop(); }
});
