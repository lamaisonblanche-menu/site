'use strict';
// 3.19.0 : manques sur les additions.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Manques sur additions', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-mq-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const etat = (await api('/api/etat', undefined, adm)).data;
    const plat = etat.produits.find(p => p.actif && p.id !== 'supplement-fixe' && !p.prixLibre && p.prix >= 1000 && !(p.options || []).some(g => (etat.options.find(x => x.id === g) || {}).obligatoire));
    const salle = etat.config.salles[0];
    const c = (await api('/api/commande/ouvrir', { salle: salle.id, table: String(salle.tables[0].n), couverts: 2 }, adm)).data;
    assert.equal((await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: plat.id, qte: 2, opts: [] }] }, adm)).status, 200);
    const enc = await api('/api/commande/encaisser', { id: c.id, mode: 'especes', imprimer: false }, adm);
    assert.equal(enc.status, 200, JSON.stringify(enc.data));
    const num = enc.data.ticket ? enc.data.ticket.num : enc.data.num;
    const avant = (await api('/api/caisse', undefined, adm)).data.resume.aRemettre;
    const m = await api('/api/manque', { num, montant: 500, qui: 'serveur' }, adm);
    assert.equal(m.status, 200, JSON.stringify(m.data));
    let r = (await api('/api/caisse', undefined, adm)).data.resume;
    assert.equal(r.aRemettre, avant - 500, 'espèces attendues diminuées du manque');
    assert.equal(r.manques.length, 1);
    assert.equal((await api('/api/manque', { num, montant: 999999, qui: 'caissier' }, adm)).status, 400, 'pas plus que l’addition');
    assert.equal((await api('/api/manque/completer', { id: m.data.id }, adm)).status, 200);
    r = (await api('/api/caisse', undefined, adm)).data.resume;
    assert.equal(r.aRemettre, avant, 'complété : retour au montant normal');
    const m2 = (await api('/api/manque', { num, montant: 300, qui: 'caissier' }, adm)).data;
    const z = await api('/api/rase', { compte: avant - 300 }, adm);
    assert.equal(z.status, 200, JSON.stringify(z.data));
    const sauv = await (await fetch(url + '/export/sauvegarde.json?t=' + adm)).json();
    assert.equal(sauv.manques.find(x => x.id === m2.id).statut, 'paie', 'non complété à la rase = retenue paie');
    assert.equal(sauv.jours.find(j => j.rase).rase.ecart, 0, 'pas d’écart : le manque est déjà compté');
  } finally { server.kill(); }
});
