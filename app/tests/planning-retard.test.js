'use strict';
// 3.12.1 : le retard au pointage ne compte que sur la première arrivée de la journée.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Planning : retard seulement sur la première arrivée du jour', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-planning-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: dir }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const users = (await api('/api/admin/users', undefined, adm)).data;
    const z = users.find(u => u.nom === 'Zoheir');
    assert.ok(z, 'Zoheir existe');
    // même horaire tous les jours pour ne pas dépendre du jour de la semaine
    const jours = Array(7).fill('11:00-23:00');
    assert.equal((await api('/api/admin/planning', { planning: { [z.id]: jours } }, adm)).status, 200);
    // heures impossibles refusées
    assert.equal((await api('/api/admin/planning', { planning: { [z.id]: ['25:00-30:00', null, null, null, null, null, null] } }, adm)).status, 400);
    assert.equal((await api('/api/admin/planning', { planning: { [z.id]: ['11:00-23:75', null, null, null, null, null, null] } }, adm)).status, 400);
    assert.deepEqual((await api('/api/admin/planning', undefined, adm)).data.planning[z.id], jours, 'un planning refusé ne change rien');
    const hier = new Date(); hier.setDate(hier.getDate() - 1);
    const a = (h, m) => { const x = new Date(hier); x.setHours(h, m, 0, 0); return x.getTime(); };
    // arrivée 11:05 (5 min de retard), pause 15:00-15:30, départ 23:00
    await api('/api/admin/pointage', { nouveau: true, userId: z.id, in: a(15, 30), out: a(23, 0) }, adm);
    await api('/api/admin/pointage', { nouveau: true, userId: z.id, in: a(11, 5), out: a(15, 0) }, adm);
    const ps = (await api('/api/admin/pointages?du=0000&au=9999', undefined, adm)).data;
    assert.equal(ps.length, 2);
    assert.equal(ps[0].retard, 5, 'première arrivée : 5 min de retard');
    assert.equal(ps[0].prevu, '11:00-23:00');
    assert.equal(ps[1].retard, undefined, 'retour de pause : pas de retard');
    assert.equal(ps[1].prevu, '11:00-23:00');
    assert.equal(ps.reduce((s, p) => s + (p.retard || 0), 0), 5, 'total des retards');
    // un caissier ne voit ni ne modifie le planning
    users.push({ id: 't-cais', nom: 'Caissier T', pin: '0813', role: 'caissier', actif: true });
    await api('/api/admin/users', { users }, adm);
    const cais = (await api('/api/login', { pin: '0813' })).data.token;
    assert.equal((await api('/api/admin/planning', undefined, cais)).status, 403);
    assert.equal((await api('/api/admin/planning', { planning: {} }, cais)).status, 403);
  } finally { server.kill(); }
});
