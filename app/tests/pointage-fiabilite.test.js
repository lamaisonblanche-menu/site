'use strict';
// 3.20.0 : fiabilité du pointage (départs qui « ne se mettaient pas à jour »)
// - départ oublié la veille : l'arrivée du lendemain reste une ARRIVÉE (avant : prise pour le départ de la veille)
// - caissier qui a oublié son départ la veille : le pointage libre du matin reste possible
// - double pointage (badge lu deux fois) : refusé pendant 3 min, le départ ne redevient pas une arrivée
// - mail « [Caisse MB] Pointages du … » avec les départs (DONNEES-POINTAGE)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const tls = require('node:tls');
const { spawn, execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

test('Pointage fiable', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'caisse-ptfi-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const libre = net.createServer(); await new Promise(ok => libre.listen(0, '127.0.0.1', ok));
  const smtpPort = libre.address().port; await new Promise(ok => libre.close(ok));
  const recus = [];
  const smtp = tls.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, sock => {
    let buf = '', data = false, msg = '';
    sock.on('error', () => {});
    sock.write('220 pret\r\n');
    sock.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (l === '.') { data = false; recus.push(msg); msg = ''; sock.write('250 ok\r\n'); } else msg += l + '\n'; continue; }
        if (/^EHLO/.test(l)) sock.write('250 ok\r\n');
        else if (/^AUTH LOGIN/.test(l)) sock.write('334 VXNlcm5hbWU6\r\n');
        else if (/^(MAIL|RCPT)/.test(l)) sock.write('250 ok\r\n');
        else if (/^DATA/.test(l)) { data = true; sock.write('354 go\r\n'); }
        else if (/^QUIT/.test(l)) { sock.write('221 bye\r\n'); sock.end(); }
        else sock.write(/^[A-Za-z0-9+/=]+$/.test(l) && !sock.user ? ((sock.user = true), '334 UGFzc3dvcmQ6\r\n') : '235 ok\r\n');
      }
    });
  });
  await new Promise(ok => smtp.listen(smtpPort, '127.0.0.1', ok));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: path.join(dir, 'data'), CAISSE_SMTP_HOST: 'localhost', CAISSE_SMTP_PORT: String(smtpPort), CAISSE_IMAP_HOST: 'localhost', CAISSE_IMAP_PORT: '1', NODE_EXTRA_CA_CERTS: path.join(dir, 'c.pem') }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  const api = async (e, d, tok) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': tok || '', 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json().catch(() => null) }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    const adm = (await api('/api/login', { pin: '1234' })).data.token;
    const avant = (await api('/api/admin/users', undefined, adm)).data;
    const users = (await api('/api/admin/users', { users: [...avant, { nom: 'Serveur A', role: 'serveur', pin: '4821', actif: true }, { nom: 'Serveur B', role: 'serveur', pin: '4823', actif: true }, { nom: 'Caissier C', role: 'caissier', pin: '4822', actif: true }] }, adm)).data;
    const A = users.find(u => u.nom === 'Serveur A'), B = users.find(u => u.nom === 'Serveur B'), C = users.find(u => u.nom === 'Caissier C');
    const hier = Date.now() - 30 * 3600e3;
    // la veille : A et le caissier ont oublié leur départ
    assert.equal((await api('/api/admin/pointage', { nouveau: true, userId: A.id, in: hier }, adm)).status, 200);
    assert.equal((await api('/api/admin/pointage', { nouveau: true, userId: C.id, in: hier }, adm)).status, 200);
    // le caissier oublié d'hier ne bloque pas le pointage libre de ce matin
    assert.equal((await api('/api/pointage/etat')).data.caissierPointe, false);
    // l'arrivée de A reste une arrivée, avec l'oubli signalé
    let r = await api('/api/pointage', { pin: '4821' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.type, 'arrivee'); assert.ok(r.data.oubli, 'oubli signalé');
    // badge lu deux fois : refusé, pas de départ fantôme
    r = await api('/api/pointage', { pin: '4821' });
    assert.equal(r.status, 400); assert.match(r.data.erreur || JSON.stringify(r.data), /déjà pointée/);
    // B est là depuis le début du service : son départ se met bien à jour, et un 2e passage ne crée pas d'arrivée
    const d = new Date(); if (d.getHours() < 5) d.setDate(d.getDate() - 1); d.setHours(5, 1, 0, 0);
    const debut = d.getTime();
    if (Date.now() - debut > 10 * 60000) {
      const tin = Math.max(debut, Date.now() - 2 * 3600e3);
      assert.equal((await api('/api/admin/pointage', { nouveau: true, userId: B.id, in: tin }, adm)).status, 200);
      r = await api('/api/pointage', { pin: '4823' });
      assert.equal(r.status, 200); assert.equal(r.data.type, 'depart');
      r = await api('/api/pointage', { pin: '4823' });
      assert.equal(r.status, 400); assert.match(r.data.erreur || JSON.stringify(r.data), /départ déjà pointé/);
      const pts = (await api('/api/admin/pointages?du=0000&au=9999', undefined, adm)).data.filter(p => p.userId === B.id);
      assert.equal(pts.length, 1); assert.ok(pts[0].out, 'départ enregistré');
    }
    // mail des pointages (envoyé à la main ici ; tout seul chaque nuit à 4 h 30)
    assert.equal((await api('/api/admin/config', { mail: { actif: true, user: 'caisse@example.com', pass: 'abcd efgh ijkl mnop', dest: 'patron@example.com' } }, adm)).status, 200);
    assert.equal((await api('/api/admin/mail-pointages', {}, adm)).status, 200);
    for (let i = 0; i < 80 && !recus.length; i++) await sleep(100);
    assert.equal(recus.length, 1);
    const sujet = Buffer.from(recus[0].match(/^Subject: =\?UTF-8\?B\?(.+)\?=$/m)[1], 'base64').toString('utf8');
    assert.match(sujet, /^\[Caisse MB\] Pointages du \d{2}\/\d{2}\/\d{4}$/);
    const corps = Buffer.from(recus[0].split('\n\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString('utf8');
    const pt = JSON.parse(corps.match(/DONNEES-POINTAGE (\{.*\})/)[1]);
    assert.equal(Object.keys(pt.jours).length, 8);
    assert.ok(Object.values(pt.jours).flat().some(x => x.userId === A.id && !x.out), 'arrivée de A présente');
  } finally { server.kill(); smtp.close(); }
});
