'use strict';
// 3.12.4 : après « Passer sur une table », une nouvelle commande à emporter reçoit un numéro neuf
// (avant : elle rouvrait la commande à emporter d'un autre client) ; un serveur ne passe pas sur une table réservée.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('À emporter passée sur une table : numéros et table réservée', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-emporter-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const etat = (await api('/api/etat', undefined, adm)).data;
    const equipe = (await api('/api/admin/users', undefined, adm)).data;
    equipe.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true }, { id: 't-serv', nom: 'Serveur T', pin: '0814', role: 'serveur', actif: true });
    await api('/api/admin/users', { users: equipe }, adm);
    const cais = (await api('/api/login', { pin: '0813' })).data.token, serv = (await api('/api/login', { pin: '0814' })).data.token;
    const plat = etat.produits.find(p => p.actif && p.id !== 'supplement-fixe' && !p.prixLibre && p.prix >= 1000 && !(p.options || []).some(g => (etat.options.find(x => x.id === g) || {}).obligatoire));
    const salle = etat.config.salles[0], T = i => String(salle.tables[i].n);
    const emporter = async nom => (await api('/api/commande/ouvrir', { salle: 'emporter', client: { nom, tel: '' } }, serv)).data;
    const envoyer = id => api('/api/commande/envoyer', { id, lignes: [{ pid: plat.id, qte: 1, opts: [] }] }, serv);

    const a = await emporter('A'), b = await emporter('B'), c = await emporter('C');
    for (const x of [a, b, c]) assert.equal((await envoyer(x.id)).status, 200);
    assert.deepEqual([a.table, b.table, c.table], ['E1', 'E2', 'E3']);

    // B mange finalement sur place
    const p = await api('/api/commande/modifier', { id: b.id, salle: salle.id, table: T(5) }, serv);
    assert.equal(p.status, 200, JSON.stringify(p.data));
    assert.equal(p.data.table, T(5));

    // la commande suivante est une NOUVELLE commande (pas celle du client C), avec un numéro jamais donné
    const d = await emporter('D');
    assert.notEqual(d.id, c.id, 'ne doit pas rouvrir la commande du client C');
    assert.equal(d.table, 'E4');
    assert.equal(d.client.nom, 'D');
    assert.equal(d.lignes.length, 0);
    const e = await emporter('E');
    assert.equal(e.table, 'E5');

    // table réservée maintenant : un serveur ne peut pas y passer une commande à emporter, la caisse oui
    const h = new Date(), auj = h.getFullYear() + '-' + String(h.getMonth() + 1).padStart(2, '0') + '-' + String(h.getDate()).padStart(2, '0');
    const heure = String(h.getHours()).padStart(2, '0') + ':' + String(h.getMinutes()).padStart(2, '0');
    const rs = await api('/api/reservation', { date: auj, heure, nom: 'Réservé', tel: '0550', couverts: 2, salle: salle.id, table: T(2), statut: 'prevue' }, cais);
    assert.equal(rs.status, 200, JSON.stringify(rs.data));
    const refus = await api('/api/commande/modifier', { id: a.id, salle: salle.id, table: T(2) }, serv);
    assert.equal(refus.status, 403, JSON.stringify(refus.data));
    const etat2 = (await api('/api/etat', undefined, cais)).data;
    assert.equal(etat2.commandes.find(x => x.id === a.id).salle, 'emporter', 'la commande reste à emporter après le refus');
    const okCaisse = await api('/api/commande/modifier', { id: a.id, salle: salle.id, table: T(2) }, cais);
    assert.equal(okCaisse.status, 200, JSON.stringify(okCaisse.data));
    // une autre table libre reste possible pour le serveur
    const libre = await api('/api/commande/modifier', { id: c.id, salle: salle.id, table: T(6) }, serv);
    assert.equal(libre.status, 200, JSON.stringify(libre.data));
    assert.equal((await emporter('F')).table, 'E6');
  } finally { server.kill(); }
});
