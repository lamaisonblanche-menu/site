'use strict';
// 3.18.0 : réservations obligatoires pour le caissier (appel des réservations du jour, réservations du site à confirmer).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  // 3.19.1 : heure fixée à midi (la journée des réservations est la journée de service : avant 5 h du matin, c'est encore la veille)
  const server = spawn(process.execPath, ['-r', path.join(__dirname, 'fausse-heure.js'), path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, FAUSSE_HEURE: '12:00' }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { server, api };
}

test('Réservations obligatoires', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-resa-'));
  let { server } = await demarrer(dir); server.kill(); await sleep(300);
  const db = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
  const d = new Date(), j = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  const auj = j(d), dm = new Date(d.getTime() + 864e5), demain = j(dm);
  db.users.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true });
  db.reservations = db.reservations || [];
  db.reservations.push({ id: 'RA', date: auj, heure: '23:30', nom: 'Client Jour', tel: '0550', couverts: 2, salle: 'brunch', table: '5', statut: 'prevue', source: 'telephone', par: 'x', ts: Date.now(), appel: { date: '2000-01-01', resultat: 'confirme' } });
  db.reservations.push({ id: 'RB', date: demain, heure: '20:00', nom: 'Client Site', tel: '0551', couverts: 4, salle: 'brunch', table: '6', statut: 'a_confirmer', source: 'site', par: 'Site', ts: Date.now() });
  fs.writeFileSync(path.join(dir, 'caisse.json'), JSON.stringify(db));
  let api; ({ server, api } = await demarrer(dir));
  try {
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    assert.ok(cais, 'caissier connecté');
    assert.equal((await api('/api/ruptures/valider', {}, cais)).status, 200);
    let e = (await api('/api/etat', undefined, cais)).data;
    assert.equal(e.resasAFaire, true, 'écran réservations obligatoire');
    assert.equal(e.resasControle.aConfirmer.length, 1);
    assert.equal((await api('/api/sortie', { montant: 100, motif: 'test' }, cais)).status, 423, 'rien d’autre possible');
    // pas de réponse sur la résa du site : débloque 30 min seulement
    assert.equal((await api('/api/reservation/appel', { id: 'RB', resultat: 'pas_de_reponse' }, cais)).status, 200);
    e = (await api('/api/etat', undefined, cais)).data;
    assert.equal(e.resasAFaire, true, 'la résa du jour reste à appeler');
    assert.equal(e.resasControle.aConfirmer.length, 0, 'résa du site en attente de rappel');
    assert.equal((await api('/api/reservation/appel', { id: 'RA', resultat: 'confirme' }, cais)).status, 200);
    e = (await api('/api/etat', undefined, cais)).data;
    assert.equal(e.resasAFaire, false, 'débloqué');
    assert.equal((await api('/api/reservations/valider', {}, cais)).status, 200);
    assert.equal(e.alertes.resas.length, 1, 'la résa du site reste visible en bandeau sur la caisse');
    // pendant le service : une nouvelle résa du site ne bloque plus la caisse
    assert.equal((await api('/api/sortie', { montant: 100, motif: 'test' }, cais)).status, 200, 'caisse utilisable');
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    assert.equal((await api('/api/etat', undefined, adm)).data.resasAFaire, false, 'le responsable n’est jamais bloqué');
  } finally { server.kill(); }
});
