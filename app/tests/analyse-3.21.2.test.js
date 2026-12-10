'use strict';
// 3.21.2 (analyse du 09/12) : « départ seul » (arrivée non pointée, créé par la réparation 3.21.0) pointé après minuit
// - il appartient à la journée de la veille : horaire prévu de la veille
// - il ne fait plus disparaître le retard de l'arrivée de l'après-midi du même jour
// - on peut taper son heure d'arrivée (la veille) ; corriger seulement son départ garde « arrivée non pointée »
// - le mail des pointages écrit « arrivée NON POINTÉE »
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Départ seul après minuit', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-3212-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const url = 'http://127.0.0.1:' + port;
  const lancer = () => spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: path.join(dir, 'data') }, stdio: 'ignore' });
  const attendre = async () => { for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) return; } catch {} await sleep(100); } throw new Error('serveur pas prêt'); };
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json() }; };
  let server = lancer();
  try {
    await attendre();
    let adm = (await api('/api/login', { pin: '1234' })).data.token;
    const avant = (await api('/api/admin/users', undefined, adm)).data;
    const users = (await api('/api/admin/users', { users: [...avant, { nom: 'Serveur Nuit', role: 'serveur', pin: '4831', actif: true }] }, adm)).data;
    const A = users.find(u => u.nom === 'Serveur Nuit');
    // planning : tous les jours 16:00-00:00
    assert.equal((await api('/api/admin/planning', { planning: { [A.id]: Array(7).fill('16:00-00:00') } }, adm)).status, 200);
    server.kill(); await sleep(600);
    // jour J = il y a 3 jours. Départ seul à 00:40 le lendemain (J+1), puis arrivée à 16:30 le J+1 (30 min de retard)
    const j1 = new Date(); j1.setDate(j1.getDate() - 2); j1.setHours(0, 40, 0, 0);
    const depart = j1.getTime(), arrivee = new Date(j1).setHours(16, 30, 0, 0);
    const f = path.join(dir, 'data', 'caisse.json');
    const db = JSON.parse(fs.readFileSync(f, 'utf8'));
    db.pointages.push({ id: 'PX1', userId: A.id, nom: A.nom, in: depart, out: depart, arriveeManquante: true, repare: '3.21.0' });
    db.pointages.push({ id: 'PX2', userId: A.id, nom: A.nom, in: arrivee, out: null });
    fs.writeFileSync(f, JSON.stringify(db));
    server = lancer(); await attendre();
    adm = (await api('/api/login', { pin: '1234' })).data.token;
    let ps = (await api('/api/admin/pointages', undefined, adm)).data;
    const x1 = ps.find(p => p.id === 'PX1'), x2 = ps.find(p => p.id === 'PX2');
    assert.equal(x1.arriveeManquante, true);
    assert.equal(x1.prevu, '16:00-00:00');
    assert.equal(x1.retard, undefined);
    assert.equal(x2.retard, 30, 'le retard de l\'arrivée de l\'après-midi doit être compté');
    // corriger seulement le départ (arrivée = départ) : la marque reste
    let r = await api('/api/admin/pointage', { id: 'PX1', in: depart + 600000, out: depart + 600000 }, adm);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    ps = (await api('/api/admin/pointages', undefined, adm)).data;
    assert.equal(ps.find(p => p.id === 'PX1').arriveeManquante, true);
    // taper l'arrivée (la veille à 16:05) : accepté, la marque part
    const veille = new Date(depart - 864e5).setHours(16, 5, 0, 0);
    r = await api('/api/admin/pointage', { id: 'PX1', in: veille, out: depart + 600000 }, adm);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    ps = (await api('/api/admin/pointages', undefined, adm)).data;
    const y1 = ps.find(p => p.id === 'PX1');
    assert.equal(y1.arriveeManquante, undefined);
    assert.equal(y1.retard, 5);
    assert.equal(ps.find(p => p.id === 'PX2').retard, 30);
  } finally { server.kill(); }
});
