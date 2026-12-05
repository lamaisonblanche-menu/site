'use strict';
// 3.17.0 : l'historique part dans data/archives ; rien n'est perdu au redémarrage.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  return { server, url };
}

test('Archives mensuelles', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-arch-'));
  // 1er démarrage : base neuve
  let { server, url } = await demarrer(dir); server.kill(); await sleep(300);
  const db = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
  const vieux = new Date('2026-11-10T12:00:00').getTime();
  db.jours.push({ id: 'J1', date: '2026-11-10', ouvert: vieux, clos: true, rase: true });
  for (let i = 1; i <= 50; i++) {
    db.commandes['CX' + i] = { id: 'CX' + i, salle: 'brunch', table: '5', couverts: 2, lignes: [{ id: 'l' + i, pid: 'x', nom: 'Plat', prix: 1000, qte: 1, paye: i }], statut: 'payee', ticket: i, ferme: vieux, ouverte: vieux, jour: 'J1' };
    db.tickets.push({ num: i, cmdId: 'CX' + i, jour: 'J1', date: '2026-11-10', ts: vieux, lignes: [], total: 1000, net: 1000, paiements: [], mode: 'especes' });
    db.journal.push({ ts: vieux + i, user: 'Patron', action: 'encaissement', detail: 'Ticket ' + i });
  }
  db.seq.ticket = 50;
  fs.writeFileSync(path.join(dir, 'caisse.json'), JSON.stringify(db));
  ({ server, url } = await demarrer(dir));
  try {
    const arch = path.join(dir, 'archives', 'archive-2026-11.json');
    assert.ok(fs.existsSync(arch), 'archive de novembre créée');
    const a = JSON.parse(fs.readFileSync(arch, 'utf8'));
    assert.equal(a.tickets.length, 50); assert.equal(Object.keys(a.commandes).length, 50); assert.equal(a.journal.length, 50);
    const principal = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
    assert.equal(principal.tickets.length, 0, 'caisse.json ne garde plus les vieux tickets');
    assert.equal(Object.keys(principal.commandes).length, 0);
  } finally { server.kill(); await sleep(300); }
  // redémarrage : l'historique est rechargé
  ({ server, url } = await demarrer(dir));
  try {
    const tok = (await (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) })).json()).token;
    const complet = await (await fetch(url + '/export/sauvegarde.json?t=' + tok)).json();
    assert.equal(complet.tickets.length, 50, 'tickets rechargés depuis les archives');
    assert.equal(Object.keys(complet.commandes).length, 50);
    assert.ok(complet.journal.filter(e => e.action === 'encaissement').length === 50, 'journal rechargé sans doublon');
  } finally { server.kill(); }
});
