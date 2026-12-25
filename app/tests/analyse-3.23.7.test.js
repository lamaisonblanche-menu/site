'use strict';
// 3.23.7 (analyse du 25/12/2026) : base temporaire, aucune vraie donnée.
//  - table dont tous les articles ont été offerts un par un : elle se ferme depuis la fenêtre d'encaissement (ticket à 0 DA) ;
//  - partage ÷ N et prix vidé : corrections d'écran, présence vérifiée dans app.js.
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


test('Table entièrement offerte article par article : ticket à 0 DA, jamais « Plusieurs modes »', async () => {
  const s = await demarrer(tmp('mb-offert-'));
  try {
    const c = await comptes(s);
    const eau = c.etat.produits.find(p => /Eau minérale PM/.test(p.nom));
    const ouvrir = async table => {
      const o = await s.api('/api/commande/ouvrir', { salle: 'gastro', table, couverts: 1 }, c.srv);
      const e = await s.api('/api/commande/envoyer', { id: o.data.id, lignes: [{ pid: eau.id, qte: 2 }] }, c.srv);
      assert.equal(e.status, 200);
      const cmd = (await s.api('/api/etat', undefined, c.cai)).data.commandes.find(x => x.id === o.data.id);
      return cmd;
    };
    // fenêtre complète : l'écran n'envoie aucun paiement
    let cmd = await ouvrir('7');
    assert.equal((await s.api('/api/commande/offrir-ligne', { id: cmd.id, ligne: cmd.lignes[0].id, pin: '1234' }, c.cai)).status, 200);
    let r = await s.api('/api/commande/encaisser', { id: cmd.id, paiements: [], remise: null, pin: '', imprimer: false, motif: '', lignes: null }, c.cai);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.ticket.net, 0); assert.equal(r.data.ticket.mode, 'especes'); assert.deepEqual(r.data.ticket.paiements, []);
    // « compte juste » à 0 DA : même résultat (avant : mode « mixte »)
    cmd = await ouvrir('8');
    await s.api('/api/commande/offrir-ligne', { id: cmd.id, ligne: cmd.lignes[0].id, pin: '1234' }, c.cai);
    r = await s.api('/api/commande/encaisser', { id: cmd.id, mode: 'especes', recu: 0, imprimer: false }, c.cai);
    assert.equal(r.status, 200); assert.equal(r.data.ticket.mode, 'especes');
    // une table payante sans paiement reste refusée, et un serveur n'encaisse toujours pas
    cmd = await ouvrir('9');
    assert.equal((await s.api('/api/commande/encaisser', { id: cmd.id, paiements: [], imprimer: false }, c.cai)).status, 400);
    assert.equal((await s.api('/api/commande/encaisser', { id: cmd.id, paiements: [], imprimer: false }, c.srv)).status, 403);
    r = await s.api('/api/commande/encaisser', { id: cmd.id, mode: 'tpe', imprimer: false }, c.cai);
    assert.equal(r.data.ticket.net, 2 * eau.prix);
    const res = (await s.api('/api/caisse', undefined, c.cai)).data.resume;
    assert.equal(res.ca, 2 * eau.prix); assert.equal(res.tpe, 2 * eau.prix); assert.equal(res.especes, 0);
    assert.equal(res.offertsArticles, 4 * eau.prix); assert.equal(res.nbTickets, 3);
  } finally { await s.stop(); }
});

test('Écran : part en espèces payée avec un gros billet, et prix vidé dans la carte', () => {
  const app = fs.readFileSync(path.join(__dirname, '../core/public/app.js'), 'utf8');
  for (const x of ['st.part < reste() ? st.part : 0', 'A.pprix(${pi},this)', 'Prix non changé']) assert.ok(app.includes(x), x);
  assert.ok(!app.includes("A.pset(${pi},'prix',+this.value)"));
});
