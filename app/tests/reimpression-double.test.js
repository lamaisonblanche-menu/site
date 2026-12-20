'use strict';
// 3.22.6 : un bon en échec ne sort qu'UNE fois quand l'imprimante revient, même si on a appuyé plusieurs fois sur
// « Réimprimer » (alertes de la caisse) ou « Réimprimer les bons » (table) pendant qu'elle était encore éteinte.
// Avant : chaque appui ajoutait une copie en échec, et le réessai automatique sortait le bon 2, 3, 4 fois en cuisine.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('imprimante éteinte, plusieurs « Réimprimer », puis rallumée : un seul bon', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-reimp-'));
  const port = 20000 + Math.floor(Math.random() * 20000), portImp = port + 1;
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '9', CAISSE_IMAP_HOST: '127.0.0.1', CAISSE_IMAP_PORT: '9' }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (chemin, corps, tok) => {
    const r = await fetch(url + chemin, { method: corps ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    return { s: r.status, j: await r.json() };
  };
  let imprimante = null;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const tok = (await api('/api/login', { pin: '1234' })).j.token;
    const etat = (await api('/api/etat', null, tok)).j;
    // imprimante de cuisine réglée sur une adresse où rien ne répond (éteinte)
    const imps = JSON.parse(JSON.stringify(etat.config.imprimantes)); imps.cuisine.ip = '127.0.0.1'; imps.cuisine.port = portImp;
    assert.equal((await api('/api/admin/config', { imprimantes: imps }, tok)).s, 200);
    const burger = etat.produits.find(p => p.nom === 'Burger bœuf'), cuisson = etat.options.find(o => burger.options.includes(o.id) && o.obligatoire);
    const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '5', couverts: 2 }, tok)).j;
    const env = await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: burger.id, qte: 1, opts: [{ g: cuisson.id, i: 0 }] }] }, tok);
    assert.equal(env.s, 200); assert.equal(env.j.erreurs.length, 1, 'le bon de cuisine est en échec');
    const echecs = async () => (await api('/api/impressions', null, tok)).j.echecs;
    // (pendant un réessai automatique en cours, le bon n'est plus dans la liste quelques secondes : on attend qu'il y revienne)
    const stable = async n => { let l = []; for (let i = 0; i < 40; i++) { l = await echecs(); if (l.length === n) break; await sleep(500); } return l; };
    const origine = (await stable(1))[0];
    assert.ok(origine, 'le bon d\'origine est dans les alertes');
    // le caissier appuie deux fois sur « Réimprimer » dans les alertes, le serveur une fois sur « Réimprimer les bons » : imprimante toujours éteinte
    for (let k = 0; k < 2; k++) {
      const r = await api('/api/impression/reimprimer', { id: origine.id }, tok);
      assert.ok((r.s === 200 && r.j.ok === false) || r.s === 409, 'réimpression ratée (ou réessai automatique déjà en cours)');
    }
    const rb = await api('/api/commande/reimprimer-bons', { id: c.id }, tok);
    assert.equal(rb.s, 200); assert.equal(rb.j.erreurs.length, 1);
    await sleep(7000); // fin d'un éventuel réessai automatique en cours
    const reste = await stable(1);
    assert.equal(reste.length, 1, 'un seul bon en attente (avant : un de plus à chaque appui)');
    assert.equal(reste[0].id, origine.id);
    assert.ok(!/réimpression/i.test(reste[0].titre), 'c\'est le bon d\'origine qui attend');
    // l'imprimante est rallumée : le réessai automatique (toutes les 20 s) ne sort le bon qu'une fois
    let recus = 0;
    imprimante = net.createServer(s => { let n = 0; s.on('data', d => { n += d.length; }); s.on('end', () => { if (n > 20) recus++; s.end(); }); s.on('error', () => {}); });
    await new Promise(ok => imprimante.listen(portImp, '127.0.0.1', ok));
    for (let i = 0; i < 60 && (await echecs()).length; i++) await sleep(1000);
    await sleep(22000); // un passage de plus du réessai automatique : rien d'autre ne doit sortir
    assert.equal(recus, 1, 'un seul bon sorti en cuisine');
    assert.equal((await echecs()).length, 0);
    // table sans bon en attente + imprimante de nouveau éteinte : « Réimprimer les bons » raté reste signalé (une fois, même après deux appuis)
    await new Promise(ok => imprimante.close(ok)); imprimante = null;
    for (let k = 0; k < 2; k++) assert.equal((await api('/api/commande/reimprimer-bons', { id: c.id }, tok)).j.erreurs.length, 1);
    await sleep(7000);
    assert.equal((await stable(1)).length, 1, 'la réimpression ratée reste dans les alertes, une seule fois');
  } finally {
    server.kill();
    if (imprimante) imprimante.close();
    await sleep(200);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
