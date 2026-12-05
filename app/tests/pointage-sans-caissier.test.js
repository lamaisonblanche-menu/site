'use strict';
// 3.16.0 : tant qu'aucun caissier n'a pointé, chacun pointe seul avec son code ; ensuite le code du caissier redevient nécessaire.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Pointage sans caissier', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-ptsc-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    // un serveur et un caissier avec des codes connus
    const avant = (await api('/api/admin/users', undefined, adm)).data;
    const users = (await api('/api/admin/users', { users: [...avant, { nom: 'TestServeur', role: 'serveur', pin: '4821', actif: true }, { nom: 'TestCaissier', role: 'caissier', pin: '4822', actif: true }] }, adm)).data;
    assert.ok(users.find(u => u.nom === 'TestServeur') && users.find(u => u.nom === 'TestCaissier'), 'utilisateurs créés');
    assert.equal((await api('/api/pointage/etat')).data.caissierPointe, false);
    // pas de caissier : le serveur pointe seul, marqué « avant le caissier »
    let r = await api('/api/pointage', { pin: '4821' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.type, 'arrivee'); assert.equal(r.data.avantCaissier, true); assert.equal(r.data.sansCaissier, true);
    // mauvais code refusé
    assert.equal((await api('/api/pointage', { pin: '0000' })).status, 401);
    // le caissier pointe seul (pas marqué avant lui-même)
    r = await api('/api/pointage', { pin: '4822' });
    assert.equal(r.status, 200); assert.equal(r.data.avantCaissier, false);
    assert.equal((await api('/api/pointage/etat')).data.caissierPointe, true);
    // désormais l'autorisation du caissier est obligatoire
    assert.equal((await api('/api/pointage', { pin: '4821' })).status, 403);
    const a = (await api('/api/pointage/autoriser', { pin: '4822' })).data.autorisation;
    r = await api('/api/pointage', { pin: '4821', autorisation: a });
    assert.ok([200, 400].includes(r.status), JSON.stringify(r.data)); // 400 = « arrivée déjà pointée » (moins d'1 min)
  } finally { server.kill(); }
});
