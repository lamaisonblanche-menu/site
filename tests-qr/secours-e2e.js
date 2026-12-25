// 3.23.1 : test du relais de secours et des réponses coupées (caisse réelle, deux faux relais locaux)
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs');
const DATA = '/tmp/qrsecours'; fs.rmSync(DATA, { recursive: true, force: true });
const PORT = 18191, P1 = 18192, P2 = 18193, SECRET = 'test-secret';
function faux(port) {
  const r = { syncs: 0, mode: 'ok' }; // ok | down | coupe (réponse commencée puis connexion coupée) | muet (aucune réponse)
  http.createServer((req, res) => {
    let b = ''; req.on('data', x => b += x); req.on('end', () => {
      if (r.mode === 'down') { res.writeHead(503); return res.end('{}'); }
      if (r.mode === 'muet') return; // ne répond jamais
      if (r.mode === 'page') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>Service suspendu</html>'); } // 3.23.4 : page web à la place du relais
      if (r.mode === 'coupe') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': 500 }); res.write('{"commandes":['); return setTimeout(() => req.socket.destroy(), 200); }
      if (req.headers.authorization !== 'Bearer ' + SECRET) { res.writeHead(401); return res.end('{"erreur":"clé"}'); }
      r.syncs++; res.writeHead(200, { 'Content-Type': 'application/json' });
      const j = JSON.parse(b); res.end(JSON.stringify({ commandes: [], acksOk: j.acks, statutsOk: j.statuts.map(s => s.id) }));
    });
  }).listen(port);
  return r;
}
const A = faux(P1), B = faux(P2);
const wait = ms => new Promise(r => setTimeout(r, ms));
async function api(p, body, tok) { const r = await fetch('http://localhost:' + PORT + p, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Token': tok || '' }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(r.status + ' ' + j.erreur); return j; }
const ok = (c, m) => { console.log((c ? '  OK  ' : '  ÉCHEC ') + m); if (!c) process.exitCode = 1; };
let srv;
(async () => {
  srv = spawn('node', ['app/core/server.js'], { cwd: require('path').join(__dirname, '..'), env: { ...process.env, CAISSE_DATA: DATA, PORT } });
  srv.stderr.on('data', d => process.stderr.write('[srv] ' + d)); await wait(1500);
  const adm = (await api('/api/login', { pin: '1234' })).token;
  const diag = async () => (await api('/api/qr/admin', null, adm)).sync;
  await api('/api/qr/reglages', { actif: true, relais: 'http://127.0.0.1:' + P1, relaisSecours: 'http://127.0.0.1:' + P2, secret: SECRET }, adm);
  await wait(4000);
  let d = await diag(); ok(A.syncs > 0 && B.syncs === 0 && !d.secours, '1. relais principal utilisé quand il répond');
  A.mode = 'down'; let b0 = B.syncs; await wait(7000);
  d = await diag(); ok(B.syncs > b0 && d.secours && Date.now() - d.ok < 5000, '2. principal en panne : bascule sur le secours (' + d.relais + ')');
  A.mode = 'muet'; await wait(4000); b0 = B.syncs; await wait(4000);
  ok(B.syncs > b0, '3. sur le secours, la synchro continue');
  B.mode = 'coupe'; A.mode = 'coupe'; await wait(8000);
  d = await diag(); ok(/interrompue|injoignable|fermée/.test(d.erreur), '4. réponses coupées : erreur visible (' + d.erreur + ')');
  B.mode = 'ok'; await wait(15000);
  d = await diag(); ok(Date.now() - d.ok < 8000, '5. après des réponses coupées, la caisse se resynchronise seule (pas bloquée)');
  A.mode = 'muet'; B.mode = 'muet'; await wait(25000); B.mode = 'ok'; await wait(25000);
  d = await diag(); ok(Date.now() - d.ok < 15000, '6. après deux relais muets (délai dépassé), reprise seule');
  A.mode = 'ok'; await api('/api/qr/reglages', { relaisSecours: 'http://127.0.0.1:' + P2 }, adm); const a0 = A.syncs; await wait(5000);
  d = await diag(); ok(A.syncs > a0 && !d.secours, '7. retour au principal quand il remarche');
  A.mode = 'page'; b0 = B.syncs; await wait(8000);
  d = await diag(); ok(B.syncs > b0 && d.secours, '8. page web à la place du relais principal : comptée comme une panne, bascule sur le secours');
  B.mode = 'page'; await wait(8000);
  d = await diag(); ok(/illisible/.test(d.erreur) && Date.now() - d.ok > 4000, '9. les deux adresses renvoient une page web : la caisse ne se dit pas en ligne (' + d.erreur + ')');
  srv.kill(); process.exit();
})().catch(e => { console.error(e); srv && srv.kill(); process.exit(1); });
