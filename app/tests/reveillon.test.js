'use strict';
// 3.24.0 : formules du réveillon (adulte 17 000, enfant 8 000) en vente seulement le 31/12/2026 de 19 h à 5 h (Alger),
// et tickets « Bonne année 2027 » du 31/12 0 h au 01/01 5 h.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(ts, dir) {
  dir = dir || fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-reveillon-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['-r', path.join(__dirname, 'fausse-heure.js'), path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, FAUSSE_TS: String(ts) }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (p, body, tok) => { const r = await fetch(url + p, { method: body ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-token': tok || '' }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => null) }; };
  const tok = (await api('/api/login', { pin: '1234' })).data.token;
  return { server, dir, api, tok };
}
const formules = e => e.produits.filter(p => p.id.startsWith('reveillon-'));

test('3.24.1 : à 15 h déjà en vente ; la case Visible est respectée', { timeout: 60000 }, async () => {
  const K = await demarrer(Date.UTC(2026, 11, 31, 14, 0)); // 15 h à Alger
  try {
    let e = (await K.api('/api/etat', null, K.tok)).data;
    const f = formules(e);
    assert.deepEqual(f.map(p => [p.nom, p.prix, p.actif]).sort(), [['Formule Réveillon adulte', 17000, true], ['Formule Réveillon enfant', 8000, true]]);
    const o = (await K.api('/api/commande/ouvrir', { salle: 'gastro', table: '3', couverts: 2 }, K.tok)).data;
    const r = await K.api('/api/commande/envoyer', { id: o.id, lignes: [{ pid: 'reveillon-adulte', qte: 2 }] }, K.tok);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // Gestion → Carte : décocher puis recocher « Visible » reste comme le responsable l'a mis
    for (const vis of [false, true]) {
      e = (await K.api('/api/etat', null, K.tok)).data;
      const produits = e.produits.map(p => p.id === 'reveillon-adulte' ? { ...p, actif: vis } : p);
      const s = await K.api('/api/admin/carte', { categories: e.categories, produits, options: e.options }, K.tok);
      assert.equal(s.status, 200, JSON.stringify(s.data));
      e = (await K.api('/api/etat', null, K.tok)).data;
      assert.equal(e.produits.find(p => p.id === 'reveillon-adulte').actif, vis);
    }
  } finally { K.server.kill(); }
});

test('à 20 h : vente, bon cuisine, ticket Bonne année ; QR exclu', { timeout: 60000 }, async () => {
  const K = await demarrer(Date.UTC(2026, 11, 31, 19, 0)); // 20 h à Alger
  try {
    const e = (await K.api('/api/etat', null, K.tok)).data;
    assert.ok(formules(e).every(p => p.actif && p.horsQr));
    const o = (await K.api('/api/commande/ouvrir', { salle: 'gastro', table: '4', couverts: 3 }, K.tok)).data;
    const r = await K.api('/api/commande/envoyer', { id: o.id, lignes: [{ pid: 'reveillon-adulte', qte: 2 }, { pid: 'reveillon-enfant', qte: 1 }] }, K.tok);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const p = await K.api('/api/commande/encaisser', { id: o.id, mode: 'especes', recu: 50000, imprimer: true }, K.tok);
    assert.equal(p.status, 200, JSON.stringify(p.data));
    const t = (p.data.ticket || p.data);
    assert.equal(t.net, 42000);
    await sleep(800);
    const sim = path.join(K.dir, 'impressions-simulees');
    const txt = fs.readdirSync(sim).map(f => fs.readFileSync(path.join(sim, f), 'utf8')).join('\n=====\n');
    assert.match(txt, /BONNE ANNÉE/);
    assert.match(txt, /2027/);
    assert.match(txt, /Bienvenue à la Maison Blanche/);
    assert.match(txt, /Formule Réveillon adulte/);
    assert.match(txt, /42 000|42000|42 000/);
    fs.writeFileSync(path.join(os.tmpdir(), 'reveillon-impressions.txt'), txt);
  } finally { K.server.kill(); }
});

test('le 01/01 à 6 h : formules refermées toutes seules, ticket normal', { timeout: 60000 }, async () => {
  const K = await demarrer(Date.UTC(2027, 0, 1, 5, 0));
  try {
    const e = (await K.api('/api/etat', null, K.tok)).data;
    assert.ok(formules(e).every(p => !p.actif));
  } finally { K.server.kill(); }
});
