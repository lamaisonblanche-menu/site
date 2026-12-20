'use strict';
// 3.23.2 : réservations du réveillon envoyées par le site (objet « RÉVEILLON 31/12 – Réservation … ») reconnues par la caisse,
// avec les menus, les enfants et le total dans la note ; rattrapage unique des mails reçus depuis le 19/12/2026.
// Données FICTIVES. Faux Gmail (IMAP) local ; SMTP dirigé vers un port local fermé : aucun e-mail réel ne part.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const tls = require('node:tls');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

function mailHtml(sujet, champs) {
  const rows = champs.map(([k, v]) => `<tr><td><strong>${k}</strong></td></tr><tr><td>${v}</td></tr>`).join('');
  return `Message-ID: <${Math.random().toString(36).slice(2)}@web3forms>\r\nFrom: Web3Forms <notify@web3forms.com>\r\nSubject: =?UTF-8?B?${Buffer.from(sujet).toString('base64')}?=\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from('<html><body><table>' + rows + '</table></body></html>').toString('base64')}\r\n`;
}
// même objet et mêmes champs que le formulaire du site (branche main, index.html du 19/12/2026)
const mailReveillon = (nom, tel, pers, v, p, enf, total) => mailHtml('RÉVEILLON 31/12 – Réservation (à valider seulement si reçue sur WhatsApp) : jeudi 31 décembre 2026 à 19 h 30, ' + pers + ' pers., ' + nom,
  [['Espace', 'RÉVEILLON – Soirée Perles Blanches'], ['Date', 'jeudi 31 décembre 2026'], ['Heure', '19 h 30'], ['Personnes', String(pers)], ['Menus réveillon', v + ' viande, ' + p + ' poisson'], ['Enfants (-10 ans)', String(enf)], ['Total réveillon', total],
    ['Nom', nom], ['Téléphone', tel], ['E-mail', '-'], ['Occasion', '-'], ['Remarque', 'Près de la scène'], ['Langue du client', 'Français']]);
const mailNormal = (nom, tel) => mailHtml('Réservation (à valider seulement si reçue sur WhatsApp) : mercredi 30 décembre 2026 à 20 h 00, 2 pers., ' + nom,
  [['Espace', 'Espace gastronomique'], ['Date', 'mercredi 30 décembre 2026'], ['Heure', '20 h 00'], ['Personnes', '2'], ['Menus réveillon', '-'], ['Enfants (-10 ans)', '-'], ['Total réveillon', '-'],
    ['Nom', nom], ['Téléphone', tel], ['E-mail', '-'], ['Occasion', '-'], ['Remarque', '-'], ['Langue du client', 'Français']]);

