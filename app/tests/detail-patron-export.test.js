'use strict';
// 3.12.5 : le mail de rase détaille les tickets de la table 18 (offerte) ; l'export des pointages contient « Prévu » et « Retard ».
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Détail de la table 18 dans le mail de rase, colonnes Prévu/Retard dans l\'export', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-detail-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  // serveur mail injoignable : le mail de rase reste dans la file, on le lit dans la base
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '1', CAISSE_IMAP_HOST: '127.0.0.1', CAISSE_IMAP_PORT: '1' }, stdio: process.env.DEBUG_T ? 'inherit' : 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const etat = (await api('/api/etat', undefined, adm)).data;
    await api('/api/admin/config', { mail: { actif: true, user: 'caisse@example.com', dest: 'patron@example.com', pass: 'motdepasse' } }, adm);
    const plat = etat.produits.find(p => p.actif && p.id !== 'supplement-fixe' && !p.prixLibre && p.prix >= 1000 && !(p.options || []).some(g => (etat.options.find(x => x.id === g) || {}).obligatoire));
    const salle = etat.config.salles.find(s => (s.tables || []).some(t => String(t.n) === '18'));
    const vendre = async table => {
      const c = (await api('/api/commande/ouvrir', { salle: salle.id, table, couverts: 1 }, adm)).data;
      assert.equal((await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: plat.id, qte: 2, opts: [] }] }, adm)).status, 200);
      return api('/api/commande/encaisser', { id: c.id, paiements: [{ mode: 'especes', montant: plat.prix * 2 }], imprimer: false }, adm);
    };
    assert.equal((await vendre('18')).data.ticket.patron, true);
    assert.equal((await vendre(String(salle.tables.find(t => String(t.n) !== '18').n))).status, 200);
    const r = await api('/api/rase', { compte: plat.prix * 2, commentaire: '' }, adm);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    let mail = null;
    for (let i = 0; i < 100 && !mail; i++) { await sleep(200); try { mail = (JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8')).mailsAttente || []).find(m => m.rase); } catch {} }
    assert.ok(mail, 'le mail de rase est gardé en attente');
    assert.match(mail.texte, /Table 18 offerte — détail \(1 ticket, /);
    assert.match(mail.texte, new RegExp('ticket \\d+  ' + String(plat.prix * 2).replace(/\B(?=(\d{3})+(?!\d))/g, ' ') + ' DA  serveur .+  encaissé par '));
    assert.ok(mail.texte.indexOf('Table 18 offerte — détail') < mail.texte.indexOf('DONNEES-CAISSE '), 'le détail est avant la ligne lue par l\'appli de gestion');
    // 3.15.0 : la ligne DONNEES-POINTAGE suit DONNEES-CAISSE (qui reste entière, sur une seule ligne)
    assert.match(mail.texte, /\nDONNEES-CAISSE \{.*\}\nDONNEES-POINTAGE \{.*\}\n$/);

    const auj = new Date(), d = auj.getFullYear() + '-' + String(auj.getMonth() + 1).padStart(2, '0') + '-' + String(auj.getDate()).padStart(2, '0');
    const csv = await (await fetch(url + '/export/pointages.csv?t=' + adm + '&du=' + d + '&au=' + d)).text();
    assert.match(csv.split(/\r?\n/)[0], /Corrigé par.*Prévu.*Retard \(min\)/);
  } finally { server.kill(); }
});
