'use strict';
// 3.22.1 : réservations — demande reçue (site), transmise à la caisse (à confirmer), confirmée ; doublons e-mail / WhatsApp / caisse.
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
const demain = new Date(Date.now() + 864e5);
const ymd = demain.getFullYear() + '-' + String(demain.getMonth() + 1).padStart(2, '0') + '-' + String(demain.getDate()).padStart(2, '0');
const jourFr = demain.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const mailResa = (nom, tel, heureFr, pers) => mailHtml('Réservation (à valider seulement si reçue sur WhatsApp) : ' + jourFr + ' à ' + heureFr + ', ' + pers + ' pers., ' + nom,
  [['Espace', 'Salle brunch'], ['Date', jourFr], ['Heure', heureFr], ['Personnes', String(pers)], ['Nom', nom], ['Téléphone', tel], ['E-mail', '-'], ['Occasion', '-'], ['Remarque', '-']]);

test('Réservations : statuts distincts et aucun doublon entre e-mail du site, WhatsApp et caisse', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mb-resa-dbl-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', path.join(dir, 'k.pem'), '-out', path.join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const mails = [];
  const imap = tls.createServer({ key: fs.readFileSync(path.join(dir, 'k.pem')), cert: fs.readFileSync(path.join(dir, 'c.pem')) }, sock => {
    sock.write('* OK IMAP pret\r\n');
    let buf = '';
    sock.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 2);
        const [tag, ...rest] = l.split(' '); const c = rest.join(' ');
        if (/^UID SEARCH/.test(c)) sock.write('* SEARCH ' + mails.map((_, k) => k + 1).join(' ') + '\r\n' + tag + ' OK\r\n');
        else if (/^UID FETCH/.test(c)) { const n = +c.split(' ')[2]; const m = Buffer.from(mails[n - 1]); sock.write(`* ${n} FETCH (UID ${n} BODY[] {${m.length}}\r\n`); sock.write(m); sock.write(')\r\n' + tag + ' OK\r\n'); }
        else sock.write(tag + ' OK\r\n');
      }
    });
  });
  await new Promise(ok => imap.listen(0, '127.0.0.1', ok));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const server = spawn(process.execPath, [path.join(__dirname, '../core/server.js')], { env: { ...process.env, PORT: String(port), CAISSE_DATA: path.join(dir, 'data'), CAISSE_IMAP_HOST: 'localhost', CAISSE_IMAP_PORT: String(imap.address().port), CAISSE_SMTP_HOST: '127.0.0.1', CAISSE_SMTP_PORT: '1', NODE_EXTRA_CA_CERTS: path.join(dir, 'c.pem') }, stdio: 'ignore' });
  const url = 'http://127.0.0.1:' + port;
  let token = '';
  const api = async (e, d, t = token) => { const r = await fetch(url + e, { method: d === undefined ? 'GET' : 'POST', headers: { 'x-token': t, 'content-type': 'application/json' }, ...(d === undefined ? {} : { body: JSON.stringify(d) }) }); return { status: r.status, data: await r.json() }; };
  const liste = async () => (await api('/api/reservations?du=' + ymd + '&au=' + ymd)).data.reservations;
  const lire = async () => { const r = await api('/api/reservations/site', {}); assert.equal(r.data.erreur, null, JSON.stringify(r.data)); };
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch(url + '/api/version')).ok) break; } catch {} await sleep(100); }
    token = (await api('/api/login', { pin: '1234' }, '')).data.token;
    assert.equal((await api('/api/admin/config', { mail: { actif: true, user: 'test@exemple.invalid', pass: 'faux faux faux faux', dest: 'test@exemple.invalid' } })).status, 200);

    // A. Nadia écrit sur WhatsApp ; le caissier saisit la réservation (« Reçue par : WhatsApp ») → confirmée
    const a = await api('/api/reservation', { date: ymd, heure: '20:00', nom: 'Nadia Fictive', tel: '0555 00 00 01', couverts: 4, salle: '', source: 'whatsapp' });
    assert.equal(a.status, 200, JSON.stringify(a.data)); assert.equal(a.data.statut, 'prevue'); assert.equal(a.data.source, 'whatsapp');
    // … puis son e-mail du site arrive (même demande, numéro écrit autrement, 30 min d'écart) → pas de 2e réservation
    mails.push(mailResa('Nadia Fictive', '+213 555 00 00 01', '20 h 30', 4));
    await lire();
    let L = await liste();
    assert.equal(L.filter(r => r.nom === 'Nadia Fictive').length, 1, 'e-mail du site fusionné avec la saisie WhatsApp');
    assert.deepEqual(L.find(r => r.nom === 'Nadia Fictive').sources.sort(), ['site', 'whatsapp']);
    assert.equal(L.find(r => r.nom === 'Nadia Fictive').statut, 'prevue', 'reste confirmée');

    // B. Karim envoie le formulaire du site deux fois (deux e-mails) → une seule demande « à confirmer » (transmise à la caisse)
    mails.push(mailResa('Karim Fictif', '0555 00 00 02', '13 h 00', 2));
    mails.push(mailResa('Karim Fictif', '0555000002', '13 h 00', 2));
    await lire();
    L = await liste();
    const k = L.filter(r => r.nom === 'Karim Fictif');
    assert.equal(k.length, 1, 'double envoi du formulaire : une seule réservation');
    assert.equal(k[0].statut, 'a_confirmer', 'demande transmise à la caisse, pas encore confirmée');
    // relecture de la boîte : rien de plus
    await lire(); assert.equal((await liste()).length, 2);

    // C. Karim écrit aussi sur WhatsApp ; le caissier commence à le saisir → la caisse l'arrête et propose « Confirmer »
    const c = await api('/api/reservation', { date: ymd, heure: '13:15', nom: 'Karim F.', tel: '0555 00 00 02', couverts: 2, source: 'whatsapp' });
    assert.equal(c.status, 409); assert.match(c.data.erreur, /Déjà une réservation pour ce client : Karim Fictif, 13:00/); assert.match(c.data.erreur, /Confirmer/);
    // le caissier appelle Karim et confirme la demande du site → confirmée
    const conf = await api('/api/reservation/appel', { id: k[0].id, resultat: 'confirme' });
    assert.equal(conf.status, 200); assert.equal(conf.data.statut, 'prevue');

    // D. Pas un doublon : même prénom, autre numéro ; ou même numéro, autre jour
    const d1 = await api('/api/reservation', { date: ymd, heure: '13:00', nom: 'Karim Fictif', tel: '0555 00 00 03', couverts: 2 });
    assert.equal(d1.status, 200, 'autre client du même nom : accepté');
    const apres = new Date(Date.now() + 2 * 864e5), ymd2 = apres.getFullYear() + '-' + String(apres.getMonth() + 1).padStart(2, '0') + '-' + String(apres.getDate()).padStart(2, '0');
    assert.equal((await api('/api/reservation', { date: ymd2, heure: '13:00', nom: 'Karim Fictif', tel: '0555 00 00 02', couverts: 2 })).status, 200, 'même client, autre jour : accepté');
    // E. Doublon voulu (ex. deux tables pour une famille) : possible en le disant (« Réserver quand même »)
    assert.equal((await api('/api/reservation', { date: ymd, heure: '20:00', nom: 'Nadia Fictive', tel: '0555 00 00 01', couverts: 2, forcer: true })).status, 200);
    // F. Une réservation annulée ne bloque pas une nouvelle demande
    const nad = (await liste()).filter(r => r.nom === 'Nadia Fictive');
    for (const r of nad) await api('/api/reservation/statut', { id: r.id, statut: 'annulee' });
    mails.push(mailResa('Nadia Fictive', '0555 00 00 01', '20 h 00', 4));
    await lire();
    const nad2 = (await liste()).filter(r => r.nom === 'Nadia Fictive' && r.statut === 'a_confirmer');
    assert.equal(nad2.length, 1, 'nouvelle demande après annulation : transmise à la caisse');

    // aucun e-mail réel : les notifications restent en file (SMTP local fermé)
    const st = (await api('/api/etat')).data;
    assert.ok(st, 'caisse toujours en marche');
  } finally { server.kill(); imap.close(); await sleep(300); }
});