test('Réservation du réveillon envoyée par le site : reconnue, avec menus, enfants et total', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-resa-rv-'));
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
  // la caisse est réglée au 20/12/2026 (fausse heure) : la soirée du 31/12 est à venir
  const server = spawn(process.execPath, ['-r', path.join(__dirname, 'fausse-heure.js'), path.join(__dirname, '../core/server.js')], { env: { ...process.env, FAUSSE_TS: String(new Date('2026-12-20T12:00:00').getTime()), PORT: String(port), CAISSE_DATA: path.join(dir, 'data'), CAISSE_IMAP_HOST: 'localhost', CAISSE_IMAP_PORT: String(imap.address().port), CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '1', NODE_EXTRA_CA_CERTS: path.join(dir, 'c.pem') }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  let token = '';
  const api = async (e, d, t = token) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': t, 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json() }; };
  const liste = async () => (await api('/api/reservations?du=2026-12-30&au=2026-12-31')).data.reservations;
  const lire = async () => { const r = await api('/api/reservations/site', {}); assert.equal(r.data.erreur, null, JSON.stringify(r.data)); };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    token = (await api('/api/login', { pin: '1234' }, '')).data.token;
    assert.equal((await api('/api/admin/config', { mail: { actif: true, user: 'test@exemple.invalid', pass: 'faux faux faux faux', dest: 'test@exemple.invalid' } })).status, 200);

    mails.push(mailReveillon('Famille Fictive', '0555 00 00 11', 5, 3, 2, 1, '90 000 DA'));
    mails.push(mailNormal('Client Fictif', '0555 00 00 12'));
    await lire();
    let L = await liste();
    const rv = L.find(r => r.nom === 'Famille Fictive');
    assert.ok(rv, 'la réservation du réveillon arrive dans la caisse');
    assert.equal(rv.date, '2026-12-31'); assert.equal(rv.heure, '19:30'); assert.equal(rv.couverts, 5);
    assert.equal(rv.statut, 'a_confirmer'); assert.equal(rv.source, 'site'); assert.equal(rv.tel, '0555 00 00 11');
    assert.equal(rv.note, 'RÉVEILLON · 3 viande, 2 poisson · 1 enfant(s) -10 ans · total annoncé 90 000 DA · Près de la scène');
    // une réservation ordinaire (nouveaux champs à « - ») : inchangée, sans mention du réveillon
    const no = L.find(r => r.nom === 'Client Fictif');
    assert.ok(no); assert.equal(no.date, '2026-12-30'); assert.equal(no.heure, '20:00'); assert.equal(no.couverts, 2); assert.equal(no.note, '');
    assert.equal(no.salle, 'gastro');

    // rattrapage : la première lecture remonte au 19/12/2026, les suivantes aux 4 derniers jours
    assert.match(recherches[0], /SINCE 16-Dec-2026/, recherches[0]);   // 20/12 − 4 jours (plus ancien que le 19/12 : on garde 4 jours)
    await lire();
    assert.equal((await liste()).length, 2, 'relecture : aucun doublon');

    // même client, formulaire envoyé deux fois : une seule réservation
    mails.push(mailReveillon('Famille Fictive', '+213 555 00 00 11', 5, 3, 2, 1, '90 000 DA'));
    await lire();
    assert.equal((await liste()).filter(r => r.nom === 'Famille Fictive').length, 1);

    // les mails de la caisse elle-même ou d'autres objets ne deviennent pas des réservations
    mails.push(mailHtml('[Caisse MB] Réservation du site confirmée : Autre Fictif, 2 pers., jeudi 31 décembre 2026 à 21:00', [['Date', 'jeudi 31 décembre 2026'], ['Heure', '21 h 00'], ['Nom', 'Autre Fictif']]));
    mails.push(mailHtml('Message du site : question sur une réservation du jeudi 31 décembre 2026 à 21 h 00', [['Nom', 'Curieux Fictif']]));
    await lire();
    L = await liste();
    assert.equal(L.length, 2, JSON.stringify(L.map(r => r.nom)));
  } finally { server.kill(); imap.close(); await sleep(300); }
});

test('Rattrapage : une caisse mise à jour le 27/12 relit les mails depuis le 19/12, une seule fois', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-resa-rv2-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const recherches = [];
  const imap = tls.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, sock => {
    sock.write('* OK IMAP pret\r\n');
    let buf = '';
    sock.on('data', d => { buf += d; let i; while ((i = buf.indexOf('\r\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2); const [tag, ...rest] = l.split(' '); const c = rest.join(' '); if (/^UID SEARCH/.test(c)) { recherches.push(c); sock.write('* SEARCH\r\n' + tag + ' OK\r\n'); } else sock.write(tag + ' OK\r\n'); } });
  });
  await new Promise(ok => imap.listen(0, '127.0.0.1', ok));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, ['-r', path.join(__dirname, 'fausse-heure.js'), path.join(__dirname, '../core/server.js')], { env: { ...process.env, FAUSSE_TS: String(new Date('2026-12-27T12:00:00').getTime()), PORT: String(port), CAISSE_DATA: path.join(dir, 'data'), CAISSE_IMAP_HOST: 'localhost', CAISSE_IMAP_PORT: String(imap.address().port), CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '1', NODE_EXTRA_CA_CERTS: path.join(dir, 'c.pem') }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  let token = '';
  const api = async (e, d, t = token) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': t, 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json() }; };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    token = (await api('/api/login', { pin: '1234' }, '')).data.token;
    await api('/api/admin/config', { mail: { actif: true, user: 'test@exemple.invalid', pass: 'faux faux faux faux', dest: 'test@exemple.invalid' } });
    assert.equal((await api('/api/reservations/site', {})).data.erreur, null);
    assert.equal((await api('/api/reservations/site', {})).data.erreur, null);
    assert.match(recherches[0], /SINCE 19-Dec-2026/, recherches[0]);
    assert.match(recherches[1], /SINCE 23-Dec-2026/, recherches[1]);
  } finally { server.kill(); imap.close(); await sleep(300); }
});
