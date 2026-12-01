'use strict';
// 3.12.6 : ticket partiel annulé après un regroupement de tables + clé du relais QR jamais envoyée aux écrans.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Ticket partiel annulé après regroupement, clé QR masquée', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-regroupee-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const etat = (await api('/api/etat', undefined, adm)).data;
    const libres = etat.produits.filter(p => p.actif && p.id !== 'supplement-fixe' && !p.prixLibre && p.prix >= 1000 && !(p.options || []).some(g => (etat.options.find(x => x.id === g) || {}).obligatoire));
    const [p1, p2, p3] = libres;
    const equipe = (await api('/api/admin/users', undefined, adm)).data;
    equipe.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true }, { id: 't-serv', nom: 'Serveur T', pin: '0814', role: 'serveur', actif: true }, { id: 't-cuis', nom: 'Cuisine T', pin: '0815', role: 'cuisine', actif: true });
    await api('/api/admin/users', { users: equipe }, adm);
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    const salle = etat.config.salles[0];
    const [ta, tb] = salle.tables.filter(t => String(t.n) !== String(etat.config.tablePatron)).map(t => String(t.n));

    // --- table A : 2 articles, un payé à part (ticket partiel) ; puis A est regroupée sur B
    const a = (await api('/api/commande/ouvrir', { salle: salle.id, table: ta }, cais)).data;
    const b = (await api('/api/commande/ouvrir', { salle: salle.id, table: tb }, cais)).data;
    const ea = (await api('/api/commande/envoyer', { id: a.id, lignes: [{ pid: p1.id, qte: 1 }, { pid: p2.id, qte: 1 }] }, cais)).data;
    await api('/api/commande/envoyer', { id: b.id, lignes: [{ pid: p3.id, qte: 1 }] }, cais);
    const l1 = ea.commande.lignes[0].id;
    const partiel = (await api('/api/commande/encaisser', { id: a.id, lignes: [{ id: l1 }], mode: 'especes', imprimer: false }, cais)).data;
    assert.equal(partiel.partiel, true);
    assert.equal(partiel.ticket.net, p1.prix);
    const f = await api('/api/commande/modifier', { id: a.id, salle: salle.id, table: tb, confirmerFusion: true }, cais);
    assert.equal(f.status, 200, JSON.stringify(f.data));
    const du = async () => (await api('/api/caisse', undefined, cais)).data.resume;
    assert.equal((await du()).ca, p1.prix);
    assert.equal((await du()).montantOuvert, p2.prix + p3.prix);

    // --- annulation du ticket partiel « en remettant les articles sur la table »
    const an = await api('/api/ticket/annuler', { num: partiel.ticket.num, motif: 'erreur', rouvrir: true, pin: '1234' }, cais);
    assert.equal(an.status, 200, JSON.stringify(an.data));
    const r = await du();
    assert.equal(r.ca, 0, 'le ticket annulé sort du chiffre');
    assert.equal(r.montantOuvert, p1.prix + p2.prix + p3.prix, 'l’article du ticket annulé est de nouveau à payer sur la table regroupée');
    assert.equal(r.tablesOuvertes, 1, 'l’ancienne table (vide) ne se rouvre pas');
    const ouvertes = (await api('/api/etat', undefined, cais)).data.commandes;
    assert.deepEqual(ouvertes.map(c => c.table), [tb]);
    // tout se réencaisse normalement
    const fin = await api('/api/commande/encaisser', { id: b.id, mode: 'especes', imprimer: false }, cais);
    assert.equal(fin.status, 200, JSON.stringify(fin.data));
    assert.equal(fin.data.ticket.net, p1.prix + p2.prix + p3.prix);
    // un ticket normal (sans regroupement) se rouvre toujours comme avant
    const an2 = await api('/api/ticket/annuler', { num: fin.data.ticket.num, motif: 'erreur de mode', rouvrir: true, pin: '1234' }, cais);
    assert.equal(an2.status, 200, JSON.stringify(an2.data));
    assert.equal((await du()).montantOuvert, p1.prix + p2.prix + p3.prix);
    // un ticket déjà annulé ne peut pas l'être deux fois
    assert.equal((await api('/api/ticket/annuler', { num: fin.data.ticket.num, motif: 'x', rouvrir: true, pin: '1234' }, cais)).status, 400);

    // --- clé secrète du relais QR : jamais envoyée aux écrans
    const cle = 'CLE-DE-TEST-A-NE-PAS-VOIR';
    assert.equal((await api('/api/qr/reglages', { secret: cle }, adm)).status, 200);
    for (const pin of ['0814', '0815', '0813', '1234']) {
      const tok = (await api('/api/login', { pin })).data.token;
      const e = await api('/api/etat', undefined, tok);
      assert.equal(e.status, 200);
      assert.ok(!JSON.stringify(e.data).includes(cle), 'la clé du relais ne doit pas partir vers les écrans (code ' + pin + ')');
    }
    // elle est toujours enregistrée sur la caisse et reste masquée dans Gestion → Commandes QR
    const reg = (await api('/api/qr/admin', undefined, adm)).data;
    assert.ok(!JSON.stringify(reg).includes(cle));
    assert.equal(reg.config.secret, '••••••••');
    assert.ok(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8').includes(cle), 'la clé reste enregistrée sur la caisse');
  } finally { server.kill(); await sleep(200); fs.rmSync(dir, { recursive: true, force: true }); }
});
