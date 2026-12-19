'use strict';
// 3.22.5 : un plat mis en rupture par la cuisine ne revient plus en vente quand on annule une commande passée avant.
// Avant : plat commandé, la cuisine le met « épuisé », le caissier annule le plat (motif « Rupture ») → la caisse
// remettait 1 en stock : le plat réapparaissait « reste 1 » sur tous les écrans (et sur la carte QR des clients).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('rupture puis annulation : le plat reste épuisé', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-rupture-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '9', CAISSE_IMAP_HOST: '127.0.0.1', CAISSE_IMAP_PORT: '9' }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (chemin, corps, tok) => {
    const r = await fetch(url + chemin, { method: corps ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    return { s: r.status, j: await r.json() };
  };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const tok = (await api('/api/login', { pin: '1234' })).j.token;
    const etat = (await api('/api/etat', null, tok)).j;
    const pav = etat.produits.find(p => p.nom === 'Pavlova'), mousse = etat.produits.find(p => p.nom === 'Mousse au chocolat'), fraisier = etat.produits.find(p => p.nom === 'Fraisier');
    const stock = async pid => (await api('/api/etat', null, tok)).j.produits.find(p => p.id === pid).stock;
    const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '7', couverts: 2 }, tok)).j;
    const envoyer = async (pid, qte) => (await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid, qte }] }, tok)).j.commande.lignes.filter(l => l.pid === pid && !l.annule).pop();
    const annuler = (ligne, qte, motif) => api('/api/commande/annuler-ligne', { id: c.id, ligne: ligne.id, qte, motif }, tok);

    // 1. plat sans limite, commandé, puis mis en rupture par la cuisine, puis annulé : il doit rester épuisé
    let l = await envoyer(pav.id, 1);
    assert.equal(await stock(pav.id), null);
    assert.equal((await api('/api/produit/stock', { pid: pav.id, stock: 0 }, tok)).s, 200);
    assert.equal((await annuler(l, 1, 'Rupture')).s, 200);
    assert.equal(await stock(pav.id), 0, 'le plat épuisé ne doit pas revenir en vente');
    assert.equal((await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: pav.id, qte: 1 }] }, tok)).s, 400);

    // 2. quantité limitée, commande, la cuisine dit « plus rien », annulation : reste épuisé
    await api('/api/produit/stock', { pid: mousse.id, stock: 3 }, tok);
    l = await envoyer(mousse.id, 2);
    assert.equal(await stock(mousse.id), 1);
    await sleep(5);
    await api('/api/produit/stock', { pid: mousse.id, stock: 0 }, tok);
    assert.equal((await annuler(l, 2, 'Rupture')).s, 200);
    assert.equal(await stock(mousse.id), 0);

    // 3. comportement gardé : quantité limitée, commande puis annulation (le client change d'avis) → les portions reviennent
    await api('/api/produit/stock', { pid: fraisier.id, stock: 2 }, tok);
    await sleep(5);
    l = await envoyer(fraisier.id, 2);
    assert.equal(await stock(fraisier.id), 0);
    assert.equal((await annuler(l, 1, 'Client a changé d\'avis')).s, 200);
    assert.equal(await stock(fraisier.id), 1);
    l = (await api('/api/etat', null, tok)).j.commandes.find(x => x.id === c.id).lignes.find(x => x.pid === fraisier.id && !x.annule);
    assert.equal((await annuler(l, 1, 'Erreur de saisie')).s, 200);
    assert.equal(await stock(fraisier.id), 2);

    // 4. la date du réglage survit à un redémarrage (elle est dans la base)
    const db = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
    assert.ok(db.stockTs && db.stockTs[pav.id] > 0);
  } finally { server.kill(); await sleep(200); fs.rmSync(dir, { recursive: true, force: true }); }
});
