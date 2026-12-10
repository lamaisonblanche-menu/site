'use strict';
// 3.21.3 (analyse du 10/12)
// - une adresse illisible (« // ») ne fait plus planter le serveur
// - pendant un blocage (10 codes faux), un code envoyé dans le champ « badge » ne passe plus ; un vrai badge passe toujours
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Adresse illisible et blocage des codes', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-3213-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const url = 'http://127.0.0.1:' + port;
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: path.join(dir, 'data') }, stdio: 'ignore' });
  let sortie = null; server.on('exit', c => { sortie = c; });
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json() }; };
  const brut = ligne => new Promise((resolve, reject) => { const s = net.connect(port, '127.0.0.1', () => s.write(ligne + ' HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')); let t = ''; s.on('data', d => (t += d)); s.on('end', () => resolve(t)); s.on('error', reject); s.setTimeout(3000, () => { s.destroy(); resolve(t); }); });
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    // 1. adresse illisible : réponse 400, le serveur reste en marche
    const rep = await brut('GET //');
    assert.match(rep, /^HTTP\/1\.1 400/, 'réponse 400 attendue, reçu : ' + rep.slice(0, 60));
    await sleep(300);
    assert.equal(sortie, null, 'le serveur ne doit pas s\'arrêter');
    assert.equal((await api('/api/version')).status, 200);
    // 2. un badge pour le responsable
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const users = (await api('/api/admin/users', undefined, adm)).data;
    users.find(u => u.role === 'admin').badge = 'BADGE77';
    assert.equal((await api('/api/admin/users', { users }, adm)).status, 200);
    // 10 codes faux : l'écran est bloqué
    for (let i = 0; i < 10; i++) assert.equal((await api('/api/login', { pin: '9990' })).status, 401);
    assert.equal((await api('/api/login', { pin: '1234' })).status, 429, 'bon code refusé pendant le blocage');
    // le même code glissé dans le champ « badge » ne passe plus (texte, liste ou nombre)
    assert.equal((await api('/api/login', { badge: '1234' })).status, 429);
    assert.equal((await api('/api/login', { badge: ['1234'] })).status, 429);
    assert.equal((await api('/api/login', { badge: 1234 })).status, 429);
    // un vrai badge passe toujours
    const r = await api('/api/login', { badge: 'BADGE77' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.role, 'admin');
  } finally { server.kill(); await sleep(200); fs.rmSync(dir, { recursive: true, force: true }); }
});
