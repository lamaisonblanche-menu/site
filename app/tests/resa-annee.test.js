'use strict';
// 3.23.3 : le site n'écrit pas l'année dans ses mails (« jeudi 31 décembre »). La caisse la devine à partir du jour d'ENVOI du mail,
// pas du jour où elle le lit : un mail du 30/12 lu seulement le 02/01 (pas d'internet au nouvel an) ne devient plus une demande
// pour le 31/12 de l'année suivante. Données FICTIVES, faux Gmail (IMAP) local, aucun e-mail réel ne part.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const tls = require('node:tls');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

function mailHtml(sujet, champs, date) {
  const rows = champs.map(([k, v]) => `<tr><td><strong>${k}</strong></td></tr><tr><td>${v}</td></tr>`).join('');
  return `Message-ID: <${Math.random().toString(36).slice(2)}@web3forms>\r\nFrom: Web3Forms <notify@web3forms.com>\r\n${date ? 'Date: ' + date + '\r\n' : ''}Subject: =?UTF-8?B?${Buffer.from(sujet).toString('base64')}?=\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from('<html><body><table>' + rows + '</table></body></html>').toString('base64')}\r\n`;
}
test('Année d\'une réservation du site : devinée d\'après le jour d\'envoi du mail', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-resa-an-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const mails = [], recherches = [];
  const imap = tls.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, sock => {
    sock.write('* OK IMAP pret\r\n');
    let buf = '';
    sock.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        const [tag, ...rest] = l.split(' '); const c = rest.join(' ');
        if (/^UID SEARCH/.test(c)) { recherches.push(c); sock.write('* SEARCH ' + mails.map((_, k) => k + 1).join(' ') + '\r\n' + tag + ' OK\r\n'); }
        else if (/^UID FETCH/.test(c)) { const n = +c.split(' ')[2]; const m = Buffer.from(mails[n - 1]); sock.write(`* ${n} FETCH (UID ${n} BODY[] {${m.length}}\r\n`); sock.write(m); sock.write(')\r\n' + tag + ' OK\r\n'); }
        else sock.write(tag + ' OK\r\n');
      }
    });
  });
  await new Promise(ok => imap.listen(0, '127.0.0.1', ok));
  const port = 20000 + Math.floor(Math.random() * 20000);
  // la caisse lit ses mails le 02/01/2027 (fausse heure)
  const server = spawn(process.execPath, ['-r', path.join(__dirname, 'fausse-heure.js'), path.join(__dirname, '../core/server.js')], { env: { ...process.env, FAUSSE_TS: String(new Date('2027-01-02T12:00:00').getTime()), PORT: String(port), CAISSE_DATA: path.join(dir, 'data'), CAISSE_IMAP_HOST: 'localhost', CAISSE_IMAP_PORT: String(imap.address().port), CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '1', NODE_EXTRA_CA_CERTS: path.join(dir, 'c.pem') }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  let token = '';
  const api = async (e, d, t = token) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': t, 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json() }; };
  const lire = async () => { const r = await api('/api/reservations/site', {}); assert.equal(r.data.erreur, null, JSON.stringify(r.data)); };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    token = (await api('/api/login', { pin: '1234' }, '')).data.token;
    assert.equal((await api('/api/admin/config', { mail: { actif: true, user: 'test@exemple.invalid', pass: 'faux faux faux faux', dest: 'test@exemple.invalid' } })).status, 200);

    const resa = (jour, nom, envoye) => mailHtml('Réservation (à valider seulement si reçue sur WhatsApp) : ' + jour + ' à 20 h 00, 2 pers., ' + nom,
      [['Espace', 'Espace gastronomique'], ['Date', jour], ['Heure', '20 h 00'], ['Personnes', '2'], ['Nom', nom], ['Téléphone', '-']], envoye);
    // envoyé le 30/12/2026 pour le 31 décembre, lu le 02/01/2027 : c'est du passé, pas une demande pour le 31/12/2027
    mails.push(resa('jeudi 31 décembre', 'Passe Fictif', 'Wed, 30 Dec 2026 18:00:00 +0100'));
    // envoyé le 30/12/2026 pour le 3 janvier : c'est le 03/01/2027
    mails.push(resa('dimanche 3 janvier', 'Janvier Fictif', 'Wed, 30 Dec 2026 18:05:00 +0100'));
    // envoyé le 02/01/2027 pour le 5 janvier : 05/01/2027
    mails.push(resa('mardi 5 janvier', 'Nouveau Fictif', 'Sat, 02 Jan 2027 10:00:00 +0100'));
    // sans en-tête Date (ou date impossible) : comme avant, d'après le jour de lecture
    mails.push(resa('mercredi 6 janvier', 'Sansdate Fictif'));
    mails.push(resa('jeudi 7 janvier', 'Fausse Fictif', 'Mon, 01 Jan 2035 10:00:00 +0100'));
    await lire();
    const L = (await api('/api/reservations?du=2026-12-01&au=2028-12-31')).data.reservations;
    const de = n => (L.find(r => r.nom === n) || {}).date;
    assert.equal(de('Passe Fictif'), undefined, 'réservation passée : pas de demande pour l\'année suivante ' + JSON.stringify(L.map(r => r.nom + ' ' + r.date)));
    assert.equal(de('Janvier Fictif'), '2027-01-03');
    assert.equal(de('Nouveau Fictif'), '2027-01-05');
    assert.equal(de('Sansdate Fictif'), '2027-01-06');
    assert.equal(de('Fausse Fictif'), '2027-01-07');
    assert.equal(L.length, 4);
  } finally { server.kill(); imap.close(); await sleep(300); }
});

