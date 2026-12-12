'use strict';
// 3.22.1 : les codes et badges ne sortent plus de la caisse ; on change un code sans lire l'ancien.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Codes : jamais renvoyés, changement sans lecture, liste enregistrée sans perdre les codes, essais limités', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-codes-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null), texte: '' }; };
  try {
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    // 1. API du responsable : aucun code ni badge
    const users = (await api('/api/admin/users', undefined, adm)).data;
    assert.ok(users.length > 3);
    assert.ok(users.every(u => u.pin === '' && u.badge === ''), 'aucun code ni badge renvoyé');
    assert.ok(users.every(u => u.aCode === true), 'chacun a un code');
    // 2. écran « Codes » : pas de champ pin
    const codes = (await api('/api/equipe/codes', undefined, adm)).data;
    assert.ok(codes.every(x => !('pin' in x) && x.aCode === true));
    // 3. le responsable donne un code et un badge fictifs à Wafi (chargé des codes) et à Mustapha
    const wafi = codes.find(x => x.nom === 'Wafi'), must = codes.find(x => x.nom === 'Mustapha');
    let r = await api('/api/equipe/code', { id: wafi.id, pin: '0813' }, adm);
    assert.equal(r.status, 200); assert.ok(!('pin' in r.data), 'réponse sans le code');
    // le droit « gère les codes » de Wafi vient de la migration 3.13.0
    const tWafi = (await api('/api/login', { pin: '0813' })).data.token;
    r = await api('/api/equipe/code', { id: must.id, pin: '0827' }, tWafi);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await api('/api/login', { pin: '0827' })).status, 200, 'le nouveau code marche');
    // 4. le responsable enregistre l'équipe telle que reçue (codes masqués) : rien n'est perdu
    const liste = (await api('/api/admin/users', undefined, adm)).data;
    const m = liste.find(x => x.id === must.id); m.badge = 'BADGE-FICTIF-01';
    assert.equal((await api('/api/admin/users', { users: liste }, adm)).status, 200);
    const liste2 = (await api('/api/admin/users', undefined, adm)).data;
    assert.ok(liste2.find(x => x.id === must.id).aBadge, 'badge enregistré');
    assert.equal((await api('/api/admin/users', { users: liste2 }, adm)).status, 200, 'réenregistrer sans les codes');
    assert.equal((await api('/api/login', { pin: '0827' })).status, 200, 'code gardé après Enregistrer');
    assert.equal((await api('/api/login', { pin: '1234' })).status, 200, 'code du responsable gardé');
    assert.equal((await api('/api/login', { badge: 'BADGE-FICTIF-01' })).status, 200, 'badge gardé après Enregistrer');
    // 5. Wafi ne peut pas sonder les codes sans limite (5 refus par heure)
    let dernier;
    for (let i = 0; i < 6; i++) dernier = await api('/api/equipe/code', { id: must.id, pin: '1234' }, tWafi);
    assert.equal(dernier.status, 429, 'bloqué au 6e code déjà pris');
    // 6. un responsable ne se change pas depuis l'écran Codes
    const admin = liste2.find(x => x.role === 'admin');
    assert.equal((await api('/api/equipe/code', { id: admin.id, pin: '0855' }, adm)).status, 403);
  } finally { server.kill(); await sleep(300); }
});

test('Aucun code réel exposé n’est écrit dans le code de la caisse', () => {
  const src = fs.readFileSync(path.join(__dirname, '../core/server.js'), 'utf8') + fs.readFileSync(path.join(__dirname, '../core/public/app.js'), 'utf8');
  // codes cités dans l'historique public du dépôt (à changer au restaurant)
  for (const c of ['1504', '1305', '1515', '1009', '0110', '1993', '1996', '9117', '7430', '4864', '6058', '7080', '4077', '6194'])
    assert.ok(!new RegExp("pin: *'" + c + "'|'" + c + "'\\]|\"" + c + "\"\\]|=== *'" + c + "'").test(src), 'code ' + c + ' encore présent');
});
