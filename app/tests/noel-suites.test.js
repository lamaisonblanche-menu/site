'use strict';
// 3.23.1 : chaque article du Menu de Noël part dans sa suite (boissons = Direct, soupe = Entrées, glace = Desserts),
// au lieu de la suite « Plats » du groupe. Un chocolat chaud commandé avec une entrée ne doit plus attendre la réclame.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Menu de Noël : suites par article', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-noel-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (p, body, tok) => {
    const r = await fetch(url + p, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, data: await r.json() };
  };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const tok = (await api('/api/login', { pin: '1234' })).data.token;
    let etat = (await api('/api/etat', undefined, tok)).data;
    const P = id => etat.produits.find(p => p.id === id);
    assert.equal(P('noel-soupe-oignon').suite, 1);
    assert.equal(P('noel-home-alone').suite, 3);
    for (const id of ['noel-choco-noel', 'noel-choco-mousse', 'noel-matcha-fraise']) assert.equal(P(id).suite, 0, id);
    assert.equal(P('noel-entrecote-verte').suite, undefined);
    assert.equal(P('noel-entrecote-verte').nom, 'Entrecôte sauce verte & frites');
    assert.equal(P('noel-entrecote-verte').prix, 3500);
    assert.ok(etat.produits.filter(p => p.cat === 'menu-noel').every(p => p.nom.length <= 40), 'noms de 40 lettres au plus');

    const entree = etat.produits.find(p => p.actif && (etat.categories.find(c => c.id === p.cat) || {}).suite === 1 && !(p.options || []).length);
    const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '5', couverts: 2 }, tok)).data;
    const r = await api('/api/commande/envoyer', { id: c.id, lignes: [
      { pid: entree.id, qte: 1 }, { pid: 'noel-entrecote-verte', qte: 1, opts: [{ g: 'cuisson', i: 2 }] },
      { pid: 'noel-choco-noel', qte: 2 }, { pid: 'noel-home-alone', qte: 1 }, { pid: 'noel-soupe-oignon', qte: 1 },
      { pid: 'noel-frites-truffe', qte: 1, suite: 1 } ] }, tok);
    assert.equal(r.status, 200);
    const S = Object.fromEntries(r.data.commande.lignes.map(l => [l.pid, l.suite]));
    assert.equal(S['noel-choco-noel'], 0, 'boisson en Direct');
    assert.equal(S['noel-soupe-oignon'], 1, 'soupe en Entrées');
    assert.equal(S['noel-entrecote-verte'], 2, 'entrecôte en Plats (suite du groupe)');
    assert.equal(S['noel-home-alone'], 3, 'glace en Desserts');
    assert.equal(S['noel-frites-truffe'], 1, 'la suite choisie par le serveur passe avant');
    assert.equal(r.data.commande.lignes.reduce((s, l) => s + l.prix * l.qte, 0), entree.prix + 3500 + 1800 + 2200 + 1500 + 800);
    const bons = fs.readdirSync(path.join(dir, 'impressions-simulees')).filter(f => f.endsWith('comptoir.txt')).map(f => fs.readFileSync(path.join(dir, 'impressions-simulees', f), 'utf8')).join('\n');
    assert.match(bons, /2\s+Chocolat chaud de Noël/);
    assert.ok(!/DIRECT : ATTENDRE|PLATS : ATTENDRE/.test(bons), 'le chocolat chaud ne doit pas attendre la réclame');
    assert.match(bons, /DESSERTS : ATTENDRE LA RÉCLAME/);

    // « Enregistrer la carte » garde la suite de l'article
    const carte = { categories: etat.categories, produits: etat.produits.filter(p => !String(p.id).startsWith('essai-')).map(p => { const x = { ...p }; delete x.suite; return x; }), options: etat.options };
    assert.equal((await api('/api/admin/carte', carte, tok)).status, 200);
    etat = (await api('/api/etat', undefined, tok)).data;
    assert.equal(P('noel-choco-noel').suite, 0);
    assert.equal(P('noel-home-alone').suite, 3);
    assert.equal(P('noel-entrecote-verte').suite, undefined);
  } finally { server.kill(); }
});
