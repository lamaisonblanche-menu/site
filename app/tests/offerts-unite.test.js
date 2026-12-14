'use strict';
// 3.22.3 : les plats offerts un par un (« Offrir cet article ») apparaissent dans la rase (rapport Z, mail, Rapports).
// Avant : ni dans le CA ni dans « Offerts » — 3 desserts offerts ne laissaient aucune trace sur la rase.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('plats offerts à l’unité visibles dans la rase', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-offerts-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  // serveur mail injoignable (port fermé) : le mail de rase reste en file dans la base, on y lit son texte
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
    const mousse = etat.produits.find(p => p.nom === 'Mousse au chocolat'), eau = etat.produits.find(p => p.nom === 'Eau minérale PM');
    const c = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '7', couverts: 2 }, tok)).j;
    const env = (await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: mousse.id, qte: 2 }, { pid: eau.id, qte: 1 }] }, tok)).j;
    const lm = env.commande.lignes.find(l => l.pid === mousse.id);
    assert.equal((await api('/api/commande/offrir-ligne', { id: c.id, ligne: lm.id, pin: '0000' }, tok)).s, 403);
    assert.equal((await api('/api/commande/offrir-ligne', { id: c.id, ligne: lm.id, pin: '1234' }, tok)).s, 200);
    const tk = (await api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: 150, imprimer: false }, tok)).j.ticket;
    assert.equal(tk.net, 150);
    let r = (await api('/api/caisse', null, tok)).j.resume;
    assert.equal(r.ca, 150);
    assert.equal(r.offert, 0); // « Offerts » = tables offertes en entier : inchangé
    assert.equal(r.offertsArticles, 1600);
    assert.equal(r.offertsDetail.length, 1);
    assert.equal(r.offertsDetail[0].qte, 2);
    assert.equal(r.offertsDetail[0].par, 'Patron');
    assert.equal(r.aRemettre, 150); // les espèces attendues ne changent pas
    // un ticket annulé ne compte plus
    const c2 = (await api('/api/commande/ouvrir', { salle: 'gastro', table: '8', couverts: 1 }, tok)).j;
    const env2 = (await api('/api/commande/envoyer', { id: c2.id, lignes: [{ pid: mousse.id, qte: 1 }, { pid: eau.id, qte: 1 }] }, tok)).j;
    await api('/api/commande/offrir-ligne', { id: c2.id, ligne: env2.commande.lignes.find(l => l.pid === mousse.id).id, pin: '1234' }, tok);
    const tk2 = (await api('/api/commande/encaisser', { id: c2.id, mode: 'tpe', imprimer: false }, tok)).j.ticket;
    assert.equal((await api('/api/caisse', null, tok)).j.resume.offertsArticles, 2400);
    assert.equal((await api('/api/ticket/annuler', { num: tk2.num, pin: '1234', motif: 'test' }, tok)).s, 200);
    r = (await api('/api/caisse', null, tok)).j.resume;
    assert.equal(r.offertsArticles, 1600);
    // rapport Z imprimé (simulé) et Gestion → Rapports
    assert.equal((await api('/api/admin/config', { mail: { actif: true, user: 'caisse@example.com', pass: 'abcd efgh ijkl mnop', dest: 'patron@example.com' } }, tok)).s, 200);
    const rase = await api('/api/rase', { compte: 150 }, tok);
    assert.equal(rase.s, 200);
    assert.equal(rase.j.rase.ecart, 0);
    const simu = path.join(dir, 'impressions-simulees');
    const z = fs.readdirSync(simu).map(f => fs.readFileSync(path.join(simu, f), 'utf8')).find(t => t.includes('RAPPORT Z'));
    assert.match(z, /Plats offerts à l'unité\s+1 600/);
    const auj = rase.j.resume.jour.date;
    const rap = (await api('/api/rapport?du=' + auj + '&au=' + auj, null, tok)).j;
    assert.equal(rap.offertsArticles, 1600);
    assert.equal(rap.offert, 0);
    // mail de rase : détail des plats offerts, et la ligne DONNEES-CAISSE garde les mêmes champs qu'avant
    let mail = null;
    for (let i = 0; i < 100 && !mail; i++) { await sleep(100); try { mail = (JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8')).mailsAttente || []).find(m => /Rase du/.test(m.sujet)); } catch {} }
    assert.ok(mail, 'mail de rase en file');
    assert.match(mail.texte, /Plats offerts à l'unité — détail \(1 600 DA\)/);
    assert.match(mail.texte, /table 7 {2}ticket \d+ {2}2 x Mousse au chocolat {2}1 600 DA {2}offert par Patron/);
    const donnees = JSON.parse(mail.texte.match(/^DONNEES-CAISSE (.+)$/m)[1]);
    assert.equal(donnees.offert, 0);
    assert.equal(donnees.ca, 150);
    assert.ok(!('offertsArticles' in donnees));
  } finally { server.kill(); }
});

test('sans plat offert, le rapport Z ne change pas', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-offerts-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (chemin, corps, tok) => (await fetch(url + chemin, { method: corps ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(tok ? { 'x-token': tok } : {}) }, body: corps ? JSON.stringify(corps) : undefined })).json();
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const tok = (await api('/api/login', { pin: '1234' })).token;
    const etat = await api('/api/etat', null, tok);
    const eau = etat.produits.find(p => p.nom === 'Eau minérale PM');
    const c = await api('/api/commande/ouvrir', { salle: 'gastro', table: '7', couverts: 1 }, tok);
    await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: eau.id, qte: 1 }] }, tok);
    await api('/api/commande/encaisser', { id: c.id, mode: 'especes', recu: 150, imprimer: false }, tok);
    await api('/api/rase', { compte: 150 }, tok);
    const simu = path.join(dir, 'impressions-simulees');
    const z = fs.readdirSync(simu).map(f => fs.readFileSync(path.join(simu, f), 'utf8')).find(t => t.includes('RAPPORT Z'));
    assert.ok(!/offerts à l'unité/.test(z));
  } finally { server.kill(); }
});
