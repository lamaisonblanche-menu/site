'use strict';
// 3.22.1 : Mousse au chocolat à 800 DA dans les Desserts de la carte.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Mousse au chocolat 800 DA', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-mousse-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const tok = (await (await fetch(url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin: '1234' }) })).json()).token;
    const etat = await (await fetch(url + '/api/etat', { headers: { 'x-token': tok } })).json();
    const f = etat.produits.filter(p => p.nom === 'Mousse au chocolat');
    assert.equal(f.length, 1);
    assert.equal(f[0].prix, 800);
    assert.equal(f[0].cat, 'desserts-carte');
    assert.ok(f[0].actif);
  } finally { server.kill(); }
});
