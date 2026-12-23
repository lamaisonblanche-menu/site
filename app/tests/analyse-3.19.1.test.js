'use strict';
// 3.19.1 : réservations obligatoires après minuit (journée de service), manques sur un ticket annulé, manques cumulés.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

async function demarrer(dir, heure) {
  const port = 20000 + Math.floor(Math.random() * 20000);
  const args = heure ? ['-r', path.join(__dirname, 'fausse-heure.js')] : [];
  const server = spawn(process.execPath, [...args, path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir, ...(heure ? { FAUSSE_HEURE: heure } : {}) }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  return { server, api };
}
const jour = x => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');

test('Après minuit, le caissier n’est pas rebloqué par les réservations du lendemain', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-minuit-'));
  let { server } = await demarrer(dir); server.kill(); await sleep(300);
  const db = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
  // il est 00:30 : la journée de service est celle d'hier, ouverte et vérifiée hier
  const auj = new Date(), hier = new Date(auj.getTime()); hier.setDate(hier.getDate() - 1);
  db.users.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true });
  db.rupturesJour = { date: jour(hier), par: 'Caissier T', ts: 1 };
  db.resasJour = { date: jour(hier), par: 'Caissier T', ts: 1, nombre: 0 };
  db.reservations = [
    { id: 'RD', date: jour(auj), heure: '20:00', nom: 'Client Demain', tel: '0550', couverts: 2, salle: 'brunch', table: '5', statut: 'prevue', source: 'telephone', par: 'x', ts: 1, appel: { date: jour(hier), resultat: 'confirme' } },
    { id: 'RS', date: jour(auj), heure: '21:00', nom: 'Client Site', tel: '0551', couverts: 4, salle: 'brunch', table: '6', statut: 'a_confirmer', source: 'site', par: 'Site', ts: 1 },
  ];
  fs.writeFileSync(path.join(dir, 'caisse.json'), JSON.stringify(db));
  let api; ({ server, api } = await demarrer(dir, '00:30'));
  try {
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    const e = (await api('/api/etat', undefined, cais)).data;
    assert.equal(e.rupturesAFaire, false);
    assert.equal(e.resasAFaire, false, 'pas d’écran Réservations obligatoires à 00:30');
    assert.equal((await api('/api/sortie', { montant: 100, motif: 'test' }, cais)).status, 200, 'la caisse reste utilisable après minuit');
    assert.equal(e.alertes.resas.length, 1, 'la réservation du site reste en bandeau');
  } finally { server.kill(); }
  // le lendemain à l'ouverture (11:00) : les réservations du jour sont bien à appeler
  await sleep(300);
  const db2 = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
  db2.rupturesJour = { date: jour(auj), par: 'Caissier T', ts: 1 };
  fs.writeFileSync(path.join(dir, 'caisse.json'), JSON.stringify(db2));
  ({ server, api } = await demarrer(dir, '11:00'));
  try {
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    let e = (await api('/api/etat', undefined, cais)).data;
    assert.equal(e.resasAFaire, true, 'à l’ouverture, les réservations sont à traiter');
    assert.equal(e.resasControle.aujourdhui, jour(auj));
    assert.equal(e.resasControle.jour.length, 2);
    assert.equal((await api('/api/sortie', { montant: 100, motif: 'test' }, cais)).status, 423);
    assert.equal((await api('/api/reservation/appel', { id: 'RD', resultat: 'confirme' }, cais)).status, 200);
    assert.equal((await api('/api/reservation/appel', { id: 'RS', resultat: 'confirme' }, cais)).status, 200);
    assert.equal((await api('/api/reservations/valider', {}, cais)).status, 200);
    e = (await api('/api/etat', undefined, cais)).data;
    assert.equal(e.resasAFaire, false);
  } finally { server.kill(); }
});

test('Manques : cumul limité à l’addition, retirés quand le ticket est annulé', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-mq2-'));
  const { server, api } = await demarrer(dir);
  try {
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const etat = (await api('/api/etat', undefined, adm)).data;
    const plat = etat.produits.find(p => p.actif && p.id !== 'supplement-fixe' && !p.prixLibre && p.prix >= 1000 && !(p.options || []).some(g => (etat.options.find(x => x.id === g) || {}).obligatoire));
    const salle = etat.config.salles[0];
    const c = (await api('/api/commande/ouvrir', { salle: salle.id, table: String(salle.tables[0].n), couverts: 2 }, adm)).data;
    assert.equal((await api('/api/commande/envoyer', { id: c.id, lignes: [{ pid: plat.id, qte: 1, opts: [] }] }, adm)).status, 200);
    const enc = await api('/api/commande/encaisser', { id: c.id, mode: 'especes', imprimer: false }, adm);
    assert.equal(enc.status, 200, JSON.stringify(enc.data));
    const tk = enc.data.ticket;
    const avant = (await api('/api/caisse', undefined, adm)).data.resume.aRemettre;
    assert.equal(avant, tk.net);
    assert.equal((await api('/api/manque', { num: tk.num, montant: 300, qui: 'serveur' }, adm)).status, 200);
    const trop = await api('/api/manque', { num: tk.num, montant: tk.net, qui: 'caissier' }, adm);
    assert.equal(trop.status, 400, 'deux manques ne peuvent pas dépasser l’addition');
    assert.equal((await api('/api/manque', { num: tk.num, montant: tk.net - 300, qui: 'caissier' }, adm)).status, 200, 'jusqu’au montant de l’addition : accepté');
    let r = (await api('/api/caisse', undefined, adm)).data.resume;
    assert.equal(r.aRemettre, 0);
    assert.equal((await api('/api/ticket/annuler', { num: tk.num, pin: '1234', motif: 'test', rouvrir: false }, adm)).status, 200);
    r = (await api('/api/caisse', undefined, adm)).data.resume;
    assert.equal(r.manques.length, 0, 'manques retirés avec le ticket annulé');
    assert.equal(r.manquesOuverts, 0);
    assert.equal(r.aRemettre, 0, 'espèces attendues : 0, pas négatif');
    assert.equal(r.attenduTiroir, r.fondCaisse);
  } finally { server.kill(); }
});
