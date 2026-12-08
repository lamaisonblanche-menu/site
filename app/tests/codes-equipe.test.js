'use strict';
// 3.13.4 : écran « Codes de l'équipe » (essais de codes déjà pris limités) et bon envoyé une seule fois
// même si l'imprimante renvoie son état en plusieurs morceaux.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Codes de l’équipe : droits, essais limités, imprimante bavarde', { timeout: 45000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-codes-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], {
    env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  server.stderr.on('data', b => { errors += b.toString(); });
  // fausse imprimante : répond à la question d'état en 4 morceaux (2 octets attendus + 2 de trop)
  const recus = [];
  const imprimante = net.createServer(s => {
    let got = Buffer.alloc(0), rep = false;
    s.on('data', d => {
      got = Buffer.concat([got, d]);
      if (!rep && got.length >= 6) { rep = true; [0, 5, 15, 30].forEach(ms => setTimeout(() => { try { s.write(Buffer.from([0x12])); } catch (e) {} }, ms)); }
    });
    s.on('error', () => {});
    s.on('end', () => { recus.push(got.length); s.end(); });
  });
  await new Promise(ok => imprimante.listen(0, '127.0.0.1', ok));
  const url = 'http://127.0.0.1:' + port;
  let token = '';
  const api = async (endpoint, data, auth = true) => {
    const res = await fetch(url + endpoint, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { ...(auth ? { 'x-token': token } : {}), 'content-type': 'application/json' },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    return { status: res.status, data: await res.json() };
  };
  const entrer = async pin => { const r = await api('/api/login', { pin }, false); assert.equal(r.status, 200, 'connexion ' + pin); token = r.data.token; return r.data; };
  try {
    let ready = false;
    for (let i = 0; i < 100; i++) {
      if (server.exitCode !== null) break;
      try { const r = await api('/api/version', undefined, false); if (r.status === 200) { ready = true; break; } } catch {}
      await sleep(100);
    }
    assert.ok(ready, 'Serveur indisponible: ' + errors);
    await entrer('1234');
    const equipe = (await api('/api/admin/users')).data;
    const wael = equipe.find(x => x.nom === 'Wael'), wafi = equipe.find(x => x.nom === 'Wafi'), ihab = equipe.find(x => x.nom === 'Ihab');
    assert.ok(wael && wafi && ihab);

    // un serveur sans le droit « codes » ne voit rien et ne change rien
    await entrer(ihab.pin);
    assert.equal((await api('/api/equipe/codes')).status, 403);
    assert.equal((await api('/api/equipe/code', { id: ihab.id, pin: '5551' })).status, 403);

    // Wafi (caissier chargé des codes) : pas de responsable dans la liste, pas de création de responsable
    await entrer(wafi.pin);
    const liste = (await api('/api/equipe/codes')).data;
    assert.ok(liste.length > 5 && !liste.some(x => x.role === 'admin'));
    assert.equal((await api('/api/equipe/code', { nom: 'Chef', role: 'admin', pin: '5552' })).status, 400);
    const patron = equipe.find(x => x.role === 'admin');
    assert.equal((await api('/api/equipe/code', { id: patron.id, pin: '5553' })).status, 403);
    assert.equal((await api('/api/equipe/code', { nom: 'Samir', role: 'serveur', pin: '0420' })).data.pin, '0420', 'un code qui commence par 0 est gardé tel quel');

    // 5 codes déjà pris refusés (409), puis tout est bloqué (429), même un code libre : on ne peut plus deviner le code du responsable
    for (let i = 0; i < 5; i++) assert.equal((await api('/api/equipe/code', { id: wafi.id, pin: patron.pin })).status, 409);
    const bloque = await api('/api/equipe/code', { id: wafi.id, pin: patron.pin });
    assert.equal(bloque.status, 429);
    assert.match(bloque.data.erreur, /Réessayez dans \d+ min/);
    assert.equal((await api('/api/equipe/code', { id: wafi.id, pin: '5554' })).status, 429);
    // les autres personnes chargées des codes ne sont pas bloquées
    await entrer(wael.pin);
    assert.equal((await api('/api/equipe/code', { id: wael.id, pin: '5555' })).status, 200);
    // le responsable n'est jamais limité, et le journal garde les refus (sans le code essayé)
    await entrer('1234');
    for (let i = 0; i < 7; i++) assert.equal((await api('/api/equipe/code', { id: wafi.id, pin: patron.pin })).status, 409);
    const base = JSON.parse(fs.readFileSync(path.join(dir, 'caisse.json'), 'utf8'));
    const refus = base.journal.filter(x => x.action === 'code refusé');
    assert.equal(refus.length, 5);
    assert.ok(refus.every(x => x.user === 'Wafi' && !x.detail.includes(patron.pin)));

    // imprimante qui répond à l'état en plusieurs morceaux : chaque bon part une seule fois, en entier, sans échec
    const etat = (await api('/api/etat')).data;
    const imp = etat.config.imprimantes;
    imp.cuisine = { ...imp.cuisine, ip: '127.0.0.1', port: imprimante.address().port };
    assert.equal((await api('/api/admin/config', { imprimantes: imp })).status, 200);
    const plat = etat.produits.find(p => p.nom === 'Œuf à la turque');
    for (let i = 0; i < 3; i++) {
      const o = (await api('/api/commande/ouvrir', { salle: 'gastro', table: String(i + 1), couverts: 2 })).data;
      const r = await api('/api/commande/envoyer', { id: o.id, lignes: [{ pid: plat.id, qte: 1 }] });
      assert.equal(r.status, 200);
      assert.deepEqual(r.data.erreurs, []);
    }
    await sleep(300);
    assert.equal(recus.length, 3, 'une connexion par bon');
    assert.ok(recus.every(n => n > 100), 'bon reçu en entier : ' + recus.join(','));
  } finally {
    server.kill('SIGTERM');
    imprimante.close();
    await sleep(150);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
