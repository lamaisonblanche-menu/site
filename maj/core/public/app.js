/* Caisse La Maison Blanche — interface (v2 : plans FrontCash, écran de commande, badges) */
'use strict';
const S = {
  token: localStorage.getItem('mb_token') || '',
  etat: null, view: 'login', salle: localStorage.getItem('mb_salle') || null, cmdId: null, draft: [], cat: null, search: '',
  sel: null, qty: '', adminTab: 'rapports', rapport: null, periode: 'jour', caisse: null, online: true, dragging: false,
};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const jsq = s => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
const fmt = n => String(Math.round(n || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const da = n => fmt(n) + ' DA';
const hm = ts => new Date(ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const ROLE = { admin: 'Responsable', caissier: 'Caisse', maitre: 'Maître d’hôtel', serveur: 'Serveur', cuisine: 'Cuisine' };
const SUITES = ['Direct', 'Entrées', 'Plats', 'Desserts', 'Suite 4', 'Suite 5'];
// pointage seulement sur le PC de la caisse principale (celui qui fait tourner le serveur)
const CAISSE_PRINCIPALE = ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
const MODES = { especes: 'Espèces', cheque: 'Chèque', tpe: 'Carte TPE', societe: 'Facture', offert: 'Offert', mixte: 'Plusieurs modes' };
const LV = { cuisine: 0, serveur: 1, maitre: 1.5, caissier: 2, admin: 3 };
const peut = r => S.etat && LV[S.etat.user.role] >= LV[r];
const ymd = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const DECO = { bar: 'Bar', caisse: 'Caisse', wc: 'Toilettes', sapin: 'Sapin', plante: 'Plante', porte: 'Entrée' };
const FONDS = { creme: 'Crème (salle)', damier: 'Damier beige', herbe: 'Terrasse (herbe)' };

// ------------------------------------------------------------ Réseau
function operationUnique() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), octet => octet.toString(16).padStart(2, '0')).join('');
}
function avecOperation(saisie, corps) {
  const contenu = JSON.stringify(corps);
  if (saisie.contenu !== contenu) {
    saisie.contenu = contenu;
    saisie.operation = operationUnique();
  }
  return { ...corps, operation: saisie.operation };
}

async function api(path, body) {
  const opt = { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Token': S.token } };
  if (body) opt.body = JSON.stringify(body);
  let r;
  try { r = await fetch(path, opt); }
  catch (e) { toast('Pas de connexion avec la caisse principale. Vérifiez le réseau.', true); throw e; }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/api/login') { if (opt.headers['X-Token'] === S.token) logout(true); throw new Error(j.erreur); }
  if (!r.ok) { const e = new Error(j.erreur || 'Erreur'); e.status = r.status; throw e; }
  return j;
}
function showErrs(res) { if (res && res.erreurs && res.erreurs.length) toast('⚠ ' + res.erreurs.join(' · ') + ' — rien n’a été imprimé.', true, 7000); }
let tt;
function toast(msg, bad, ms) {
  const t = $('#toast'); t.textContent = msg; t.className = bad ? 'bad' : ''; t.hidden = false;
  clearTimeout(tt); tt = setTimeout(() => (t.hidden = true), ms || (bad ? 5000 : 2200));
}
async function act(fn) { try { return await fn(); } catch (e) { if (e.message) toast(e.message, true); return null; } }

async function refresh() {
  const token = S.token;
  if (!token) return;
  try {
    const etat = await api('/api/etat');
    if (S.token !== token) return;
    S.etat = etat;
  } catch (e) { return; }
  if (S.view === 'caisse') await loadCaisse();
  if (S.view === 'resa') await loadResa();
  if (S.token !== token || !S.etat) return;
  alertesPrets();
  qrSurveiller();
  { const ids = ((S.etat.alertes || {}).resas || []).map(r => r.id); if (S._resasVues && ids.some(id => !S._resasVues.has(id))) bip(3); S._resasVues = new Set(ids); }
  verifierVersion(S.etat.version);
  render();
}
// quand la caisse principale passe à une nouvelle version, chaque écran se recharge tout seul (jamais pendant une saisie)
S.versionChargee = null;
function verifierVersion(v) {
  if (!v) return;
  if (!S.versionChargee) { S.versionChargee = v; return; }
  if (v !== S.versionChargee) S.versionAJour = v;
  if (S.versionAJour && !S.draft.length && $('#modal').hidden && !S.dragging) location.reload();
}
// 3.15.1 : ce PC (ou la caisse à laquelle cet écran est relié) n'est pas la vraie caisse principale : écran bloquant
function afficherDoublon(d) {
  let el = document.getElementById('doublon');
  if (!d) { if (el) el.remove(); return; }
  if (el) return;
  el = document.createElement('div'); el.id = 'doublon';
  el.style.cssText = 'position:fixed;inset:0;z-index:99999;background:#7a1d12;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:30px;gap:18px;font-size:20px';
  el.innerHTML = '<div style="font-size:34px;font-weight:700">Mauvaise caisse</div><div style="max-width:640px">Cet écran n’est pas relié à la vraie caisse principale. Les tables saisies ici n’arrivent ni à la caisse ni aux imprimantes.</div><div style="max-width:640px">Touchez « Réglages de ce PC », choisissez <b>Poste</b> et tapez l’adresse :</div><div style="font-size:40px;font-weight:700;background:#fff;color:#7a1d12;border-radius:14px;padding:10px 26px">' + esc(d.adresse) + '</div>' + (window.caisseApp ? '<button style="font-size:22px;padding:16px 30px;border-radius:999px;border:0;background:#fff;color:#7a1d12;font-weight:700" onclick="caisseApp.reglages()">Réglages de ce PC</button>' : '');
  document.body.appendChild(el);
}
function verifierPrincipale() { fetch('/api/version').then(r => r.json()).then(j => { verifierVersion(j.version); afficherDoublon(j.doublon); }).catch(() => {}); }
setTimeout(verifierPrincipale, 2000);
setInterval(verifierPrincipale, 20000);
// bip discret (nouveau bon en cuisine, plat prêt)
let actx;
function bip(n = 1) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    for (let i = 0; i < n; i++) { const o = actx.createOscillator(), g = actx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(actx.destination); const t = actx.currentTime + i * .25; g.gain.setValueAtTime(.25, t); g.gain.exponentialRampToValueAtTime(.001, t + .2); o.start(t); o.stop(t + .21); }
  } catch (e) {}
}
// le serveur est prévenu quand la cuisine a fini un bon de sa table
function alertesPrets() {
  if (!S.etat || !S.etat.prets) return;
  const ids = new Set(S.etat.prets.map(p => p.id));
  if (S._prets && LV[S.etat.user.role] >= 1) {
    const nv = S.etat.prets.filter(p => !S._prets.has(p.id)).filter(p => { const c = S.etat.commandes.find(k => k.id === p.cmdId); return c && (c.serveurId === S.etat.user.id || peut('caissier')); });
    if (nv.length) { const c = S.etat.commandes.find(k => k.id === nv[0].cmdId); toast('🔔 Table ' + (c ? c.table : '') + ' : prêt en ' + nv[0].poste + ' (' + nv[0].lignes.join(', ') + ')', false, 6000); bip(2); }
  }
  S._prets = ids;
}
let es, rt;
function live() {
  if (es) es.close();
  es = new EventSource('/api/events');
  es.onmessage = () => { clearTimeout(rt); rt = setTimeout(refresh, 120); };
  es.onopen = () => { if (!S.online) { S.online = true; refresh(); } };
  es.onerror = () => { S.online = false; render(); };
}

// ------------------------------------------------------------ Lecteur de badges
// Le lecteur se comporte comme un clavier : il « tape » le numéro de la carte très vite puis Entrée.
const scan = { buf: '', last: 0, fast: 0 };
document.addEventListener('keydown', e => {
  const t = performance.now();
  if (e.key === 'Enter') {
    const b = scan.buf, fast = scan.fast; scan.buf = ''; scan.fast = 0;
    if (b.length >= 4 && fast >= b.length - 2) {
      e.preventDefault(); e.stopImmediatePropagation();
      const a = document.activeElement; if (a && a.tagName === 'INPUT' && a.value.endsWith(b)) { a.value = a.value.slice(0, -b.length); a.dispatchEvent(new Event('input')); }
      onBadge(b);
    }
    return;
  }
  if (e.key && e.key.length === 1 && /[0-9A-Za-z]/.test(e.key)) {
    if (t - scan.last > 50) { scan.buf = ''; scan.fast = 0; } else scan.fast++;
    scan.buf += e.key; scan.last = t;
  }
}, true);
function onBadge(code) {
  if (window.__badgeCapture) return window.__badgeCapture(code);
  if (window.__pinCb) { const cb = window.__pinCb; window.__pinCb = null; return cb(code); }
  if ((!S.etat || S.view === 'login') && S.pointage) { pin = ''; return pointer({ badge: code }); }
  if (S.etat && S.view !== 'login' && S.draft.length) return toast('Envoyez ou annulez la commande en cours avant de changer de personne.', true);
  pin = ''; login({ badge: code });
}

// ------------------------------------------------------------ Connexion
let pin = '';
function viewLogin() {
  const P = S.pointage;
  return `<div class="login ${P ? 'pointage' : ''}"><div class="login-in">
    <img src="logo.png" alt="La Maison Blanche">
    <div class="sub">${P ? (S.pointageAutorisation ? 'Pointage · code employé' : S.ptLibre ? 'Pointage · votre code' : 'Pointage · code caissier') : 'Caisse'}</div>
    ${P && S.ptLibre && !S.pointageAutorisation ? `<div class="muted" style="text-align:center;margin:-4px 0 8px">Aucun caissier n’a encore pointé : tapez directement votre propre code.</div>` : ''}
    ${S.pointeMsg ? `<div class="pmsg ${S.pointeMsg.type}">${S.pointeMsg.html}</div>` : ''}
    ${P && (S.pointageAutorisation || S.ptLibre) ? `<div class="pttype"><button class="${S.ptType === 'arrivee' ? 'on arr' : ''}" onclick="S.ptType='arrivee';render()">▶ Arrivée</button><button class="${S.ptType === 'depart' ? 'on dep' : ''}" onclick="S.ptType='depart';render()">■ Départ</button></div>` : ''}
    ${P && S.pointageAutorisation ? `<button class="avcs ${S.ptAvant ? 'on' : ''}" onclick="S.ptAvant=!S.ptAvant;render()"><span class="bx">${S.ptAvant ? '✓' : ''}</span>Arrivé avant le caissier</button>` : ''}
    <div class="dots" id="dots">${[0, 1, 2, 3, 4, 5].slice(0, Math.max(4, pin.length)).map(i => `<i class="${i < pin.length ? 'f' : ''}"></i>`).join('')}</div>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button onclick="A.pinTouch('${n}')">${n}</button>`).join('')}
      <button class="k" onclick="A.pin('C')">Effacer</button><button onclick="A.pinTouch('0')">0</button><button class="k" onclick="A.pin('OK')">${P ? (S.pointageAutorisation || S.ptLibre ? 'Pointer' : 'Autoriser') : 'Entrer'}</button></div>
    <div class="err" id="lerr"></div>
    <div class="hl"><b>Passez votre badge</b> sur le lecteur ou tapez votre code</div>
    ${CAISSE_PRINCIPALE ? `<button class="btn ${P ? 'dark' : ''} ptg" onclick="A.modePointage(${P ? 0 : 1})">${P ? '← Retour à la caisse' : '⏱ Pointer mon arrivée / mon départ'}</button>` : ''}
  </div></div>`;
}
async function majPointageLibre() {
  try { const r = await api('/api/pointage/etat'); S.ptLibre = !r.caissierPointe; } catch { S.ptLibre = false; }
  if (S.pointage && S.view === 'login') render();
}
// 3.20.0 : un seul pointage à la fois. Avant, un badge lu deux fois ou un double appui envoyait une 2e demande :
// le message « Code du caissier incorrect » remplaçait le « Au revoir », l'employé recommençait et son départ
// devenait une nouvelle arrivée. Après un pointage réussi, on ignore aussi la saisie 2,5 s.
function msgPointage(r) {
  const h = r.duree ? ' · ' + Math.floor(r.duree / 60) + ' h ' + String(r.duree % 60).padStart(2, '0') + ' travaillées' : '';
  const oubli = r.oubli ? '<br><small>⚠ Départ du ' + esc(r.oubli.jour.split('-').reverse().slice(0, 2).join('/')) + ' non pointé : à signaler au responsable</small>' : '';
  return { type: r.type, html: (r.type === 'arrivee' ? 'Bonjour <b>' + esc(r.nom) + '</b> · arrivée à ' + r.heure + (r.avantCaissier ? '<br>● arrivé avant le caissier' : '') + oubli : 'Au revoir <b>' + esc(r.nom) + '</b> · départ à ' + r.heure + h + (r.sansArrivee ? '<br><small>⚠ Aucune arrivée pointée aujourd’hui : à signaler au responsable</small>' : '')) };
}
async function pointer(cred) {
  pin = '';
  if (S.ptEnCours || Date.now() < (S.ptPause || 0)) return;
  S.ptEnCours = true;
  try { await pointerSuite(cred); } finally { S.ptEnCours = false; }
}
async function pointerSuite(cred) {
  if (S.ptLibre == null) await majPointageLibre(); // état pas encore connu : on attend la réponse au lieu de deviner
  // 3.22.0 : à l'étape employé, il faut choisir « Arrivée » ou « Départ » avant de pointer (le jeton du caissier n'est pas consommé)
  if ((S.pointageAutorisation || S.ptLibre) && !S.ptType) {
    S.pointeMsg = { type: 'bad', html: 'Choisissez d’abord <b>Arrivée</b> ou <b>Départ</b>, puis repassez le badge ou retapez le code' };
    render(); return;
  }
  const type = S.ptType;
  try {
    if (!S.pointageAutorisation && S.ptLibre) {
      // 3.16.0 : aucun caissier pointé → l'employé pointe seul avec son code
      try {
        const r = await api('/api/pointage', { ...cred, type }); S.ptType = null;
        S.pointeMsg = msgPointage(r); S.ptPause = Date.now() + 2500;
        bip(1);
      } catch (e) { S.pointeMsg = { type: 'bad', html: esc(e.message || 'Erreur') }; majPointageLibre(); }
      render();
      clearTimeout(S._pt); S._pt = setTimeout(() => { const erreur = S.pointeMsg && S.pointeMsg.type === 'bad'; S.pointeMsg = null; if (!erreur) { S.pointage = false; S.pointageAutorisation = null; S.ptAvant = false; S.ptType = null; } if (S.view === 'login') render(); }, 5000); // 3.20.0 : après une erreur on reste sur le pointage pour réessayer
      return;
    }
    if (!S.pointageAutorisation) {
      const a = await api('/api/pointage/autoriser', cred);
      S.pointageAutorisation = a.autorisation;
      S.ptType = null; // 3.22.2 : nouvelle autorisation = nouveau choix Arrivée / Départ (pas celui de la personne d'avant)
      clearTimeout(S._autorisationTimer);
      S._autorisationTimer = setTimeout(() => { S.pointageAutorisation = null; S.ptAvant = false; if (S.pointage) render(); }, 60000);
      S.pointeMsg = null;
      render();
      return;
    }
    const autorisation = S.pointageAutorisation;
    S.pointageAutorisation = null;
    clearTimeout(S._autorisationTimer);
    const avantCaissier = !!S.ptAvant; S.ptAvant = false;
    const r = await api('/api/pointage', { ...cred, autorisation, avantCaissier, type }); S.ptType = null;
    S.pointeMsg = msgPointage(r); S.ptPause = Date.now() + 2500;
    bip(1);
  } catch (e) { S.pointeMsg = { type: 'bad', html: esc(e.message || 'Erreur') }; majPointageLibre(); }
  render();
  clearTimeout(S._pt); S._pt = setTimeout(() => { const erreur = S.pointeMsg && S.pointeMsg.type === 'bad'; S.pointeMsg = null; if (!erreur) { S.pointage = false; S.pointageAutorisation = null; S.ptAvant = false; S.ptType = null; } if (S.view === 'login') render(); }, 5000); // 3.20.0 : après une erreur on reste sur le pointage pour réessayer
}
async function login(cred) {
  if (!cred) { cred = { pin }; }
  pin = '';
  try {
    const r = await api('/api/login', cred);
    if (S.token && S.token !== r.token) api('/api/logout', {}).catch(() => {});
    S.token = r.token; localStorage.setItem('mb_token', r.token);
    S.etat = await api('/api/etat');
    closeModal(); S.draft = []; S.sel = null; S.qty = '';
    if (S.view === 'login' || S.view === 'admin' && !peut('admin') || S.view === 'caisse' && !peut('caissier')) S.view = 'tables';
    if (S.view === 'commande' && !S.etat.commandes.find(c => c.id === S.cmdId)) S.view = 'tables';
    if (r.user.role === 'cuisine') S.view = 'kds'; else if (S.view === 'kds') S.view = 'tables';
    S.pointage = false; S.pointageAutorisation = null; S.pointeMsg = null;
    toast('Bonjour ' + r.user.nom);
    render(); touch();
  } catch (e) {
    if (S.view !== 'login' && S.etat) return toast(e.message || 'Badge inconnu', true);
    render(); const d = $('#dots'); if (d) d.classList.add('shake'); const l = $('#lerr'); if (l) l.textContent = e.message || 'Code incorrect';
  }
}
function logout(expired) {
  if (S.token && !expired) api('/api/logout', {}).catch(() => {});
  S.token = ''; localStorage.removeItem('mb_token'); S.etat = null; S.view = 'login'; S.draft = []; S.cmdId = null; S.sel = null; S.qty = ''; pin = '';
  S.envoiOperation = null;
  closeModal(); render();
}
// 3.7.8 : les articles pas encore envoyés sont gardés sur l'écran même s'il se recharge (mise à jour, F5) :
// avant, ils n'étaient qu'en mémoire et disparaissaient sans prévenir. Gardés 12 h au plus.
const brouillonsVerrouilles = (() => {
  const CLE = 'mb_brouillons', m = new Map();
  try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem(CLE) || '{}'))) if (v && Date.now() - (v.ts || 0) < 12 * 3600000) m.set(k, v); } catch (e) {}
  const ecrire = () => { try { localStorage.setItem(CLE, JSON.stringify(Object.fromEntries(m))); } catch (e) {} };
  return { get: k => m.get(k), set: (k, v) => { m.set(k, { ...v, ts: Date.now() }); ecrire(); }, delete: k => { m.delete(k); ecrire(); } };
})();
let lastTouch = Date.now();
function touch() { lastTouch = Date.now(); }
['pointerdown', 'keydown'].forEach(ev => document.addEventListener(ev, touch, true));
// 3.7.7 (demande du gérant) : aucun compte ni aucune table ne doit rester ouvert sur un écran laissé seul.
// - Écrans de salle : TOUT compte (serveur, maître d'hôtel, caissier, responsable ; pas l'écran cuisine) est
//   déconnecté après 30 s sans toucher l'écran (le réglage peut raccourcir ce délai, jamais l'allonger ni le couper).
// - Caisse principale : un serveur est déconnecté de la même façon ; un caissier ou le responsable sort de la table
//   (retour au plan) après 30 s, sauf pendant un encaissement ou une fenêtre ouverte.
// Les articles pas encore envoyés sont gardés et rendus à la même personne quand elle rouvre la table.
const VEILLE_SEC = 30;
const VEILLE_FENETRE_SEC = 120;
function garderBrouillon() {
  if (S.cmdId && S.draft.length) brouillonsVerrouilles.set(S.etat.user.id, { table: S.cmdId, lignes: S.draft, envoi: S.envoiOperation });
}
function verifierInactivite() {
  if (!S.etat) return;
  const role = S.etat.user.role;
  const reg = +S.etat.config.deconnexionServeurSec;
  const sec = reg > 0 ? Math.min(reg, VEILLE_SEC) : VEILLE_SEC;
  const inactif = Date.now() - lastTouch >= sec * 1000;
  if (inactif && role !== 'cuisine' && !S.envoiEnCours) {
    if (!CAISSE_PRINCIPALE || role === 'serveur' || role === 'maitre') { garderBrouillon(); logout(); return; }
    // 3.13.2 (demande du gérant) : à la caisse principale aussi, un caissier ou le responsable revient à l'écran
    // du code (avant : simple retour au plan, et n'importe qui pouvait ouvrir une table sous son nom).
    // Fenêtre ouverte (ex. encaissement, compte des billets) : 2 min au lieu de 30 s.
    // 3.19.1 : écran « Réservations obligatoires » (le caissier est au téléphone avec le client, le numéro est à l'écran) : 2 min aussi.
    const fenetre = ($('#modal') && !$('#modal').hidden) || (document.getElementById('dlg') && !document.getElementById('dlg').hidden) || !!S.etat.resasAFaire;
    if (!fenetre || Date.now() - lastTouch >= VEILLE_FENETRE_SEC * 1000) { garderBrouillon(); logout(); return; }
  }
  const c = $('#clock'); if (c) c.textContent = hm(Date.now());
}
setInterval(verifierInactivite, 1000);
// 3.20.1 : l'écran de pointage ne reste jamais ouvert tout seul. Depuis 3.20.0, après une erreur (code faux, « déjà pointé »)
// il restait en mode pointage sans limite : la personne suivante qui tapait son code pour ouvrir la caisse pointait à la place
// (un départ enregistré en plein service). Sans appui pendant 30 s (60 s quand le caissier vient d'autoriser), retour à « Caisse ».
const POINTAGE_VEILLE_SEC = 30;
function verifierPointageOublie() {
  if (!S.pointage || S.ptEnCours || (S.etat && S.view !== 'login')) return;
  const sec = S.pointageAutorisation ? 60 : POINTAGE_VEILLE_SEC;
  if (Date.now() - lastTouch < sec * 1000) return;
  clearTimeout(S._pt); clearTimeout(S._autorisationTimer);
  S.pointage = false; S.pointageAutorisation = null; S.ptAvant = false; S.ptType = null; S.pointeMsg = null; pin = '';
  render();
}
setInterval(verifierPointageOublie, 1000);

// ------------------------------------------------------------ Barre du haut
function topbar() {
  let h = S.online ? '' : '<div class="offline">Connexion perdue avec la caisse principale… reconnexion en cours</div>';
  // 3.8.0 : alertes pour la caisse (sauvegarde en échec, bons/tickets non imprimés)
  const al = S.etat && S.etat.alertes;
  if (al && al.sauvegarde) h += `<div class="offline">⚠️ Sauvegarde impossible sur le disque depuis ${hm(al.sauvegarde.depuis)} : n'éteignez pas le PC et prévenez le responsable (${esc(al.sauvegarde.erreur)})</div>`;
  // 3.22.7 : historique d'un mois illisible au démarrage (repris ou non dans la sauvegarde quotidienne)
  if (al && al.archives) for (const x of al.archives) h += `<div class="offline">⚠️ L'historique des ventes de ${esc(x.mois.slice(5) + '/' + x.mois.slice(0, 4))} était illisible sur le disque : ${x.recupere ? x.recupere + ' ticket(s) repris de la sauvegarde du ' + esc(x.depuis.split('-').reverse().join('/')) : 'rien n\'a pu être repris'}. Prévenez le responsable.</div>`;
  if (al && al.resas && al.resas.length) h += `<div class="offline" style="cursor:pointer;background:#b3261e;font-size:17px;animation:clign 1s infinite alternate" onclick="A.go('resa')">🔔 ${al.resas.length === 1 ? 'Nouvelle réservation à confirmer' : al.resas.length + ' réservations à confirmer'} : ${al.resas.map(r => esc(r.nom) + ' (' + r.date.split('-').reverse().slice(0, 2).join('/') + ' ' + esc(r.heure) + ', ' + r.couverts + ' pers.)').join(' · ')} — appelez le client, touchez ici</div>`;
  if (al && al.livraisons) h += `<div class="offline" style="cursor:pointer;background:#1f3a2e" onclick="A.livraisons()">🛵 ${al.livraisons} commande(s) de livraison du site à valider — touchez ici</div>`;
  if (al && al.impressions) h += `<div class="offline" style="cursor:pointer" onclick="A.impressions()">🖨️ ${al.impressions} impression(s) n'ont pas pu sortir — touchez ici pour les réimprimer</div>`;
  return h;
}
// barre de navigation à gauche (comme les caisses pro : plus de hauteur pour travailler)
const ICO = {
  tables: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></svg>',
  caisse: '<svg viewBox="0 0 24 24"><rect x="3" y="10" width="18" height="10" rx="2"/><path d="M7 10V5h10v5M7 15h4"/></svg>',
  kds: '<svg viewBox="0 0 24 24"><path d="M4 18h16M6 18c0-4 2.7-7 6-7s6 3 6 7M12 11V8M10 6h4"/></svg>',
  admin: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  resa: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h3"/></svg>',
  codes: '<svg viewBox="0 0 24 24"><circle cx="8" cy="14" r="4"/><path d="M11 11l9-9M17 5l3 3M15 7l2 2"/></svg>',
  out: '<svg viewBox="0 0 24 24"><path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/></svg>',
};
function rail() {
  const u = S.etat.user, v = S.view;
  const it = (k, lab, on, fn) => `<button class="ri ${on ? 'on' : ''}" onclick="${fn}">${ICO[k]}<span>${lab}</span></button>`;
  const ini = u.nom.split(/\s+/).map(x => x[0]).join('').slice(0, 2).toUpperCase();
  return `<nav class="rail"><img src="logo.png" alt="La Maison Blanche">
    ${u.role !== 'cuisine' ? it('tables', 'Salle', v === 'tables' || v === 'commande', "A.go('tables')") : ''}
    ${u.role !== 'cuisine' ? it('resa', 'Résa' + ((S.etat.reservations || []).length ? ` <i class="rbadge${(S.etat.reservations || []).some(r => r.statut === 'a_confirmer') ? ' warn' : ''}">${S.etat.reservations.length}</i>` : ''), v === 'resa', "A.go('resa')") : ''}
    ${peut('caissier') ? it('caisse', 'Caisse', v === 'caisse', "A.go('caisse')") : ''}
    ${u.role === 'cuisine' || peut('caissier') ? it('kds', 'Ruptures', false, "A.ruptures('tous')") : ''}
    ${peut('admin') ? it('admin', 'Gestion', v === 'admin', "A.go('admin')") : ''}
    ${u.gereCodes && !peut('admin') ? it('codes', 'Codes', v === 'codes', "A.go('codes')") : ''}
    <div class="rme"><div class="av">${esc(ini)}</div><b>${esc(u.nom)}</b><small>${ROLE[u.role]}</small><span class="clock" id="clock">${hm(Date.now())}</span></div>
    ${it('out', 'Sortir', false, 'A.logout()')}</nav>`;
}

// ------------------------------------------------------------ Plans de salle
function cmdsSalle(id) { return S.etat.commandes.filter(c => c.salle === id); }
function totalCmd(c) { return c.lignes.reduce((s, l) => s + (l.annule || l.offert || l.paye ? 0 : l.qte * l.prix), 0); }
const enAttente = c => c.lignes.filter(l => !l.annule && !l.paye && !l.lance && l.suite > (c.suite || 0));
const dureeTxt = ts => { const m = Math.round((Date.now() - ts) / 60000); return m < 60 ? m + ' min' : Math.floor(m / 60) + 'h' + String(m % 60).padStart(2, '0'); };

function planHtml(salle, edit) {
  const cmds = edit ? [] : cmdsSalle(salle.id);
  const g = salle.grille;
  const bg = g ? `background-size:${(200 / g[0]).toFixed(3)}% ${(200 / g[1]).toFixed(3)}%;` : '';
  const tables = salle.tables.map((t, i) => {
    const c = cmds.find(k => k.table === t.n);
    const patron = t.n === String(S.etat.config.tablePatron) ? ' patron' : '';
    let cls = 'ptab' + patron, inner = `<span class="pn">${esc(t.n)}</span>`;
    if (c) {
      cls += ' occ' + (c.additionTs ? ' add' : '') + (c.serveurId === S.etat.user.id ? ' mine' : '');
      const sv = (S.etat.users.find(u => u.id === c.serveurId) || {}).nom || '';
      inner += `<span class="pm">${fmt(totalCmd(c))}</span><span class="pd">${dureeTxt(c.ouverte)}${sv ? ' · ' + esc(sv.split(' ')[0].slice(0, 7)) : ''}</span>`;
      if (S.etat.prets.some(p => p.cmdId === c.id)) { cls += ' ring'; inner += '<span class="pb">🔔</span>'; }
      else if (enAttente(c).length) inner += `<span class="pw" title="Suite en attente">⏸</span>`;
    }
    if (!c && !edit) {
      const rs = resaBloquante(salle.id, t.n);
      if (rs) { cls += ' resv bientot'; inner += `<span class="pr">${rs.heure.replace(':', 'h')}</span><span class="pd">${esc(rs.nom.split(' ')[0].slice(0, 9))} · ${rs.couverts}p</span>`; }
    }
    if (edit && adm.selT === i) cls += ' sel';
    const act = edit ? `data-t="${i}"` : (c ? `onclick="A.voir('${c.id}')"` : `onclick="A.ouvrir('${jsq(t.n)}')"`);
    return `<button class="${cls}" ${act} style="left:${t.x}%;top:${t.y}%">${inner}</button>`;
  }).join('');
  const deco = (salle.deco || []).map((d, i) => `<div class="deco d-${d.type}${edit && adm.selD === i ? ' sel' : ''}" ${edit ? `data-d="${i}"` : ''} style="left:${d.x}%;top:${d.y}%"></div>`).join('');
  return `<div class="planwrap"><div class="plan f-${salle.fond || 'creme'}${edit ? ' edit' : ''}" data-ratio="${salle.ratio || 1.6}" style="--t:${salle.taille || 7};${bg}">${deco}${tables}</div></div>`;
}
function fitPlans() {
  document.querySelectorAll('.plan').forEach(p => {
    const w = p.parentElement, R = +p.dataset.ratio || 1.6;
    const W = Math.min(w.clientWidth - 40, (w.clientHeight - 40) * R);
    p.style.width = W + 'px'; p.style.height = (W / R) + 'px';
  });
}
window.addEventListener('resize', fitPlans);

function viewTables() {
  const cfg = S.etat.config;
  if (S.salle !== 'emporter' && !cfg.salles.find(s => s.id === S.salle)) S.salle = cfg.salles[0].id;
  const salle = cfg.salles.find(s => s.id === S.salle);
  const emp = S.etat.commandes.filter(c => c.salle === 'emporter' || c.salle === 'comptoir').sort((a, b) => (a.retrait || a.ouverte) - (b.retrait || b.ouverte));
  const tabs = cfg.salles.map(s => { const n = cmdsSalle(s.id).length; return `<button class="tab ${s.id === S.salle ? 'on' : ''}" onclick="A.salle('${s.id}')">${esc(s.nom)}${n ? `<span class="n">${n}</span>` : ''}</button>`; }).join('')
    + `<button class="tab ${S.salle === 'emporter' ? 'on' : ''}" onclick="A.salle('emporter')">🥡 À emporter${emp.length ? `<span class="n">${emp.length}</span>` : ''}</button>`;
  let body;
  if (S.salle === 'emporter') {
    body = `<div class="main"><div class="row" style="margin-bottom:14px"><button class="btn dark big" onclick="A.nouvelEmporter()">+ Nouvelle commande à emporter</button>${peut('caissier') ? '<button class="btn big" onclick="A.comptoir()">+ Vente rapide au comptoir</button>' : ''}</div>
      <div class="emps">${emp.map(c => {
        const pret = S.etat.prets.some(p => p.cmdId === c.id); const retard = c.retrait && c.retrait < Date.now(); return `<button class="empc ${pret ? 'pret' : ''} ${retard ? 'retard' : ''}" onclick="A.voir('${c.id}')">
        <div class="et"><b>${c.salle === 'comptoir' ? 'Comptoir' : esc(c.table)}</b>${pret ? '<span>🔔 prêt</span>' : ''}</div>
        <div class="en">${c.salle === 'emporter' ? esc((c.client && c.client.nom) || 'Client') : 'Vente rapide'}${c.client && c.client.tel ? ' · ' + esc(c.client.tel) : ''}</div>
        <div class="er">${c.salle === 'emporter' ? 'Retrait ' + (c.retrait ? hm(c.retrait) : 'dès que possible') : 'depuis ' + hm(c.ouverte)}</div>
        <div class="em num">${da(totalCmd(c))}</div></button>`; }).join('') || '<p class="muted">Aucune commande à emporter en cours.</p>'}</div></div>`;
  } else body = planHtml(salle);
  const occ = S.salle === 'emporter' ? emp.length : cmdsSalle(S.salle).length;
  const enCours = S.etat.commandes.reduce((a, c) => a + totalCmd(c), 0);
  const mes = S.etat.commandes.filter(c => c.serveurId === S.etat.user.id).length;
  return topbar() + `<div class="tbar"><div class="tabs">${tabs}</div>
    ${S.salle === 'emporter' ? '' : `<div class="legend"><span><i class="l-libre"></i>Libre</span><span><i class="l-occ"></i>Occupée</span><span><i class="l-add"></i>Addition</span><span><i class="l-mine"></i>Votre table</span><span><i class="l-resv"></i>Réservée</span><span>🔔 Prêt</span><span>⏸ Suite à réclamer</span></div>`}
    <div class="sum"><div><b>${occ}</b><small>tables ici</small></div><div><b>${S.etat.commandes.length}</b><small>en cours</small></div>${mes ? `<div><b>${mes}</b><small>à moi</small></div>` : ''}${peut('caissier') ? `<div><b class="num">${fmt(enCours)}</b><small>DA à encaisser</small></div>` : ''}</div></div>${body}`;
}

// ------------------------------------------------------------ Commande (écran type FrontCash)
function cmd() { return S.etat.commandes.find(c => c.id === S.cmdId); }
const prod = id => S.etat.produits.find(x => x.id === id) || {};
const catDe = p => S.etat.categories.find(k => k.id === p.cat) || {};
const optsDe = d => (d.opts || []).map(o => { const g = S.etat.options.find(x => x.id === o.g); const ch = g && g.choix[o.i]; return ch ? { g: o.g, nom: ch.nom, prix: ch.prix } : null; }).filter(Boolean);
const estLibre = p => !!p && (p.id === 'gateau-anniv' || !!p.prixLibre);
const prixDraft = d => (estLibre(prod(d.pid)) ? (+d.prix || 0) : (prod(d.pid).prix || 0)) + optsDe(d).reduce((s, o) => s + o.prix, 0);
// 3.23.1 : suite propre à l'article (champ facultatif `suite`), sinon celle de son groupe
const suiteProd = p => (p && Number.isInteger(p.suite) ? p.suite : (catDe(p).suite || 0));
const suiteDraft = d => d.suite != null ? d.suite : suiteProd(prod(d.pid));
const optsTxt = os => os.length ? `<small class="o">${os.map(o => (o.g === 'supplements' ? 'Supplément ' : '') + esc(o.nom) + (o.prix ? ' +' + fmt(o.prix) + ' DA' : '')).join(' · ')}</small>` : '';
const titreCmd = c => c.salle === 'emporter' ? 'À emporter ' + c.table : c.salle === 'comptoir' ? 'Comptoir' : 'Table ' + c.table;
function universListe() { const u = []; for (const k of S.etat.categories) { const x = k.univers || 'La carte'; if (!u.includes(x)) u.push(x); } return u; }
const SUITE_NOM = s => s === 0 ? 'Direct' : SUITES[s];

// ------------------------------------------------------------ Prise de commande
function viewCommande() {
  const c = cmd();
  if (!c) { S.view = 'tables'; return viewTables(); }
  const caisse = peut('caissier');
  const univs = universListe();
  const top = (S.etat.top || []).filter(id => S.etat.produits.some(p => p.id === id && p.actif));
  if (!S.univ || (S.univ !== '★' && !univs.includes(S.univ)) || (S.univ === '★' && !top.length)) S.univ = top.length ? '★' : univs[0];
  const qd = {}; S.draft.forEach(d => (qd[d.pid] = (qd[d.pid] || 0) + d.qte));
  const tile = p => `<button class="pt ${p.stock === 0 ? 'ep' : ''} ${qd[p.id] ? 'has' : ''}" data-pid="${p.id}" style="--c:${catDe(p).couleur || '#eee'}">
      <span class="pn">${esc(p.nom)}</span><span class="pp num">${p.stock === 0 ? 'ÉPUISÉ' : estLibre(p) ? 'Prix libre' : fmt(p.prix)}</span>
      ${qd[p.id] ? `<span class="q">${qd[p.id]}</span>` : ''}${p.stock > 0 ? `<span class="st">reste ${p.stock}</span>` : ''}${(p.options || []).length ? '<span class="op" title="Options">⚙</span>' : ''}</button>`;
  const q = S.search.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  let cat;
  if (q) {
    const r = S.etat.produits.filter(p => p.actif && p.nom.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q));
    cat = `<section><h4>Résultats pour « ${esc(S.search)} »</h4><div class="pg">${r.map(tile).join('') || '<p class="muted">Aucun article.</p>'}</div></section>`;
  } else if (S.univ === '★') {
    cat = `<section><h4 style="--c:#e9c46a">★ Les plus vendus (30 derniers jours)</h4><div class="pg">${top.map(prod).map(tile).join('')}</div></section>`;
  } else {
    const cats = S.etat.categories.filter(k => (k.univers || 'La carte') === S.univ);
    cat = (cats.length > 1 ? `<div class="jump">${cats.map(k => `<button style="--c:${k.couleur}" onclick="A.saut('${k.id}')">${esc(k.nom)}</button>`).join('')}</div>` : '')
      + cats.map(k => { const ps = S.etat.produits.filter(p => p.actif && p.cat === k.id); return ps.length ? `<section id="sec-${k.id}"><h4 style="--c:${k.couleur}">${esc(k.nom)}</h4><div class="pg">${ps.map(tile).join('')}</div></section>` : ''; }).join('');
  }

  // ---- ticket, rangé par suite (direct, entrées, plats, desserts)
  const items = c.lignes.map(l => ({ s: l.suite || 0, sent: true, l })).concat(S.draft.map((d, i) => ({ s: suiteDraft(d), sent: false, d, i })));
  const suites = [...new Set(items.map(x => x.s))].sort((a, b) => a - b);
  const ligneS = l => `<div class="tl s ${l.annule ? 'cancel' : ''} ${l.paye ? 'paid' : ''} ${l.offert ? 'off' : ''}" onclick="A.ligneEnvoyee('${l.id}')">
      <span class="tq">${l.qte}</span><span class="tn">${esc(l.nom)}${l.emporter && c.salle !== 'emporter' ? ' <span class="emp">🥡</span>' : ''}${optsTxt(l.opts || [])}${l.note ? `<small class="n">${esc(l.note)}</small>` : ''}${l.annule ? `<small class="n">Annulé : ${esc(l.annule.motif)}</small>` : ''}${l.paye ? `<small class="ok">Payé · ticket ${l.paye}</small>` : ''}</span>
      <span class="tp num">${l.offert ? 'offert' : fmt(l.qte * l.prix)}</span><span class="tok">✓</span></div>`;
  const ligneD = (d, i) => { const p = prod(d.pid); return `<div class="tl d ${S.flash === i ? 'flash' : ''}">
      <button class="qb" onclick="A.dqte(${i},-1)">−</button><span class="tq">${d.qte}</span><button class="qb" onclick="A.dqte(${i},1)">+</button>
      <span class="tn" onclick="A.feuille(${i})">${esc(p.nom)}${d.emporter && c.salle !== 'emporter' ? ' <span class="emp">🥡</span>' : ''}${optsTxt(optsDe(d))}${d.note ? `<small class="n">${esc(d.note)}</small>` : ''}</span><button class="qb edb" onclick="A.feuille(${i})" title="Cuisson, commentaire, à emporter, suite">✎</button>
      <span class="tp num">${fmt(d.qte * prixDraft(d))}</span></div>`; };
  const att = enAttente(c);
  const blocs = suites.map(s => {
    const xs = items.filter(x => x.s === s);
    const attente = s > (c.suite || 0) && s > 0 && xs.some(x => x.sent && !x.l.annule && !x.l.paye && !x.l.lance);
    return `${suites.length > 1 || attente ? `<div class="ts ${attente ? 'att' : ''}">${SUITE_NOM(s)}${attente ? ' · en attente' : ''}</div>` : ''}${xs.map(x => x.sent ? ligneS(x.l) : ligneD(x.d, x.i)).join('')}`;
  }).join('');
  const totDraft = S.draft.reduce((s, d) => s + d.qte * prixDraft(d), 0);
  const total = totalCmd(c) + totDraft;
  const nbDraft = S.draft.reduce((s, d) => s + d.qte, 0);
  const aPayer = c.lignes.some(l => !l.annule && !l.paye) || S.draft.length;
  const serv = (S.etat.users.find(u => u.id === c.serveurId) || {}).nom || '';
  const salleNom = c.salle === 'comptoir' ? 'Comptoir' : c.salle === 'emporter' ? 'À emporter' : (S.etat.config.salles.find(s => s.id === c.salle) || {}).nom;
  const prochaine = att.length ? SUITES[Math.min(...att.map(l => l.suite))] : '';
  const prets = S.etat.prets.filter(p => p.cmdId === c.id);

  return topbar() + `<div class="oc">
    <div class="tk">
      <div class="tk-h">
        <button class="back" onclick="A.go('tables')">←</button>
        <div class="grow"><div class="tk-t">${esc(titreCmd(c))}</div>
          <div class="tk-s">${c.salle === 'emporter' ? '' : esc(salleNom) + ' · '}<button class="lk" onclick="A.couverts()">${c.couverts} couv.</button> · ${esc(serv)} · ${hm(c.ouverte)}</div></div>
        <button class="ib ${c.note ? 'on' : ''}" onclick="A.noteCmd()" title="Note pour toute la commande">💬</button>
        <button class="ib" onclick="A.menuCmd()" title="Plus d'actions">⋯</button>
      </div>
      ${c.salle === 'emporter' ? `<div class="tk-b emp" onclick="A.infosEmporter()">🥡 <b>${esc((c.client && c.client.nom) || 'Client')}</b>${c.client && c.client.tel ? ' · ' + esc(c.client.tel) : ''} · retrait ${c.retrait ? hm(c.retrait) : 'dès que possible'} <span class="lk">modifier</span></div>
        <div class="tk-b emp"><button class="btn sm dark" style="width:100%" onclick="A.transfert()">🍽 Passer sur une table (le client mange sur place)</button></div>` : ''}
      ${c.note ? `<div class="tk-b note" onclick="A.noteCmd()">💬 ${esc(c.note)}</div>` : ''}
      ${prets.length ? `<div class="tk-b pret">🔔 Prêt : ${prets.map(p => esc(p.lignes.join(', '))).join(' — ')}<button class="btn sm ok" onclick="A.servi()">Servi</button></div>` : ''}
      ${att.length ? `<div class="tk-b wait">⏸ ${prochaine} en attente<button class="btn sm blue" onclick="A.reclamer()">Réclamer ${prochaine.toLowerCase()}</button></div>` : ''}
      <div class="tk-l">${blocs || '<div class="vide">Touchez les plats à droite pour les ajouter.<br><small>Appui long sur un plat = commentaire, à emporter, suite…</small></div>'}</div>
      <div class="tk-f">
        <div class="tk-tot"><span>Total</span><b class="num">${fmt(total)} <small>DA</small></b></div>
        <div class="tk-a${caisse ? ' tk-a3' : ''}">
          <button class="b-env" onclick="A.envoyer()" ${S.draft.length ? '' : 'disabled'}>Envoyer${nbDraft ? ' <span>' + nbDraft + '</span>' : ''}</button>
          ${caisse ? `<button class="b-add" onclick="A.addition()" ${c.lignes.some(l => !l.annule && !l.paye) ? '' : 'disabled'}>🧾 Addition</button><button class="b-cash" onclick="A.payer()" ${aPayer ? '' : 'disabled'}>Encaisser</button>` : `<button class="b-add" onclick="A.addition()" ${c.lignes.some(l => !l.annule && !l.paye) ? '' : 'disabled'}>🧾 Addition</button>`}
        </div>
      </div>
    </div>
    <div class="ca">
      <div class="ca-h"><div class="srch"><input placeholder="🔍 Rechercher un plat…" value="${esc(S.search)}" oninput="A.search(this.value)" id="srch">${S.search ? '<button onclick="A.search(\'\')">✕</button>' : ''}</div></div>
      <div class="uv">${top.length ? `<button class="${S.univ === '★' && !q ? 'on' : ''}" onclick="A.univ('★')">★ Top</button>` : ''}${univs.map(u => `<button class="${S.univ === u && !q ? 'on' : ''}" onclick="A.univ('${jsq(u)}')">${esc(u)}</button>`).join('')}</div>
      <div class="cat" id="cat">${cat}</div>
    </div>
  </div>`;
}

// ---- appui court = ajouter, appui long = ajouter avec commentaire / options
let lp = null;
document.addEventListener('pointerdown', e => {
  const t = e.target.closest('.pt[data-pid]'); if (!t || S.view !== 'commande') return;
  lp = { pid: t.dataset.pid, fired: false, x: e.clientX, y: e.clientY, tm: setTimeout(() => { lp.fired = true; A.add(lp.pid, true); }, 480) };
});
document.addEventListener('pointermove', e => { if (lp && Math.abs(e.clientX - lp.x) + Math.abs(e.clientY - lp.y) > 12) { clearTimeout(lp.tm); lp.cancel = true; } });
document.addEventListener('pointerup', e => {
  if (!lp) return; clearTimeout(lp.tm);
  const t = e.target.closest('.pt[data-pid]');
  if (!lp.fired && !lp.cancel && t && t.dataset.pid === lp.pid) A.add(lp.pid);
  lp = null;
});
document.addEventListener('contextmenu', e => { if (e.target.closest('.pt')) e.preventDefault(); });

// ------------------------------------------------------------ Réservations
const minR = h => +h.slice(0, 2) * 60 + +h.slice(3, 5);
// une table réservée est bloquée de 30 min avant l'heure prévue jusqu'à 1 h après (si les clients ne sont pas arrivés)
function resaBloquante(salleId, table) {
  const mn = new Date().getHours() * 60 + new Date().getMinutes();
  return (S.etat.reservations || []).filter(r => r.salle === salleId && r.table === table && r.statut === 'prevue' && mn >= minR(r.heure) - 30 && mn <= minR(r.heure) + 60).sort((a, b) => a.heure.localeCompare(b.heure))[0];
}
const plusJours = (date, n) => { const d = new Date(date + 'T12:00'); d.setDate(d.getDate() + n); return ymd(d); };
const jourLong = date => { const auj = ymd(new Date()); const t = new Date(date + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }); return date === auj ? 'Aujourd’hui · ' + t : date === plusJours(auj, 1) ? 'Demain · ' + t : t.charAt(0).toUpperCase() + t.slice(1); };
const STATUT_R = { a_confirmer: ['Demande — à confirmer', 'warn'], prevue: ['Confirmée', 'ok'], arrivee: ['Arrivée', 'navy'], annulee: ['Annulée', 'bad'], absent: ['Pas venu', 'bad'] };
async function loadResa() {
  S.resaDate = S.resaDate || ymd(new Date());
  const r = await api('/api/reservations?du=' + S.resaDate + '&au=' + S.resaDate).catch(() => null);
  const a = await api('/api/reservations?du=' + ymd(new Date()) + '&au=' + plusJours(ymd(new Date()), 60)).catch(() => null);
  if (r) { S.resa = { ...r, date: S.resaDate }; S.resaConfirmer = a ? a.reservations.filter(x => x.statut === 'a_confirmer') : []; }
}
function viewResa() {
  const R = S.resa;
  if (!R) return '<div class="main">Chargement…</div>';
  const cais = peut('maitre'), auj = ymd(new Date());
  const actives = R.reservations.filter(r => r.statut !== 'annulee' && r.statut !== 'absent');
  const pers = actives.reduce((a, r) => a + r.couverts, 0);
  const salleN = id => (S.etat.config.salles.find(x => x.id === id) || {}).nom || '';
  const ligne = r => { const [st, cl] = STATUT_R[r.statut] || ['', '']; return `<div class="rv ${r.statut}">
    <div class="rv-h">${r.heure.replace(':', 'h')}</div>
    <div class="rv-i"><b>${esc(r.nom)}</b> <span class="rv-p">${r.couverts} pers.</span>${(r.sources || [r.source]).map(x => x === 'site' ? ' <span class="pill">🌐 site</span>' : x === 'whatsapp' ? ' <span class="pill">💬 WhatsApp</span>' : '').join('')} <span class="pill ${cl}">${st}</span>
      <div class="muted">${r.tel ? '📞 ' + esc(r.tel) + ' · ' : ''}${r.salle ? esc(salleN(r.salle)) + (r.table ? ' · table ' + esc(r.table) : '') : 'salle à choisir'}${r.date !== S.resaDate ? ' · ' + esc(jourLong(r.date)) : ''}</div>
      ${r.note ? `<div class="rv-n">💬 ${esc(r.note)}</div>` : ''}<div class="rv-par">Prise par ${esc(r.par || '')}</div></div>
    <div class="rv-a">${r.statut === 'a_confirmer' && cais ? `<button class="btn ok" onclick="A.resaForm('${r.id}',1)">Confirmer</button>` : ''}
      ${r.statut === 'prevue' ? `<button class="btn dark" onclick="A.resaSt('${r.id}','arrivee')">Arrivé</button>` : ''}
      ${cais && ['prevue', 'a_confirmer'].includes(r.statut) ? `<button class="btn" onclick="A.resaForm('${r.id}')">Modifier</button><button class="btn" onclick="A.resaSt('${r.id}','annulee')">Annuler</button>${r.statut === 'prevue' && r.date <= auj ? `<button class="btn ghost" onclick="A.resaSt('${r.id}','absent')">Pas venu</button>` : ''}` : ''}
      ${cais && ['annulee', 'absent', 'arrivee'].includes(r.statut) ? `<button class="btn ghost" onclick="A.resaSt('${r.id}','prevue')">Remettre</button>` : ''}</div></div>`; };
  const conf = (S.resaConfirmer || []).filter(r => r.date !== S.resaDate);
  return topbar() + `<div class="tbar"><div class="tabs"><button class="tab" onclick="A.resaJour(-1)">‹</button>
      <button class="tab ${S.resaDate === auj ? 'on' : ''}" onclick="A.resaJour(0)">Aujourd’hui</button><button class="tab ${S.resaDate === plusJours(auj, 1) ? 'on' : ''}" onclick="A.resaJour(1,1)">Demain</button>
      <button class="tab" onclick="A.resaJour(1)">›</button><input type="date" class="rdate" value="${S.resaDate}" onchange="A.resaDate(this.value)"></div>
      ${cais ? '<button class="btn dark big" onclick="A.resaForm()">+ Nouvelle réservation</button>' : ''}</div>
    <div class="main"><h2 class="rv-t">${esc(jourLong(S.resaDate))} <span class="muted">· ${actives.length} réservation${actives.length > 1 ? 's' : ''} · ${pers} pers.</span></h2>
      ${conf.length ? `<div class="rv-conf"><h3>🌐 Demandes du site à confirmer (autres jours)</h3>${conf.map(ligne).join('')}</div>` : ''}
      ${R.reservations.map(ligne).join('') || '<p class="muted">Aucune réservation ce jour-là.</p>'}
      <p class="muted rv-site">${R.mail ? `Réservations du site : ${R.site.erreur ? '⚠ ' + esc(R.site.erreur) : R.site.dernier ? 'lues à ' + hm(R.site.dernier) : 'pas encore lues'} ${cais ? '<button class="btn sm" onclick="A.resaSite()">Lire maintenant</button>' : ''}` : 'Mail non réglé (Gestion → Réglages) : pas de notification et pas de lecture des réservations du site.'}</p></div>`;
}
// ---- petit clavier à l'écran (écrans tactiles sans clavier)
// remplacé en 3.6.3 par le clavier global (en bas de l'écran, s'ouvre seul sur chaque champ)
function clavier() { return ''; }

// ------------------------------------------------------------ Écran cuisine
async function loadKds() { const r = await api('/api/kds?poste=tous').catch(() => null); if (!r) return; const nv = r.bons.filter(b => b.etat === 'a_faire' && S._kdsIds && !S._kdsIds.has(b.id) && (S.kdsPoste === 'tous' || !S.kdsPoste || b.poste === S.kdsPoste)); if (nv.length) bip(nv.some(b => b.type === 'annulation') ? 3 : 1); S._kdsIds = new Set(r.bons.map(b => b.id)); S.kds = r; }
function viewKds() {
  const K = S.kds;
  if (!K) return topbar() + '<div class="main">Chargement…</div>';
  S.kdsPoste = S.kdsPoste || localStorage.getItem('mb_kds') || 'tous';
  const postes = Object.entries(S.etat.config.imprimantes).filter(([k]) => k !== 'ticket');
  const bons = K.bons.filter(b => S.kdsPoste === 'tous' || b.poste === S.kdsPoste);
  const nomP = k => (S.etat.config.imprimantes[k] || {}).nom || k;
  const card = b => {
    const m = Math.floor((Date.now() - b.ts) / 60000);
    const lvl = b.etat === 'attente' ? 'att' : b.etat === 'pret' ? 'ok' : m >= 20 ? 'r' : m >= 10 ? 'o' : 'v';
    return `<div class="kc k-${lvl} t-${b.type}">
      <div class="kh"><b>${b.type === 'message' ? '✉ ' : b.type === 'annulation' ? '✕ ' : ''}${b.emporter ? '🥡 ' + esc(b.table) + (b.client && b.client.nom ? ' ' + esc(b.client.nom) : '') : 'Table ' + esc(b.table)}</b><span class="kt">${b.etat === 'pret' ? 'prêt ' + hm(b.pretTs) : m + ' min'}</span></div>
      <div class="ks">${esc(b.salle)} · ${esc(b.serveur)}${b.couverts ? ' · ' + b.couverts + ' couv.' : ''}${S.kdsPoste === 'tous' ? ' · ' + esc(nomP(b.poste)) : ''}</div>
      ${b.type === 'commande' && b.suite ? `<div class="ksu">${b.reclame ? 'RÉCLAMÉ · ' : ''}${SUITES[b.suite]}${b.etat === 'attente' ? ' · attendre la réclame' : ''}</div>` : ''}
      ${b.type === 'annulation' ? '<div class="ksu bad">ANNULATION</div>' : ''}
      ${b.emporter ? `<div class="ksu emp">À EMPORTER · retrait ${b.retrait ? hm(b.retrait) : 'dès que possible'}</div>` : ''}
      ${b.note ? `<div class="knote">💬 ${esc(b.note)}</div>` : ''}
      <ul>${b.lignes.map(l => `<li><b>${l.qte}</b> ${esc(l.nom)}${(l.opts || []).map(o => `<i>+ ${esc(o)}</i>`).join('')}${l.emporter && !b.emporter ? '<i class="emp">🥡 à emporter</i>' : ''}${l.note ? `<em>${esc(l.note)}</em>` : ''}</li>`).join('')}</ul>
      ${b.etat === 'a_faire' ? `<button class="kbtn" onclick="A.kPret('${b.id}')">${b.type === 'commande' ? 'PRÊT' : 'VU'}</button>` : b.etat === 'pret' ? `<button class="kbtn ghost" onclick="A.kRappel('${b.id}')">Rappeler</button>` : ''}
    </div>`;
  };
  const afaire = bons.filter(b => b.etat === 'a_faire').sort((a, b) => a.ts - b.ts);
  const attente = bons.filter(b => b.etat === 'attente').sort((a, b) => a.ts - b.ts);
  const prets = bons.filter(b => b.etat === 'pret').sort((a, b) => b.pretTs - a.pretTs);
  return topbar() + `<div class="tbar"><div class="tabs">${[['tous', 'Tous les postes'], ...postes.map(([k, p]) => [k, p.nom])].map(([k, n]) => `<button class="tab ${S.kdsPoste === k ? 'on' : ''}" onclick="A.kPoste('${k}')">${esc(n)}<span class="n">${K.bons.filter(b => b.etat === 'a_faire' && (k === 'tous' || b.poste === k)).length || ''}</span></button>`).join('')}</div>
    <div class="legend"><button class="btn sm" onclick="A.ruptures(S.kdsPoste)">Ruptures / épuisés</button></div></div>
    <div class="kds">${afaire.map(card).join('') || '<p class="muted kvide">Aucun bon en cours 👍</p>'}
      ${attente.length ? `<div class="ksep">En attente de réclame</div>${attente.map(card).join('')}` : ''}
      ${prets.length ? `<div class="ksep">Prêts (20 dernières minutes)</div>${prets.map(card).join('')}` : ''}</div>`;
}
function rupturesListe(poste) {
  const list = S.etat.produits.filter(p => p.actif && (!poste || poste === 'tous' || (catDe(p).poste === poste)));
  const groupes = S.etat.categories.filter(c => list.some(p => p.cat === c.id));
  return `<div class="rup">${groupes.map(g => `<h4>${esc(g.nom)}</h4>${list.filter(p => p.cat === g.id).map(p => `<div class="rr ${p.stock === 0 ? 'ep' : ''}"><span class="grow">${esc(p.nom)}</span>
      <span class="pill ${p.stock === 0 ? 'bad' : p.stock > 0 ? 'warn' : 'ok'}">${p.stock === 0 ? 'épuisé' : p.stock > 0 ? 'reste ' + p.stock : 'disponible'}</span>
      <input type="number" min="0" inputmode="numeric" placeholder="qté" id="st_${p.id}" style="width:70px"><button class="btn sm" onclick="A.stk('${p.id}',$('#st_${p.id}').value)">OK</button>
      ${p.stock === 0 ? `<button class="btn sm ok" onclick="A.stk('${p.id}',null)">Disponible</button>` : `<button class="btn sm bad" onclick="A.stk('${p.id}',0)">Épuisé</button>`}${p.stock > 0 ? `<button class="btn sm ghost" onclick="A.stk('${p.id}',null)">Illimité</button>` : ''}</div>`).join('')}`).join('')}</div>`;
}
function rupturesModal(poste) {
  modal(mh('Ruptures et quantités restantes') + `<p class="muted">« Épuisé » bloque l’article pour les serveurs. Une quantité (ex. 5) se décompte toute seule à chaque commande.</p>
    ${rupturesListe(poste)}`, true);
  S._rupPoste = poste;
}
// 3.9.0 : écran obligatoire pour le premier caissier de la journée
function viewRupturesJour() {
  const ep = S.etat.produits.filter(p => p.actif && p.stock === 0).length, lim = S.etat.produits.filter(p => p.actif && p.stock > 0).length;
  return `<div class="main"><div class="panel"><h3>⛔ Ruptures du jour — obligatoire</h3>
    <p>Bonjour ${esc(S.etat.user.nom)}. Avant de commencer, indiquez les plats et boissons épuisés aujourd’hui, ou leur quantité restante.</p>
    <p class="muted">Actuellement : ${ep} épuisé(s), ${lim} en quantité limitée. Vérifiez aussi ceux marqués hier : remettez « Disponible » s’ils sont revenus.</p>
    <div style="display:flex;gap:10px;margin:12px 0"><button class="btn dark" onclick="A.rupValider()">✓ J’ai vérifié, valider les ruptures du jour</button><button class="btn ghost" onclick="A.logout()">Se déconnecter</button></div>
    ${rupturesListe('tous')}
    <div style="margin-top:14px"><button class="btn dark" onclick="A.rupValider()">✓ J’ai vérifié, valider les ruptures du jour</button></div></div></div>`;
}
// 3.18.0 : réservations obligatoires (plein écran) : appel de chaque réservation du jour à l'ouverture,
// et toute réservation du site « à confirmer » bloque la caisse jusqu'à confirmation ou annulation.
function viewResasObligatoires() {
  const R = S.etat.resasControle || { jour: [], aConfirmer: [] };
  const auj = R.aujourdhui;
  const carte = (r, site) => {
    const fait = r.appel && r.appel.date === auj;
    const res = fait ? (r.appel.resultat === 'confirme' ? '<span class="pill ok">✓ confirmée par ' + esc(r.appel.par) + '</span>' : '<span class="pill warn">pas de réponse (' + hm(r.appel.ts) + ')</span>') : '<span class="pill bad">à appeler</span>';
    return `<div class="panel" style="margin:8px 0"><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
      <b style="font-size:18px">${esc(r.heure)} · ${esc(r.nom)}</b><span class="pill">${r.couverts} pers.</span>${r.date !== auj ? `<span class="pill">${esc(r.date.split('-').reverse().join('/'))}</span>` : ''}${site || r.statut === 'a_confirmer' ? '<span class="pill warn">site · à confirmer</span>' : ''}${res}</div>
      <div style="font-size:20px;margin:6px 0">📞 <b>${esc(r.tel || 'pas de numéro')}</b></div>
      ${r.note ? `<div class="muted">${esc(r.note)}</div>` : ''}
      <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><button class="btn ok" onclick="A.resaAppel('${r.id}','confirme')">✓ Appelé : confirmé</button>
        <button class="btn" onclick="A.resaAppel('${r.id}','pas_de_reponse')">Pas de réponse (rappeler)</button>
        <button class="btn bad" onclick="A.resaAnnulerObl('${r.id}')">✗ Annulée</button></div></div>`;
  };
  const ids = new Set(R.aConfirmer.map(r => r.id));
  return `<div class="main"><div class="panel"><h3>📞 Réservations — obligatoire</h3>
    ${R.aConfirmer.length ? `<p><b>${R.aConfirmer.length} réservation(s) du site à confirmer.</b> Appelez le client, puis confirmez ou annulez. La caisse reste bloquée tant que ce n’est pas fait (« pas de réponse » : la caisse se rebloque dans 30 min pour rappeler).</p>${R.aConfirmer.map(r => carte(r, true)).join('')}` : ''}
    ${R.jour.length ? `<p style="margin-top:14px">Réservations d’aujourd’hui : appelez chaque client pour confirmer, puis validez.</p>${R.jour.filter(r => !ids.has(r.id)).map(r => carte(r)).join('')}
      <div style="margin-top:14px"><button class="btn dark" onclick="A.resaValiderJour()">✓ Toutes les réservations du jour sont vérifiées</button></div>` : ''}
    <div style="margin-top:14px"><button class="btn ghost" onclick="A.logout()">Se déconnecter</button></div></div></div>`;
}
// ------------------------------------------------------------ Caisse
async function loadCaisse() { S.caisse = await api('/api/caisse').catch(() => S.caisse); }
function viewCaisse() {
  const C = S.caisse;
  if (!C) return topbar() + '<div class="main">Chargement…</div>';
  const r = C.resume;
  const ouvertes = S.etat.commandes;
  return topbar() + `<div class="main">
    ${r ? `<div class="muted" style="margin-bottom:10px">Journée n° ${r.jour.n} ouverte le ${new Date(r.jour.ouvert).toLocaleDateString('fr-FR')} à ${hm(r.jour.ouvert)}</div>
    <div class="cards">
      <div class="card hl"><div class="k">Chiffre d'affaires</div><div class="v num">${da(r.ca)}</div></div>
      <div class="card"><div class="k">Espèces</div><div class="v num">${da(r.especes)}</div></div>
      <div class="card"><div class="k">Chèques</div><div class="v num">${da(r.cheque)}</div></div>
      <div class="card"><div class="k">Carte TPE</div><div class="v num">${da(r.tpe)}</div></div>
      <div class="card"><div class="k">Sur facture</div><div class="v num">${da(r.societe)}</div></div>
      <div class="card"><div class="k">Sorties</div><div class="v num">${da(r.totalSorties)}</div></div>
      <div class="card"><div class="k">Tickets · couverts</div><div class="v num">${r.nbTickets} · ${r.couverts}</div></div>
      <div class="card"><div class="k">Tables ouvertes</div><div class="v num">${r.tablesOuvertes} · ${da(r.montantOuvert)}</div></div>
    </div>` : `<div class="panel"><h3>Aucune journée en cours</h3><p class="muted">La journée s’ouvre automatiquement à la première commande.${C.derniereRase ? ' Dernière rase : journée n° ' + C.derniereRase.n + ', le ' + new Date(C.derniereRase.clos).toLocaleString('fr-FR') + '.' : ''}</p></div>`}
    <div class="row" style="margin-bottom:14px">
      <button class="btn dark" onclick="A.comptoir()">+ Vente comptoir</button>
      <button class="btn" onclick="A.ouvrirMaj()">Mises à jour</button>
      <button class="btn" onclick="A.sortie()">Sortie de caisse</button>
      <button class="btn" onclick="A.tiroir()">Ouvrir le tiroir</button>
      <button class="btn" onclick="A.rapportX()" ${r ? '' : 'disabled'}>Rapport X</button>
      ${C.derniereRase ? `<button class="btn" onclick="A.reZ('${C.derniereRase.id}')">Réimprimer la dernière rase</button>` : ''}
      ${C.derniereRase && S.etat.config.mail && S.etat.config.mail.actif ? (C.derniereRase.mailEnvoye ? `<span class="pill ok">Rase envoyée au patron ✓</span>` : `<span class="pill ${C.derniereRase.mailErreur ? 'bad' : 'warn'}">${C.derniereRase.mailErreur ? esc(C.derniereRase.mailErreur) : 'Rase pas encore envoyée'}</span><button class="btn sm" onclick="A.remail('${C.derniereRase.id}')">Renvoyer la rase</button>`) : ''}
      <button class="btn gold" style="margin-left:auto" onclick="A.rase()" ${r ? '' : 'disabled'}>Rase de fin de journée</button>
    </div>
    <div class="cols">
      <div class="panel"><h3>Tables à encaisser</h3>
        ${ouvertes.length ? `<table class="l"><tr><th>Table</th><th>Serveur</th><th>Depuis</th><th class="r">Reste</th></tr>
        ${ouvertes.map(c => `<tr onclick="A.voir('${c.id}')" style="cursor:pointer"><td><b>${c.salle === 'comptoir' ? 'Comptoir' : esc(c.table)}</b> ${c.additionTs ? '<span class="pill warn">addition</span>' : ''}</td><td>${esc((S.etat.users.find(u => u.id === c.serveurId) || {}).nom || '')}</td><td>${hm(c.ouverte)}</td><td class="r num">${da(totalCmd(c))}</td></tr>`).join('')}</table>` : '<p class="muted">Aucune table ouverte.</p>'}
      </div>
      ${r && r.manques && r.manques.length ? `<div class="panel"><h3>Manques sur additions</h3><table class="l"><tr><th>Table</th><th>À compléter par</th><th class="r">Montant</th><th></th></tr>
        ${r.manques.map(m => `<tr><td>${esc(String(m.table))} <span class="muted">ticket ${m.num} · ${hm(m.ts)}</span>${m.note ? `<div class="muted" style="font-size:13px">${esc(m.note)}</div>` : ''}</td><td>${esc(m.respNom)} <span class="muted">(${m.role})</span></td><td class="r"><b>${fmt(m.montant)}</b></td>
        <td class="r" style="white-space:nowrap">${m.statut === 'complete' ? `<span class="pill ok">✓ complété ${hm(m.completeTs)}</span>` : m.statut === 'paie' ? '<span class="pill bad">retenue paie</span>' : `<button class="btn sm ok" onclick="A.manqueOk('${m.id}')">✓ Complété</button> <button class="btn sm ghost" onclick="A.manqueSuppr('${m.id}')">Erreur</button>`}</td></tr>`).join('')}</table>
        ${r.manquesOuverts ? `<p class="muted">Non complété : <b>${fmt(r.manquesOuverts)} DA</b> (déjà retiré des espèces attendues). Sans complément avant la rase, ce sera retenu sur la paie.</p>` : ''}</div>` : ''}
      <div class="panel"><h3>Sorties de caisse</h3>
        ${r && r.sorties.length ? `<table class="l"><tr><th>Heure</th><th>Motif</th><th class="r">Montant</th><th></th></tr>${r.sorties.map(s => `<tr><td>${hm(s.ts)}</td><td>${esc(s.motif)}<div class="muted" style="font-size:13px">${esc(s.detail)} · ${esc(s.par)}</div></td><td class="r num">${da(s.montant)}</td><td class="r"><button class="btn sm ghost" onclick="A.supSortie('${s.id}')">✕</button></td></tr>`).join('')}</table>` : '<p class="muted">Aucune sortie.</p>'}
      </div>
    </div>
    <div class="panel"><h3>Tickets de la journée</h3>
      ${C.tickets.length ? `<table class="l"><tr><th>N°</th><th>Heure</th><th>Table</th><th>Serveur</th><th>Paiement</th><th class="r">Montant</th><th></th></tr>
      ${C.tickets.map(t => `<tr class="${t.annule ? 'x' : ''}"><td>${t.num}</td><td>${hm(t.ts)}</td><td>${t.salle === 'comptoir' ? 'Comptoir' : esc(t.table)}${t.patron ? ' ★' : ''}${t.partiel ? ' <span class="pill">partiel</span>' : ''}</td><td>${esc(t.serveur)}</td><td>${MODES[t.mode] || t.mode}${t.societe ? ' · ' + esc(t.societe) : ''}${t.reference ? ' · ' + esc(t.reference) : ''}${t.remise ? ' <span class="pill">remise ' + fmt(t.remise) + '</span>' : ''}</td><td class="r num">${da(t.net)}</td>
        <td class="r" style="white-space:nowrap">${t.annule ? '<span class="pill bad">annulé</span>' : `<button class="btn sm" onclick="A.dup(${t.num})">Duplicata</button> <button class="btn sm warn" onclick="A.manque(${t.num})">Manque</button> <button class="btn sm ghost" onclick="A.annTicket(${t.num})">Annuler</button>`}${(r && r.manques || []).filter(m => m.num === t.num).map(m => `<div><span class="pill ${m.statut === 'complete' ? 'ok' : 'bad'}">manque ${fmt(m.montant)} · ${esc(m.respNom)}${m.statut === 'complete' ? ' · complété' : ''}</span></div>`).join('')}</td></tr>`).join('')}</table>` : '<p class="muted">Aucun ticket pour le moment.</p>'}
    </div></div>`;
}

// ------------------------------------------------------------ Codes de l'équipe (3.13.0)
// Pour la personne chargée des codes (Wafi) : créer un employé avec son code, changer le code d'un employé. Jamais le poste.
function viewCodes() {
  const L = S.codes;
  if (!L) return topbar() + '<div class="main"><p>Chargement…</p></div>';
  const tri = L.slice().sort((a, b) => (b.actif - a.actif) || a.nom.localeCompare(b.nom, 'fr'));
  const lignes = tri.map(x => `<tr style="${x.actif ? '' : 'opacity:.45'}"><td style="padding:10px"><b>${esc(x.nom)}</b>${x.actif ? '' : ' <span class="muted">(désactivé)</span>'}</td><td style="padding:10px">${ROLE[x.role] || esc(x.role)}</td><td style="padding:10px">${x.aCode ? '<span class="pill ok">✓ code enregistré</span>' : '<span class="muted">aucun code</span>'}</td><td style="padding:10px;text-align:right"><button class="btn" onclick="A.codeChanger('${jsq(x.id)}')">Changer le code</button></td></tr>`).join('');
  return topbar() + `<div class="main"><div class="panel"><div class="row" style="justify-content:space-between;margin-bottom:12px"><h3 style="margin:0">Codes de l’équipe</h3><button class="btn dark" onclick="A.codeNouveau()">+ Nouvel employé</button></div>
    <p class="muted" style="margin-top:0">Vous pouvez créer un code pour un nouvel employé ou changer le code d’un employé. Le poste ne se change pas ici (demandez au responsable).</p>
    <table style="width:100%;border-collapse:collapse"><thead><tr style="text-align:left;color:#666"><th style="padding:10px">Nom</th><th style="padding:10px">Poste</th><th style="padding:10px">Code</th><th></th></tr></thead><tbody>${lignes}</tbody></table></div></div>`;
}

// ------------------------------------------------------------ Gestion (admin)
const TABS = [['diagnostic', 'Diagnostic'], ['rapports', 'Rapports'], ['carte', 'Carte et prix'], ['equipe', 'Équipe, codes et badges'], ['salles', 'Plans de salle'], ['imprimantes', 'Imprimantes'], ['pointage', 'Pointage'], ['qr', 'Commandes QR'], ['reglages', 'Réglages'], ['journal', 'Journal']];
let adm = {};
function viewAdmin() {
  const t = S.adminTab;
  const tabs = TABS.map(([k, n]) => `<button class="tab ${k === t ? 'on' : ''}" onclick="A.atab('${k}')">${n}</button>`).join('');
  let body = '';
  try { body = ({ rapports: admRapports, carte: admCarte, equipe: admEquipe, salles: admSalles, imprimantes: admImpr, pointage: admPointage, reglages: admReglages, journal: admJournal, qr: admQr, diagnostic: admDiag })[t](); } catch (e) { body = '<p>Chargement…</p>'; console.error(e); }
  if (t === 'salles') return topbar() + `<div class="tbar"><div class="tabs">${tabs}</div></div>${body}`;
  return topbar() + `<div class="main"><div class="tabs" style="margin-bottom:14px">${tabs}</div>${body}</div>`;
}
// 3.8.0 : Gestion → Diagnostic (contrôles réels ; « inconnu » quand l'état ne peut pas être vérifié)
function admDiag() {
  const D = adm.diag;
  if (!D) return '<p>Chargement…</p>';
  const q = (ok, txt) => `<span style="font-weight:700;color:${ok === true ? '#1b7a3d' : ok === false ? '#b3261e' : '#8a6d00'}">${ok === true ? '✔' : ok === false ? '✖' : '?'} ${esc(txt)}</span>`;
  const quand = ts => ts ? new Date(ts).toLocaleDateString('fr-FR') + ' ' + hm(ts) : 'jamais';
  const ligne = (k, v) => `<tr><td style="padding:6px 10px;color:#666;white-space:nowrap">${k}</td><td style="padding:6px 10px">${v}</td></tr>`;
  const bloc = (t, rows) => `<div class="card" style="margin-bottom:12px"><div class="k" style="font-weight:700;margin-bottom:6px">${t}</div><table style="width:100%;border-collapse:collapse">${rows.join('')}</table></div>`;
  const etatsImp = adm.diagImp || {};
  const m = D.maj || {};
  let h = `<div class="row" style="margin-bottom:12px"><button class="btn" onclick="A.atab('diagnostic')">↻ Actualiser</button><button class="btn" onclick="A.diagImp()">🖨️ Interroger les imprimantes</button><span class="muted">Contrôle du ${quand(D.ts)}</span></div>`;
  h += bloc('Serveur et version', [ligne('Version installée', q(true, D.serveur.version)), ligne('Démarré', quand(D.serveur.demarre)), ligne('Application Windows', D.serveur.dansApplication ? q(true, 'oui') : q(null, 'non (mode test)')),
    ligne('Mises à jour', !D.maj ? q(null, 'état inconnu (hors application ou pas encore vérifié)') : m.erreur ? q(false, 'dernière vérification en échec : ' + m.erreur + ' (' + quand(m.verifie) + ')') : m.prete ? q(null, 'version ' + m.prete + ' téléchargée, installation dès que la caisse est calme') : q(!!m.verifie, 'à jour · dernière vérification ' + quand(m.verifie)))]);
  h += bloc('Base de données et sauvegardes', [ligne('Dernière écriture', D.base.erreur ? q(false, 'ÉCHEC : ' + D.base.erreur + ' (' + quand(D.base.erreurTs) + ')') : q(!!D.base.derniereEcriture, quand(D.base.derniereEcriture))),
    ligne('Taille', D.base.tailleKo === null ? q(false, 'fichier introuvable') : D.base.tailleKo + ' Ko · ' + D.base.tickets + ' tickets · ' + D.base.tablesOuvertes + ' table(s) ouverte(s)'),
    ligne('Copies quotidiennes', D.base.copies ? q(true, D.base.copies + ' copies, dernière : ' + D.base.derniereCopie + ' (' + quand(D.base.derniereCopieTs) + ')') : q(false, 'aucune copie'))]);
  h += bloc('Imprimantes', D.imprimantes.map(p => { const e = etatsImp[p.poste]; const der = p.derniere;
    return ligne(esc(p.nom), esc(p.branchement) + '<br>' + (e ? q(e.etat === 'ok' || e.etat === 'presente' ? true : e.etat === 'inconnu' || e.etat === 'non_configuree' ? null : false, e.detail) + '<br>' : '') +
      (der ? 'Dernière impression ' + quand(der.ts) + ' : ' + (der.etat === 'echec' ? q(false, 'échec ' + der.erreur) : der.etat === 'transmis' ? q(null, 'transmise (papier non garanti)') : der.etat === 'simule' ? q(null, 'simulée') : q(true, 'imprimée')) : '<span class="muted">aucune impression</span>') + (p.echecs24h ? ' · ' + q(false, p.echecs24h + ' échec(s) en 24 h') : '')); })
    .concat([ligne('À réimprimer', D.aReimprimer ? q(false, D.aReimprimer + ' impression(s)') + ` <button class="btn" onclick="A.impressions()">Voir</button>` : q(true, 'aucune'))]));
  const qd = D.qr.etat || {};
  h += bloc('Commandes QR', [ligne('Relais', !D.qr.actif ? q(null, 'module éteint') : !D.qr.configure ? q(false, 'adresse ou clé manquante') : qd.enLigne ? q(true, 'connecté, dernière synchro ' + quand(qd.derniereSynchro)) : q(false, 'pas de réponse depuis ' + quand(qd.derniereSynchro) + (qd.erreur ? ' · ' + qd.erreur : ''))), ligne('En attente', String(qd.attente || 0))]);
  h += bloc('Réservations du site et Gmail', [ligne('Lecture des réservations', !D.site.lectureActive ? q(false, 'mail non configuré') : D.site.erreur ? q(false, 'erreur : ' + D.site.erreur) : D.site.dernier ? q(true, 'dernière lecture ' + quand(D.site.dernier) + ' · ' + D.site.ajoutees + ' ajoutée(s) depuis le démarrage') : q(null, 'pas encore lue depuis le démarrage')),
    ligne('Envoi des mails', !D.mail.configure ? q(false, 'mail non configuré') : D.mail.erreur ? q(false, 'dernier envoi en échec : ' + D.mail.erreur + ' (' + quand(D.mail.erreurTs) + ')') : D.mail.dernierOk ? q(true, 'dernier envoi réussi ' + quand(D.mail.dernierOk)) : q(null, 'aucun envoi depuis le démarrage')),
    ligne('Mails en attente', D.mail.enAttente ? q(false, D.mail.enAttente + ' mail(s)') : q(true, 'aucun')),
    ligne('Commandes de livraison du site', D.site.lectureActive ? q(true, 'lues dans Gmail avec les réservations (bannière 🛵 à la caisse)') : q(false, 'mail non configuré : elles n\'arrivent pas'))]);
  h += bloc('Rase', [ligne('Dernière rase', D.rase ? esc(D.rase.date) + ' par ' + esc(D.rase.par) + ' · CA ' + da(D.rase.ca) + ' · écart ' + da(D.rase.ecart) + '<br>' + (D.rase.mailEnvoye ? q(true, 'mail envoyé ' + quand(D.rase.mailEnvoye)) : D.rase.mailErreur ? q(false, 'mail : ' + D.rase.mailErreur) : q(null, 'mail non envoyé')) : q(null, 'aucune')),
    ligne('Rase automatique', D.raseAuto && D.raseAuto.actif ? 'activée à ' + esc(D.raseAuto.heure) : 'désactivée')]);
  h += bloc('Écrans connectés', D.ecrans.length ? D.ecrans.map(e => ligne(esc(e.ip === '127.0.0.1' || e.ip === '::1' ? 'Caisse principale' : e.ip), 'connecté depuis ' + quand(e.depuis))) : [ligne('', q(false, 'aucun écran connecté'))]);
  return h;
}
function periode(p) {
  const d = new Date(), t = ymd(d);
  if (p === 'jour') return [t, t];
  if (p === 'hier') { d.setDate(d.getDate() - 1); return [ymd(d), ymd(d)]; }
  if (p === '7j') { const a = new Date(); a.setDate(a.getDate() - 6); return [ymd(a), t]; }
  if (p === 'mois') return [t.slice(0, 8) + '01', t];
  if (p === 'moisp') { const a = new Date(d.getFullYear(), d.getMonth() - 1, 1), b = new Date(d.getFullYear(), d.getMonth(), 0); return [ymd(a), ymd(b)]; }
  return [S.du || t, S.au || t];
}
function admRapports() {
  const R = S.rapport;
  const per = [['jour', 'Aujourd’hui'], ['hier', 'Hier'], ['7j', '7 jours'], ['mois', 'Ce mois'], ['moisp', 'Mois dernier']];
  const [du, au] = periode(S.periode);
  const exp = n => `/export/${n}.csv?t=${S.token}&du=${du}&au=${au}`;
  let h = `<div class="row" style="margin-bottom:14px">${per.map(([k, n]) => `<button class="chip ${S.periode === k ? 'on' : ''}" onclick="A.periode('${k}')">${n}</button>`).join('')}
    <input type="date" value="${du}" onchange="A.perso('du',this.value)" class="dt"> → <input type="date" value="${au}" onchange="A.perso('au',this.value)" class="dt"></div>`;
  if (!R) return h + '<p>Chargement…</p>';
  const bars = (o, lab) => { const m = Math.max(1, ...Object.values(o)); return `<div class="bars">${Object.entries(o).map(([k, v]) => `<div class="bar"><span>${esc(lab ? lab(k) : k)}</span><div class="b" style="width:${Math.max(2, v / m * 100)}%"></div><span class="r num">${fmt(v)}</span></div>`).join('') || '<p class="muted">Rien sur la période.</p>'}</div>`; };
  h += `<div class="cards">
    <div class="card hl"><div class="k">Chiffre d'affaires</div><div class="v num">${da(R.ca)}</div></div>
    <div class="card"><div class="k">Espèces</div><div class="v num">${da(R.especes)}</div></div>
    <div class="card"><div class="k">Chèques</div><div class="v num">${da(R.cheque)}</div></div>
    <div class="card"><div class="k">Carte TPE</div><div class="v num">${da(R.tpe)}</div></div>
    <div class="card"><div class="k">Sur facture</div><div class="v num">${da(R.societe)}</div></div>
    <div class="card"><div class="k">Tickets · ticket moyen</div><div class="v num">${R.nbTickets} · ${fmt(R.ticketMoyen)}</div></div>
    <div class="card"><div class="k">Couverts</div><div class="v num">${R.couverts}</div></div>
    <div class="card"><div class="k">Remises · offerts</div><div class="v num">${fmt(R.remises)} · ${fmt(R.offert)}</div>${R.offertsArticles ? `<div class="k">+ ${fmt(R.offertsArticles)} DA de plats offerts à l’unité</div>` : ''}</div>
    <div class="card"><div class="k">Table ${esc(S.etat.config.tablePatron)} offerte</div><div class="v num">${fmt(R.patron || 0)}</div></div>
    <div class="card"><div class="k">Sorties de caisse</div><div class="v num">${da(R.sorties)}</div></div>
    <div class="card"><div class="k">Période précédente</div><div class="v num">${da(R.precedent)}</div><div class="muted" style="font-size:13px">${R.precedent ? (R.ca >= R.precedent ? '▲ +' : '▼ ') + Math.round((R.ca - R.precedent) / R.precedent * 100) + ' %' : ''} (${R.precedentDu.slice(8, 10)}/${R.precedentDu.slice(5, 7)} → ${R.precedentAu.slice(8, 10)}/${R.precedentAu.slice(5, 7)})</div></div>
    ${Object.entries(R.tempsPrep || {}).map(([k, v]) => `<div class="card"><div class="k">Préparation ${esc(k)}</div><div class="v num">${v} min</div><div class="muted" style="font-size:13px">temps moyen</div></div>`).join('')}</div>
  <div class="cols">
    <div class="panel"><h3>CA par jour</h3>${bars(R.jours, k => new Date(k + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}</div>
    <div class="panel"><h3>CA par groupe</h3>${bars(Object.fromEntries(Object.entries(R.categories).sort((a, b) => b[1] - a[1])))}</div>
    <div class="panel"><h3>CA par serveur</h3>${bars(R.serveurs)}</div>
    <div class="panel"><h3>CA par heure</h3>${bars(R.heures, k => k + ' h')}</div>
  </div>
  <div class="panel"><h3>Plats vendus <a class="btn sm" href="${exp('plats')}">Exporter</a></h3>
    <table class="l"><tr><th>#</th><th>Plat</th><th>Groupe</th><th class="r">Quantité</th><th class="r">Montant</th></tr>
    ${R.plats.map((p, i) => `<tr><td>${i + 1}</td><td>${esc(p.nom)}</td><td class="muted">${esc(p.cat)}</td><td class="r num">${p.qte}</td><td class="r num">${da(p.montant)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">Rien sur la période.</td></tr>'}</table></div>
  ${(R.parSociete || []).length ? `<div class="panel"><h3>Sur facture, par société <span class="muted" style="font-size:14px">à facturer, puis réglé par chèque</span></h3>
    <table class="l"><tr><th>Société</th><th>Tickets</th><th class="r">Montant</th></tr>${R.parSociete.map(x => `<tr><td><b>${esc(x.nom)}</b></td><td class="muted" style="font-size:13px">${x.tickets.map(t => 'n° ' + t.num + ' (' + t.date.slice(8, 10) + '/' + t.date.slice(5, 7) + ')').join(', ')}</td><td class="r num">${da(x.montant)}</td></tr>`).join('')}</table></div>` : ''}
  <div class="panel"><h3>Rases <a class="btn sm" href="${exp('rases')}">Exporter</a></h3>
    <table class="l"><tr><th>Journée</th><th>Date</th><th>Caissier</th><th class="r">CA</th><th class="r">Sorties</th><th class="r">Attendu</th><th class="r">Compté</th><th class="r">Écart</th></tr>
    ${R.rases.map(r => `<tr><td>${r.n}</td><td>${r.date}</td><td>${esc(r.par)}</td><td class="r num">${fmt(r.ca)}</td><td class="r num">${fmt(r.sorties)}</td><td class="r num">${fmt(r.attendu)}</td><td class="r num">${r.compte === null ? '<span class="pill warn">à compter</span>' : fmt(r.compte)}</td><td class="r num">${r.ecart === null ? '<span class="pill warn">auto</span>' : `<span class="pill ${r.ecart ? 'bad' : 'ok'}">${r.ecart > 0 ? '+' : ''}${fmt(r.ecart)}</span>`}${r.completePar ? '<div class="muted" style="font-size:12px">' + esc(r.completePar) + '</div>' : ''}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Aucune rase sur la période.</td></tr>'}</table></div>
  <div class="row"><a class="btn" href="${exp('tickets')}">Exporter les tickets</a><a class="btn" href="${exp('sorties')}">Exporter les sorties</a></div>`;
  return h;
}
const postes = () => Object.entries((adm.cfg || S.etat.config).imprimantes).filter(([k]) => k !== 'ticket');
function admCarte() {
  // 3.7.8 : « base » = la carte telle qu'elle était à l'ouverture de l'onglet. Le serveur garde ce qui a changé entre-temps
  // (rupture mise par la cuisine, plat ajouté par une mise à jour) quand le responsable n'y a pas touché.
  if (!adm.carte) adm.carte = { categories: JSON.parse(JSON.stringify(S.etat.categories)), produits: JSON.parse(JSON.stringify(S.etat.produits)), options: JSON.parse(JSON.stringify(S.etat.options || [])),
    base: { produits: Object.fromEntries(S.etat.produits.map(p => [p.id, { stock: p.stock === undefined ? null : p.stock, prix: p.prix }])), categories: S.etat.categories.map(c => c.id) } };
  const C = adm.carte;
  const optHtml = `<div class="panel"><h3>Options des plats <span class="muted" style="font-size:14px;font-family:var(--f-b)">cuisson, accompagnement, suppléments payants…</span><button class="btn sm" onclick="A.addOpt()">+ Groupe d’options</button></h3>
    ${C.options.map((g, gi) => `<div class="og"><div class="row"><input class="hin" value="${esc(g.nom)}" onchange="A.oset(${gi},'nom',this.value)">
      <label class="chk"><input type="checkbox" ${g.obligatoire ? 'checked' : ''} onchange="A.oset(${gi},'obligatoire',this.checked)"> Obligatoire</label>
      <label class="chk"><input type="checkbox" ${g.multiple ? 'checked' : ''} onchange="A.oset(${gi},'multiple',this.checked)"> Plusieurs choix</label>
      <span class="grow"></span><button class="btn sm ghost" onclick="A.delOpt(${gi})">Supprimer</button></div>
      <div class="chips">${g.choix.map((ch, ci) => `<span class="ch"><input value="${esc(ch.nom)}" onchange="A.chset(${gi},${ci},'nom',this.value)"><input type="number" value="${ch.prix}" title="Supplément (DA)" onchange="A.chset(${gi},${ci},'prix',+this.value)"><button onclick="A.delCh(${gi},${ci})">✕</button></span>`).join('')}<button class="chip" onclick="A.addCh(${gi})">+ choix</button></div>
      <p class="muted" style="font-size:13px;margin:0">Utilisé par : ${C.produits.filter(p => (p.options || []).includes(g.id)).map(p => esc(p.nom)).join(', ') || 'aucun plat (cochez-le sur les plats ci-dessous)'}</p></div>`).join('') || '<p class="muted">Aucune option.</p>'}</div>`;
  return `<div class="row" style="margin-bottom:12px"><p class="muted grow">Chaque groupe a sa couleur, son imprimante et sa <b>suite</b> (Direct = part tout de suite, Entrées, Plats, Desserts : les plats attendent que le serveur « réclame »). Stock vide = illimité.</p><button class="btn" onclick="A.addCat()">+ Groupe</button><button class="btn dark" onclick="A.saveCarte()">Enregistrer la carte</button></div>
  <datalist id="univs">${[...new Set(C.categories.map(k => k.univers).filter(Boolean))].map(u => `<option value="${esc(u)}">`).join('')}</datalist>
  ${optHtml}
  ${C.categories.map((k, ci) => `<div class="panel" style="border-left:8px solid ${k.couleur}"><h3><input value="${esc(k.nom)}" onchange="A.cset(${ci},'nom',this.value)" class="hin">
    <input type="color" value="${k.couleur || '#efe3cc'}" onchange="A.cset(${ci},'couleur',this.value);A.rr()" class="col" title="Couleur du bouton">
    <input list="univs" value="${esc(k.univers || '')}" onchange="A.cset(${ci},'univers',this.value)" class="hsel" style="width:130px" title="Onglet de la prise de commande" placeholder="Onglet">
    <select onchange="A.cset(${ci},'poste',this.value)" class="hsel">${postes().map(([pk, p]) => `<option value="${pk}" ${k.poste === pk ? 'selected' : ''}>→ ${esc(p.nom)}</option>`).join('')}</select>
    <select onchange="A.cset(${ci},'suite',+this.value)" class="hsel">${SUITES.slice(0, 4).map((n, i) => `<option value="${i}" ${(k.suite || 0) === i ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <button class="btn sm" onclick="A.addProd('${k.id}')">+ Article</button><button class="btn sm ghost" onclick="A.mvCat(${ci},-1)">↑</button><button class="btn sm ghost" onclick="A.mvCat(${ci},1)">↓</button></h3>
    <table class="l"><tr><th>Article</th><th style="width:120px">Prix (DA)</th><th>Options</th><th style="width:90px">Stock</th><th style="width:70px">Visible</th><th style="width:50px"></th></tr>
    ${C.produits.map((p, pi) => p.cat !== k.id ? '' : `<tr class="${p.actif ? '' : 'x'}"><td><input value="${esc(p.nom)}" onchange="A.pset(${pi},'nom',this.value)"></td><td><input type="number" inputmode="numeric" value="${p.prix}" onchange="A.pprix(${pi},this)"></td>
      <td>${C.options.map(g => `<button class="chip sm ${(p.options || []).includes(g.id) ? 'on' : ''}" onclick="A.popt(${pi},'${g.id}')">${esc(g.nom)}</button>`).join(' ')}</td>
      <td><input type="number" min="0" placeholder="∞" value="${p.stock == null ? '' : p.stock}" onchange="A.pset(${pi},'stock',this.value===''?null:+this.value)"></td>
      <td><input type="checkbox" style="width:26px;height:26px" ${p.actif ? 'checked' : ''} onchange="A.pset(${pi},'actif',this.checked)"></td><td><button class="btn sm ghost" onclick="A.delProd(${pi})">✕</button></td></tr>`).join('')}</table></div>`).join('')}
  <button class="btn dark" onclick="A.saveCarte()">Enregistrer la carte</button>`;
}
function admPointage() {
  const [du, au] = periode(S.periode);
  const per = [['jour', 'Aujourd’hui'], ['hier', 'Hier'], ['7j', '7 jours'], ['mois', 'Ce mois'], ['moisp', 'Mois dernier']];
  let h = `<div class="row" style="margin-bottom:14px">${per.map(([k, n]) => `<button class="chip ${S.periode === k ? 'on' : ''}" onclick="S.periode='${k}';A.atab('pointage')">${n}</button>`).join('')}
    <input type="date" value="${du}" onchange="A.perso('du',this.value,'pointage')" class="dt"> → <input type="date" value="${au}" onchange="A.perso('au',this.value,'pointage')" class="dt">
    <span class="grow"></span><button class="btn" onclick="A.ptAdd()">+ Ajouter</button><a class="btn" href="/export/pointages.csv?t=${S.token}&du=${du}&au=${au}">Exporter</a></div>
    <p class="muted">Le caissier autorise avec son code ou badge, puis l’employé pointe après avoir touché « Pointer mon arrivée / mon départ » sur l’écran de connexion de la caisse principale (pas sur les écrans de salle). Tant qu’aucun caissier n’a pointé son arrivée, chacun pointe seul avec son propre code (arrivée marquée automatiquement ●). Vous pouvez corriger les heures ici. <b>●</b> = arrivé avant le caissier (touchez le point pour l’ajouter ou l’enlever).</p>`;
  if (!adm.pointages) return h + '<p>Chargement…</p>';
  h += admPlanning();
  const parNom = {};
  for (const p of adm.pointages) (parNom[p.nom] = parNom[p.nom] || []).push(p);
  const t = ts => { const d = new Date(ts); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
  const dur = m => Math.floor(m / 60) + ' h ' + String(Math.round(m % 60)).padStart(2, '0');
  h += Object.entries(parNom).map(([nom, ps]) => {
    const total = ps.reduce((s, p) => s + (p.out ? (p.out - p.in) / 60000 : 0), 0);
    const ret = ps.reduce((s, p) => s + (p.retard || 0), 0);
    const avc = ps.filter(p => p.avantCaissier).length;
    return `<div class="panel"><h3>${esc(nom)} <span class="pill">${ps.length} pointage${ps.length > 1 ? 's' : ''} · ${dur(total)}</span>${ret ? ` <span class="pill warn">retards : ${ret} min</span>` : ''}${avc ? ` <span class="pill avc">● arrivé avant le caissier : ${avc} fois</span>` : ''}</h3><table class="l"><tr><th>Date</th><th>Prévu</th><th>Arrivée</th><th>Départ</th><th class="r">Durée</th><th></th></tr>
      ${ps.map(p => `<tr><td>${new Date(p.arriveeManquante ? p.in - 5 * 3600e3 : p.in).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' })}${p.corrige ? ' <span class="pill">corrigé</span>' : ''}</td>
        <td>${p.prevu ? esc(p.prevu === 'repos' ? 'Repos' : p.prevu.replace('-', ' – ')) : '—'}</td>
        <td>${p.arriveeManquante ? '<span class="pill warn">arrivée non pointée</span> ' : ''}<input type="time" value="${p.arriveeManquante ? '' : t(p.in)}" onchange="A.ptSet('${p.id}','in',this.value)" style="width:120px">${p.retard ? ` <span class="pill warn">+${p.retard} min</span>` : ''}<button class="pill avc ${p.avantCaissier ? '' : 'off'}" title="Arrivé avant le caissier" onclick="A.ptAvc('${p.id}',${p.avantCaissier ? 0 : 1})">● ${p.avantCaissier ? 'avant le caissier' : ''}</button></td>
        <td>${p.out ? `<input type="time" value="${t(p.out)}" onchange="A.ptSet('${p.id}','out',this.value)" style="width:120px">` : `<span class="pill warn">présent</span> <button class="btn sm ghost" onclick="A.ptSet('${p.id}','out','maintenant')">Pointer le départ</button>`}</td>
        <td class="r num">${p.out ? dur((p.out - p.in) / 60000) : '—'}</td><td class="r"><button class="btn sm ghost" onclick="A.ptDel('${p.id}')">✕</button></td></tr>`).join('')}</table></div>`;
  }).join('') || '<p class="muted">Aucun pointage sur la période.</p>';
  return h;
}
function admPlanning() {
  if (!adm.planning) return '';
  const J = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'], P = adm.planning.planning;
  const ids = adm.planning.users.filter(u => P[u.id] || S.planAjout === u.id);
  const autres = adm.planning.users.filter(u => !ids.includes(u));
  return `<div class="panel"><h3>Planning (horaires prévus) <span class="pill">vide = repos</span></h3>
    <table class="l" style="table-layout:fixed;width:100%"><tr><th style="width:92px">Nom</th>${J.map(j => `<th>${j}</th>`).join('')}</tr>
    ${ids.map(u => `<tr><td>${esc(u.nom)}</td>${J.map((_, i) => `<td><input value="${esc((P[u.id] || [])[i] || '')}" placeholder="repos" style="width:100%;min-width:0;padding-left:5px;padding-right:5px;font-size:14px" onchange="A.planSet('${u.id}',${i},this.value)"></td>`).join('')}</tr>`).join('')}</table>
    <div class="row" style="margin-top:10px"><select onchange="S.planAjout=this.value;render()"><option value="">+ Ajouter une personne…</option>${autres.map(u => `<option value="${u.id}">${esc(u.nom)}</option>`).join('')}</select>
    <span class="grow muted">Format 11:00-23:00 · « 00:00 » en fin = minuit</span><button class="btn dark" onclick="A.planSave()">Enregistrer le planning</button></div></div>`;
}
function admEquipe() {
  if (!adm.users) return '<p>Chargement…</p>';
  return `<div class="row" style="margin-bottom:12px"><p class="muted grow">Chacun se connecte en <b>passant son badge</b> sur le lecteur, ou avec son code. <b>Serveur</b> : prend les commandes. <b>Caisse</b> : encaisse, sorties, rase. <b>Responsable</b> : tout, et autorise annulations et offerts (code ou badge). <b>Cuisine</b> : uniquement l’écran cuisine (tablette en cuisine).</p><button class="btn" onclick="A.addUser()">+ Personne</button><button class="btn dark" onclick="A.saveUsers()">Enregistrer</button></div>
  <div class="panel"><table class="l"><tr><th>Nom</th><th style="width:170px">Rôle</th><th style="width:120px">Code</th><th style="width:250px">Badge</th><th style="width:70px">Actif</th></tr>
  ${adm.users.map((u, i) => `<tr class="${u.actif ? '' : 'x'}"><td><input value="${esc(u.nom)}" onchange="A.uset(${i},'nom',this.value)"></td>
    <td><select onchange="A.uset(${i},'role',this.value)">${Object.entries(ROLE).map(([k, n]) => `<option value="${k}" ${u.role === k ? 'selected' : ''}>${n}</option>`).join('')}</select></td>
    <td><button class="btn sm" onclick="A.employeClavier(${i})" aria-label="Changer le code de ${esc(u.nom)}">Changer le code</button></td>
    <td><div class="row" style="flex-wrap:nowrap">${(u.badge || u.aBadge) ? `<span class="pill ok">✓ badge enregistré</span><button class="btn sm ghost" onclick="A.uset(${i},'badge','');A.uset(${i},'aBadge',false);A.rr()">Retirer</button>` : `<button class="btn sm" onclick="A.badge(${i})">Passer le badge…</button>`}</div></td>
    <td><input type="checkbox" style="width:26px;height:26px" ${u.actif ? 'checked' : ''} onchange="A.uset(${i},'actif',this.checked)"></td></tr>`).join('')}</table></div>
  <p class="muted">Cliquez sur « Enregistrer » pour appliquer les modifications.</p>`;
}
function cfgDraft() { if (!adm.cfg) adm.cfg = JSON.parse(JSON.stringify(S.etat.config)); return adm.cfg; }

// --- Éditeur de plan
function admSalles() {
  const c = cfgDraft();
  if (adm.si == null || !c.salles[adm.si]) adm.si = 0;
  const s = c.salles[adm.si];
  const t = adm.selT != null ? s.tables[adm.selT] : null;
  const d = adm.selD != null ? (s.deco || [])[adm.selD] : null;
  return `<div class="ed">
    <div class="ed-plan"><div class="tabs">${c.salles.map((x, i) => `<button class="tab ${i === adm.si ? 'on' : ''}" onclick="A.esal(${i})">${esc(x.nom)} <span class="n">${x.tables.length}</span></button>`).join('')}<button class="tab" onclick="A.addSalle()">+ Salle</button></div>
      ${planHtml(s, true)}</div>
    <div class="ed-side">
      <div class="row"><button class="btn dark grow" onclick="A.saveCfg()">Enregistrer les plans</button></div>
      <p class="muted" style="font-size:14px">Faites glisser les tables pour les placer. Touchez une table pour changer son numéro ou la supprimer.</p>
      ${t ? `<div class="panel"><h3>Table ${esc(t.n)}</h3><div class="field"><label>Numéro</label><input value="${esc(t.n)}" onchange="A.tnum(this.value)"></div>
        <div class="row"><button class="btn sm bad" onclick="A.tdel()">Supprimer la table</button><button class="btn sm ghost" onclick="A.desel()">OK</button></div></div>` : ''}
      ${d ? `<div class="panel"><h3>${DECO[d.type] || d.type}</h3><div class="row"><button class="btn sm bad" onclick="A.ddel()">Supprimer</button><button class="btn sm ghost" onclick="A.desel()">OK</button></div></div>` : ''}
      <div class="row"><button class="btn grow" onclick="A.tadd()">+ Table</button></div>
      <div class="field"><label>Ajouter un élément</label><select onchange="A.dadd(this.value)"><option value="">Choisir…</option>${Object.entries(DECO).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></div>
      <div class="field"><label>Nom de la salle</label><input value="${esc(s.nom)}" onchange="A.sset('nom',this.value)"></div>
      <div class="field"><label>Fond</label><select onchange="A.sset('fond',this.value)">${Object.entries(FONDS).map(([k, n]) => `<option value="${k}" ${s.fond === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
      <div class="field"><label>Taille des tables : ${s.taille}</label><input type="range" min="4" max="12" step="0.5" value="${s.taille}" onchange="A.sset('taille',+this.value)"></div>
      <div class="field"><label>Forme de la salle (largeur / hauteur) : ${(+s.ratio).toFixed(2)}</label><input type="range" min="0.8" max="2.6" step="0.05" value="${s.ratio}" onchange="A.sset('ratio',+this.value)"></div>
      <label class="chk"><input type="checkbox" ${s.grille ? 'checked' : ''} onchange="A.sset('grille',this.checked?[12,Math.round(12/${+s.ratio})]:null)"> Aligner sur un quadrillage</label>
      <div class="field"><label>Table de votre consommation (★, toujours offerte, une seule ligne dans la rase)</label><input value="${esc(c.tablePatron)}" onchange="adm.cfg.tablePatron=this.value"></div>
      ${c.salles.length > 1 ? `<button class="btn sm ghost" onclick="A.delSalle()">Supprimer cette salle</button>` : ''}
    </div></div>`;
}
// glisser-déposer des tables dans l'éditeur
let drag = null;
document.addEventListener('pointerdown', e => {
  if (S.view !== 'admin' || S.adminTab !== 'salles') return;
  const el = e.target.closest('.plan.edit [data-t], .plan.edit [data-d]');
  if (!el) return;
  const plan = el.closest('.plan');
  drag = { el, plan, rect: plan.getBoundingClientRect(), x0: e.clientX, y0: e.clientY, moved: false, t: el.dataset.t, d: el.dataset.d };
  S.dragging = true; el.setPointerCapture(e.pointerId); e.preventDefault();
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  if (Math.abs(e.clientX - drag.x0) + Math.abs(e.clientY - drag.y0) > 6) drag.moved = true;
  if (!drag.moved) return;
  const x = Math.max(0, Math.min(100, (e.clientX - drag.rect.left) / drag.rect.width * 100));
  const y = Math.max(0, Math.min(100, (e.clientY - drag.rect.top) / drag.rect.height * 100));
  drag.el.style.left = x + '%'; drag.el.style.top = y + '%'; drag.x = x; drag.y = y;
});
document.addEventListener('pointerup', () => {
  if (!drag) return;
  const D = drag; drag = null; S.dragging = false;
  const s = adm.cfg.salles[adm.si];
  if (D.t != null) {
    adm.selD = null;
    if (D.moved) { let x = D.x, y = D.y; if (s.grille) { const [c, r] = s.grille; x = (Math.min(c - 1, Math.floor(x / 100 * c)) + .5) / c * 100; y = (Math.min(r - 1, Math.floor(y / 100 * r)) + .5) / r * 100; } else { x = Math.round(x * 2) / 2; y = Math.round(y * 2) / 2; } Object.assign(s.tables[+D.t], { x: +x.toFixed(2), y: +y.toFixed(2) }); }
    adm.selT = +D.t;
  } else {
    adm.selT = null;
    if (D.moved) Object.assign(s.deco[+D.d], { x: Math.round(D.x * 2) / 2, y: Math.round(D.y * 2) / 2 });
    adm.selD = +D.d;
  }
  render();
});

function admImpr() {
  const c = cfgDraft();
  return `<div class="row" style="margin-bottom:12px"><p class="muted grow">Pour une imprimante en câble réseau, indiquez son adresse IP (page de test : maintenez FEED en l’allumant), port 9100. Pour une imprimante branchée en USB sur le PC de caisse, choisissez « USB sur ce PC » puis son nom dans Windows. Sans adresse, les impressions sont simulées dans le dossier data. Le choix de l’imprimante de chaque groupe se fait dans « Carte et prix ».</p><button class="btn" onclick="A.addImpr()">+ Imprimante</button><button class="btn dark" onclick="A.saveCfg()">Enregistrer</button></div>
  <div class="cols">${Object.entries(c.imprimantes).map(([k, p]) => `<div class="panel"><h3>${k === 'ticket' ? 'Tickets clients (caisse)' : `<input value="${esc(p.nom)}" onchange="adm.cfg.imprimantes['${k}'].nom=this.value" class="hin">`}</h3>
    <div class="seg" style="margin-bottom:10px"><button class="${p.type !== 'usb' ? 'on' : ''}" onclick="A.itype('${k}','reseau')">Câble réseau (IP)</button><button class="${p.type === 'usb' ? 'on' : ''}" onclick="A.itype('${k}','usb')">USB sur ce PC</button></div>
    ${p.type === 'usb' ? `<div class="field"><label>Imprimante Windows</label>
      ${adm.winPrinters && adm.winPrinters.length ? `<div class="chips">${adm.winPrinters.map(n => `<button class="chip ${p.windows === n ? 'on' : ''}" onclick="A.iwin('${k}','${jsq(n)}')">${esc(n)}</button>`).join('')}</div>` : ''}
      <div class="row"><input class="grow" value="${esc(p.windows || '')}" placeholder="Nom de l’imprimante dans Windows" onchange="adm.cfg.imprimantes['${k}'].windows=this.value.trim()"><button class="btn sm" onclick="A.chercherImpr()">Chercher sur ce PC</button></div>
      <p class="muted" style="font-size:13px;margin:6px 0 0">L’imprimante doit être branchée en USB sur le PC de la caisse principale et installée dans Windows (c’est le cas si FrontCash imprimait dessus).</p></div>`
    : `<div class="row"><div class="field grow"><label>Adresse IP</label><input value="${esc(p.ip)}" placeholder="ex. 192.168.1.100" onchange="adm.cfg.imprimantes['${k}'].ip=this.value.trim()"></div>
    <div class="field" style="width:110px"><label>Port</label><input type="number" value="${p.port}" onchange="adm.cfg.imprimantes['${k}'].port=+this.value"></div></div>`}
    <div class="row"><button class="btn sm" onclick="A.testPrint('${k}')">Imprimer un test</button>${k === 'ticket' ? `<button class="btn sm" onclick="A.testPrint('ticket',true)">Tester le tiroir</button>` : `<span class="muted" style="font-size:13px">${S.etat.categories.filter(x => x.poste === k).map(x => esc(x.nom)).join(', ') || 'aucun groupe'}</span><button class="btn sm ghost" style="margin-left:auto" onclick="A.delImpr('${k}')">Supprimer</button>`}</div></div>`).join('')}</div>
  <div class="panel"><div class="row">
    <div class="field" style="width:240px"><label>Largeur du papier</label><select onchange="adm.cfg.largeur=+this.value"><option value="48" ${c.largeur == 48 ? 'selected' : ''}>80 mm (48 caractères)</option><option value="42" ${c.largeur == 42 ? 'selected' : ''}>80 mm (42 caractères)</option><option value="32" ${c.largeur == 32 ? 'selected' : ''}>58 mm (32 caractères)</option></select></div>
    <div class="field" style="width:240px"><label>Table de caractères</label><select onchange="adm.cfg.pageCode=+this.value"><option value="16" ${c.pageCode == 16 ? 'selected' : ''}>16 · Windows-1252 (Epson)</option><option value="19" ${c.pageCode == 19 ? 'selected' : ''}>19 · CP858</option><option value="2" ${c.pageCode == 2 ? 'selected' : ''}>2 · CP850</option></select></div></div>
    <label class="chk"><input type="checkbox" ${c.sansAccents ? 'checked' : ''} onchange="adm.cfg.sansAccents=this.checked"> Imprimer sans accents (si les accents sortent mal)</label>
    <label class="chk"><input type="checkbox" ${c.tiroirAuto ? 'checked' : ''} onchange="adm.cfg.tiroirAuto=this.checked"> Ouvrir le tiroir automatiquement à chaque encaissement en espèces</label>
    <label class="chk"><input type="checkbox" ${c.ticketAuto ? 'checked' : ''} onchange="adm.cfg.ticketAuto=this.checked"> Imprimer le ticket automatiquement à chaque encaissement (sinon : cocher « Imprimer le ticket » au moment d'encaisser)</label></div>`;
}
function admReglages() {
  const c = cfgDraft();
  const f = (k, l, t) => `<div class="field"><label>${l}</label><input ${t ? 'type="' + t + '"' : ''} value="${esc(c[k])}" onchange="adm.cfg.${k}=${t === 'number' ? '+this.value' : 'this.value'}"></div>`;
  return `<div class="row" style="margin-bottom:12px"><span class="grow"></span><button class="btn dark" onclick="A.saveCfg()">Enregistrer</button></div>
  <div class="cols"><div class="panel"><h3>Ticket</h3>${f('nom', 'Nom')}${f('adresse', 'Adresse')}${f('tel', 'Téléphone')}${f('piedTicket', 'Message en bas du ticket')}</div>
  <div class="panel"><h3>Caisse</h3>${f('fondCaisse', 'Fond de caisse (reste dans le tiroir)', 'number')}${f('deconnexionServeurSec', 'Déconnexion automatique des serveurs (secondes, 0 = jamais)', 'number')}
    <div class="field"><label>Motifs de sortie de caisse (un par ligne)</label><textarea onchange="adm.cfg.motifsSortie=this.value.split('\\n').map(s=>s.trim()).filter(Boolean)">${esc(c.motifsSortie.join('\n'))}</textarea></div>
    <div class="field"><label>Motifs d’annulation (un par ligne)</label><textarea onchange="adm.cfg.motifsAnnulation=this.value.split('\\n').map(s=>s.trim()).filter(Boolean)">${esc(c.motifsAnnulation.join('\n'))}</textarea></div>
    <div class="field"><label>Sociétés clientes (sur facture, une par ligne)</label><textarea onchange="adm.cfg.societes=this.value.split('\\n').map(s=>s.trim()).filter(Boolean)">${esc(c.societes.join('\n'))}</textarea></div></div></div>
  <div class="cols"><div class="panel"><h3>Commentaires rapides des plats</h3><p class="muted">Proposés quand le serveur touche un plat (un par ligne).</p><textarea style="min-height:220px;width:100%" onchange="adm.cfg.commentaires=this.value.split('\n').map(s=>s.trim()).filter(Boolean)">${esc((c.commentaires || []).join('\n'))}</textarea></div>
  <div class="panel"><h3>Notes de commande</h3><p class="muted">Pour toute la table, imprimées en haut des bons (une par ligne).</p><textarea style="min-height:220px;width:100%" onchange="adm.cfg.commentairesCommande=this.value.split('\n').map(s=>s.trim()).filter(Boolean)">${esc((c.commentairesCommande || []).join('\n'))}</textarea></div></div>
  <div class="panel"><h3>Ticket de caisse</h3>
    <label class="chk"><input type="checkbox" ${c.logoTicket !== false ? 'checked' : ''} onchange="adm.cfg.logoTicket=this.checked"> Imprimer le logo de La Maison Blanche en haut du ticket</label>
    <div class="field"><label>Lien du QR code imprimé en bas du ticket et de l’addition (vide = pas de QR code)</label><input value="${esc(c.qrLien || '')}" onchange="adm.cfg.qrLien=this.value.trim()"></div>
    <div class="field"><label>Texte sous le QR code</label><input value="${esc(c.qrTexte || '')}" onchange="adm.cfg.qrTexte=this.value"></div>
    <button class="btn" onclick="A.testPrint('ticket')">Imprimer un ticket d’essai</button></div>
  <div class="panel"><h3>Rase automatique de nuit</h3>
    <p class="muted">Chaque nuit à l’heure choisie, si la rase n’a pas été faite, la caisse la fait toute seule (sans compter les espèces : le comptage reste à faire). Les tables ouvertes repoussent la clôture de 30 minutes. La caisse n’éteint jamais le PC : il reste allumé.</p>
    <label class="chk"><input type="checkbox" ${(c.raseAuto || {}).actif ? 'checked' : ''} onchange="adm.cfg.raseAuto={...(adm.cfg.raseAuto||{}),actif:this.checked}"> Activer la rase automatique</label>
    <div class="field"><label>Heure de la clôture</label><input type="time" value="${esc((c.raseAuto || {}).heure || '02:00')}" onchange="adm.cfg.raseAuto={...(adm.cfg.raseAuto||{}),heure:this.value}"></div>
    <button class="btn dark" onclick="A.saveCfg()">Enregistrer</button></div>
  <div class="panel"><h3>Envoi automatique de la rase</h3>
    <p class="muted">Après chaque rase, la caisse envoie le rapport par mail. Il est ensuite rangé automatiquement dans l’appli de gestion. Il faut un « mot de passe d’application » Gmail (16 lettres), pas le mot de passe habituel.</p>
    <label class="chk"><input type="checkbox" ${(c.mail || {}).actif ? 'checked' : ''} onchange="A.mset('actif',this.checked)"> Envoyer la rase automatiquement chaque soir</label>
    <div class="row"><div class="field grow"><label>Adresse Gmail qui envoie</label><input value="${esc((c.mail || {}).user || 'maisonblanchehydra@gmail.com')}" onchange="A.mset('user',this.value)"></div>
    <div class="field grow"><label>Mot de passe d’application</label><input type="password" value="${esc((c.mail || {}).pass || '')}" placeholder="16 lettres" onchange="A.mset('pass',this.value)"></div></div>
    <div class="field"><label>Envoyer à</label><input value="${esc((c.mail || {}).dest || 'maisonblanchehydra@gmail.com')}" onchange="A.mset('dest',this.value)"></div>
    <div class="row"><button class="btn dark" onclick="A.saveCfg()">Enregistrer</button><button class="btn" onclick="A.mtest()">Envoyer un mail d’essai</button></div></div>
  <div class="panel"><h3>Rapports du bureau</h3><button class="btn" onclick="A.suiviBureau()">Afficher le lien et la clé</button></div>
  <div class="panel"><h3>Application et mises à jour</h3>${admApp()}</div>
  <div class="panel"><h3>Sauvegarde</h3><p class="muted">Une copie est faite automatiquement chaque jour dans le dossier data/sauvegardes du PC de caisse (90 jours gardés). Vous pouvez aussi télécharger une copie complète à garder ailleurs (clé USB, Google Drive).</p><a class="btn" href="/export/sauvegarde.json?t=${S.token}">Télécharger une sauvegarde</a></div>`;
}
function admApp(reglages = true) {
  // les infos de mise à jour n'étaient chargées qu'en passant par l'onglet (après « Enregistrer », l'écran disait à tort
  // « Caisse ouverte hors de l'application Windows ») : on les recharge à l'affichage (version 3.5.6)
  if (adm.maj === undefined && !adm._majCharge) { adm._majCharge = true; (async () => { adm.maj = await api('/api/maj').catch(() => null); if (reglages && window.caisseApp) adm.info = await caisseApp.info().catch(() => null); adm._majCharge = false; render(); })(); }
  if (adm.maj === undefined || (adm.maj === null && window.caisseApp)) return `<p class="muted">${adm.maj === null ? 'Infos de mise à jour indisponibles pour le moment.' : 'Chargement…'}</p><div class="row"><button class="btn" onclick="A.actualiserMaj()">Actualiser</button>${reglages && window.caisseApp ? '<button class="btn" onclick="caisseApp.reglages()">Réglages de ce PC</button><button class="btn ghost" onclick="caisseApp.journal()">Journal technique</button><button class="btn bad" onclick="A.quitterApp()">Quitter l’application</button>' : ''}</div>`;
  const M = adm.maj || {}, E = M.etat || {}, I = reglages ? adm.info : null;
  const quand = ts => ts ? new Date(ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : 'jamais';
  return `<table class="l">
    <tr><td>Version de la caisse</td><td class="r"><b>${esc(M.version || S.etat.version || '')}</b></td></tr>
    ${M.app ? `<tr><td>Mises à jour automatiques</td><td class="r">${E.erreur ? '<span class="pill bad">' + esc(E.erreur) + '</span>' : E.prete ? '<span class="pill warn">version ' + esc(E.prete) + ' prête</span>' : '<span class="pill ok">à jour</span>'} <span class="muted" style="font-size:13px">vérifié : ${quand(E.verifie)}</span></td></tr>
    ${E.prete ? `<tr><td colspan="2" class="muted">La nouvelle version s’installe toute seule quand aucune table n’est ouverte (la caisse redémarre en quelques secondes). ${E.notes ? '<br>Nouveautés : ' + esc(E.notes) : ''}</td></tr>` : ''}` : '<tr><td colspan="2" class="muted">Caisse ouverte hors de l’application Windows : pas de mises à jour automatiques.</td></tr>'}
    ${I ? `<tr><td>Ce PC</td><td class="r">${I.mode === 'principale' ? 'Caisse principale' : 'Écran de salle → ' + esc(I.adresse)}</td></tr>
    ${I.mode === 'principale' ? `<tr><td>Adresse à donner aux écrans de salle</td><td class="r"><b>${esc((I.ip || []).join(' ou '))}</b></td></tr>` : ''}` : ''}
  </table>
  <div class="row" style="margin-top:12px">
    ${M.app ? `<button class="btn" onclick="A.actualiserMaj()">Actualiser</button><button class="btn" onclick="A.majVerif()">Vérifier les mises à jour</button>${E.prete ? `<button class="btn gold" onclick="A.majInstaller()">Installer maintenant</button>` : ''}` : ''}
    ${reglages && window.caisseApp ? `${I && I.mode === 'principale' ? '<button class="btn" onclick="caisseApp.dossier()">Ouvrir le dossier des données</button>' : ''}<button class="btn" onclick="caisseApp.reglages()">Réglages de ce PC</button><button class="btn ghost" onclick="caisseApp.journal()">Journal technique</button><button class="btn bad" onclick="A.quitterApp()">Quitter l’application</button>` : ''}
  </div>`;
}
function admQr() {
  const Q = adm.qr, c = adm.qrCfg;
  if (!Q || !c) return '<p>Chargement…</p>';
  const STAT = { attente: 'En attente', traitement: 'En cours', acceptee: 'Acceptée', refusee: 'Refusée', vue: 'Vue' };
  const h = (k, l) => `<div class="field"><label>${l}</label><input type="time" value="${esc(c[k])}" onchange="adm.qrCfg.${k}=this.value"></div>`;
  const hor = Object.entries(c.horaires || {}).map(([u, [a, b]]) => `<div class="row"><b style="width:110px">${esc(u)}</b><input type="time" value="${a}" onchange="adm.qrCfg.horaires['${jsq(u)}'][0]=this.value"> à <input type="time" value="${b}" onchange="adm.qrCfg.horaires['${jsq(u)}'][1]=this.value"></div>`).join('');
  const enLigne = Q.sync.ok && Date.now() - Q.sync.ok < 20000;
  const parSalle = {}; for (const t of Q.tables.filter(t => !t.retire)) (parSalle[t.salleNom] = parSalle[t.salleNom] || []).push(t);
  const salles = Object.entries(parSalle).map(([nom, ts]) => `<div class="panel"><h3>${esc(nom)} <span class="muted">(${ts.length} tables)</span></h3>
    <div class="row" style="flex-wrap:wrap;gap:6px">${ts.map(t => `<button class="btn sm ${t.pause ? 'bad' : ''}" title="${t.pause ? 'En pause : toucher pour réactiver' : 'Toucher pour mettre en pause'}" onclick="A.qrPause('${t.jeton}',${!t.pause})">${esc(t.table)}${t.pause ? ' ⏸' : ''}</button>`).join('')}</div>
    <div class="row" style="margin-top:8px"><button class="btn" onclick="A.qrImprimer('${ts[0].salle}')">Imprimer les QR de la salle (imprimante des tickets)</button></div></div>`).join('');
  return `<div class="row" style="margin-bottom:12px"><p class="muted grow">Les clients scannent le QR de leur table et commandent depuis leur téléphone. Rien n’est imprimé en cuisine tant qu’un serveur, le maître d’hôtel ou un caissier n’a pas accepté.</p><button class="btn dark" onclick="A.qrSave()">Enregistrer</button></div>
  <div class="cols"><div class="panel"><h3>Activation</h3>
    <p>${c.actif ? (enLigne ? '🟢 En ligne : les clients peuvent commander' + (Q.sync.secours ? ' (par le relais de secours)' : '') : '🟠 Activé mais relais injoignable' + (Q.sync.erreur ? ' : ' + esc(Q.sync.erreur) : '')) : '⚪ Désactivé : les clients voient seulement la carte'}</p>
    <label class="chk"><input type="checkbox" ${c.actif ? 'checked' : ''} onchange="adm.qrCfg.actif=this.checked"> Accepter les commandes des clients</label>
    <label class="chk"><input type="checkbox" ${c.testCocktail ? 'checked' : ''} onchange="adm.qrCfg.testCocktail=this.checked"> Test cocktail signature à la validation du panier</label>
    ${Q.testCocktail?.some(g => g.paniers) ? `<div class="panel"><h3>Test cocktail signature</h3><table class="l"><tr><th>Groupe</th><th>Paniers</th><th>Commandes acceptées</th><th>Avec cocktail</th><th>Panier moyen accepté</th></tr>${Q.testCocktail.map(g => `<tr><td>${g.groupe === 'cocktail' ? 'Suggestion cocktail' : 'Témoin'}</td><td>${g.paniers}</td><td>${g.commandes}</td><td>${g.cocktails}</td><td>${g.commandes ? da(Math.round(g.net / g.commandes)) : '—'}</td></tr>`).join('')}</table></div>` : ''}
    ${Q.suiviSuggestions?.length ? `<div class="panel"><h3>Suggestions QR · 200 paniers maximum sur 14 jours</h3><table class="l"><tr><th>Salle</th><th>Article</th><th>Affichages</th><th>Clics</th><th>Ajouts</th><th>Acceptés en caisse</th></tr>${Q.suiviSuggestions.map(r => `<tr><td>${esc(r.salle)}</td><td>${esc(r.nom)}</td><td>${r.affichages}</td><td>${r.clics}</td><td>${r.ajouts}</td><td>${r.acceptes}</td></tr>`).join('')}</table></div>` : ''}
    ${Q.retoursEssais?.length ? `<div class="panel"><h3>Retours de dégustation</h3>${Q.retoursEssais.map(r => `<p><b>${esc(r.nom)}</b> · Table ${esc(r.table)}<br>${esc(r.texte)}</p>`).join('')}</div>` : ''}
    <label class="chk"><input type="checkbox" ${c.essais ? 'checked' : ''} onchange="adm.qrCfg.essais=this.checked"> Activer les deux avant-premières QR · une portion par plat</label>
    <label class="chk"><input type="checkbox" ${c.son !== false ? 'checked' : ''} onchange="adm.qrCfg.son=this.checked"> Son à chaque nouvelle commande</label>
    <div class="field"><label>Adresse du relais (fournie par Claude)</label><input value="${esc(c.relais)}" placeholder="https://…" oninput="adm.qrCfg.relais=this.value.trim()" onchange="adm.qrCfg.relais=this.value.trim()"></div>
    <div class="field"><label>Clé secrète du relais</label><div style="display:flex;gap:8px"><input id="qrSecret" type="text" style="flex:1" value="${esc(c.secret)}" autocomplete="off" autocapitalize="off" spellcheck="false" oninput="adm.qrCfg.secret=this.value.trim()" onchange="adm.qrCfg.secret=this.value.trim()"><button type="button" class="btn" onclick="(async()=>{try{const t=(await navigator.clipboard.readText()||'').trim();if(!t){toast('Rien à coller : le presse-papiers est vide.', true);return;}const i=document.getElementById('qrSecret');i.value=t;adm.qrCfg.secret=t;}catch(e){toast('Collage impossible : '+e.message, true);}})()">📋 Coller</button></div></div>
    <div class="field"><label>Montant maximum sans alerte (DA)</label><input type="number" value="${esc(c.montantMax)}" onchange="adm.qrCfg.montantMax=+this.value"></div></div>
  <div class="panel"><h3>Horaires des commandes</h3>${h('ouverture', 'Ouverture (sauf vendredi)')}${h('ouvertureVendredi', 'Ouverture le vendredi')}${h('derniereCommande', 'Dernière commande')}
    <p class="muted">Par univers de la carte (en dehors, ces plats sont grisés sur le téléphone) :</p>${hor}</div></div>
  <p class="muted">Toucher une table pour la mettre en pause (plus de commandes depuis son QR) ou la réactiver.</p>${salles}
  <div class="panel"><h3>Dernières demandes</h3><table class="tbl"><tr><th>Heure</th><th>Table</th><th>Type</th><th>Statut</th><th>Montant</th><th>Par</th></tr>
    ${Q.historique.map(x => `<tr><td>${hm(x.recu)}</td><td>${esc(x.salle)} ${esc(x.table || '')}</td><td>${x.type === 'addition' ? 'Addition' : 'Commande'}</td><td>${STAT[x.statut] || x.statut}${x.motif ? ' — ' + esc(x.motif) : ''}</td><td>${x.type === 'addition' ? '' : da(x.montant)}</td><td>${esc(x.par)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">Aucune pour l’instant</td></tr>'}</table></div>`;
}
function admJournal() {
  if (!adm.journal) return '<p>Chargement…</p>';
  return `<div class="panel"><h3>Journal des actions (500 dernières)</h3><table class="l"><tr><th>Date</th><th>Qui</th><th>Action</th><th>Détail</th></tr>
  ${adm.journal.map(j => `<tr><td style="white-space:nowrap">${new Date(j.ts).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</td><td>${esc(j.user)}</td><td>${esc(j.action)}</td><td class="muted">${esc(j.detail)}</td></tr>`).join('')}</table></div>`;
}

// ------------------------------------------------------------ Fenêtres
function modal(html, wide) { const m = $('#modal'); m.innerHTML = `<div class="mbox ${wide === 'full' ? 'full' : wide ? 'wide' : ''}">${html}</div>`; m.hidden = false; }
// 3.14.2 : les fenêtres « OK / Annuler » de Windows (confirm) sont remplacées par une fenêtre de la caisse.
// Sous Electron/Windows, après un confirm() natif, les champs ne prenaient plus le clavier (impossible d'écrire
// le nom d'un client dans une réservation, par exemple) jusqu'au redémarrage de la caisse.
function demander(msg) {
  return new Promise(res => {
    let d = document.getElementById('dlg');
    if (!d) { d = document.createElement('div'); d.id = 'dlg'; document.body.appendChild(d); }
    d.innerHTML = `<div class="mbox"><p style="font-size:20px;margin:4px 0 18px">${esc(msg)}</p><div class="mf"><button class="btn big" data-r="0">Non</button><button class="btn dark big" data-r="1">Oui</button></div></div>`;
    d.hidden = false;
    d.onclick = e => { const b = e.target.closest('button[data-r]'); if (!b) return; d.hidden = true; d.innerHTML = ''; res(b.dataset.r === '1'); };
  });
}
function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; const dl = document.getElementById('dlg'); if (dl) { dl.hidden = true; dl.innerHTML = ''; } window.__pinCb = null; window.__badgeCapture = null; }
$('#modal').addEventListener('pointerdown', e => { if (e.target.id === 'modal') closeModal(); });
const mh = t => `<div class="mh"><h2>${t}</h2><button class="x" onclick="A.close()">×</button></div>`;

function numpad(id, onchange) {
  window.__np = window.__np || {};
  window.__np[id] = onchange;
  return `<div class="npad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '00', 0, '⌫'].map(k => `<button onclick="A.np('${id}','${k}')">${k}</button>`).join('')}</div>`;
}
const npv = {};

// code OU badge du responsable
function askPin(titre, cb, qui) {
  let p = '';
  const draw = () => { modal(mh(titre) + `<p class="muted">${qui || 'Badge ou code du responsable'}</p><div class="amount">${'•'.repeat(p.length) || '&nbsp;'}</div>
    <div class="npad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, 'C', 0, 'OK'].map(k => `<button onclick="A.pinK('${k}')">${k}</button>`).join('')}</div>`); window.__pinCb = done; };
  const done = v => { window.__pinCb = null; cb(v); };
  A.pinK = k => { if (k === 'C') p = ''; else if (k === 'OK') { done(p); return; } else if (p.length < 6) p += k; draw(); };
  draw();
}

// ------------------------------------------------------------ Actions
const A = window.A = {
  // ---- commandes QR
  async qrSave() { const r = await act(() => api('/api/qr/reglages', adm.qrCfg)); if (r) { toast('Réglages QR enregistrés ✓'); A.atab('qr'); } },
  async qrPause(jeton, pause) { const r = await act(() => api('/api/qr/pause', { jeton, pause })); if (r) A.atab('qr'); },
  async qrImprimer(salle) { const r = await act(() => api('/api/qr/imprimer', { salle })); if (r) { showErrs(r); if (!r.erreurs.length) toast(r.nb + ' QR imprimés ✓'); } },
  qrToggle() { S.qr.ouvert = !S.qr.ouvert; S.qr.refus = null; render(); },
  qrRetirer(id, i) { const r = S.qr.retirer[id] = S.qr.retirer[id] || []; const k = r.indexOf(i); if (k >= 0) r.splice(k, 1); else r.push(i); render(); },
  qrRefus(id) { S.qr.refus = id; render(); },
  async qrAccepter(id, pin) {
    try {
      const r = await api('/api/qr/accepter', { id, retirer: S.qr.retirer[id] || [], pin });
      delete S.qr.retirer[id]; if (pin !== undefined) closeModal();
      showErrs(r); if (!r.erreurs || !r.erreurs.length) toast(r.cmdId ? 'Commande acceptée, bons imprimés ✓' : 'Addition imprimée ✓');
      refresh();
    } catch (e) {
      if (/réservée/.test(e.message) && pin === undefined) return askPin('Table réservée : accord du caissier', v => A.qrAccepter(id, v), 'Badge ou code d’un caissier');
      if (pin !== undefined) closeModal();
      toast(e.message, true, 6000); refresh();
    }
  },
  async qrRefuser(id, motif) { const r = await act(() => api('/api/qr/refuser', { id, motif })); if (r) { S.qr.refus = null; toast(motif ? 'Commande refusée' : 'C’est noté'); refresh(); } },
  async qrVuImpr(id) { await act(() => api('/api/qr/vu-impression', { id })); refresh(); },
  async qrReimprimer(id) { const r = await act(() => api('/api/qr/reimprimer', { id })); if (r) { showErrs(r); if (!r.erreurs.length) toast('Bons manquants réimprimés ✓'); refresh(); } },
  pin(k) {
    clearTimeout(S._auto);
    const validation = S._pinValidation = {};
    if (k === 'C') pin = '';
    else if (k === 'OK') {
      if (pin.length < 4) return;
      return S.pointage ? pointer({ pin }) : login();
    } else if (pin.length < 6) pin += k;
    render();
    if (pin.length < 4 || !/^\d$/.test(k)) return;
    const essai = pin;
    const pointage = S.pointage;
    const autorisation = S.pointageAutorisation;
    const courant = () => S._pinValidation === validation && S.view === 'login'
      && pin === essai && S.pointage === pointage && S.pointageAutorisation === autorisation;
    S._auto = setTimeout(async () => {
      if (!courant()) return;
      const r = await fetch('/api/code-valide', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: essai }) }).then(x => x.json()).catch(() => ({ erreur: 'Pas de connexion avec la caisse principale' }));
      if (!courant()) return;
      if (r.ok) return pointage ? pointer({ pin: essai }) : login({ pin: essai });
      const l = $('#lerr');
      if (!l) return;
      if (r.erreur) l.textContent = r.erreur;
      else if (r.confirmer) l.textContent = 'Appuyez sur Entrer pour valider ce code, ou continuez la saisie.';
      else if (r.impasse) {
        pin = ''; render(); $('#lerr').textContent = 'Code incorrect, retapez-le';
      }
    }, 250);
  },
  pinTouch(k) { A.pin(k); },
  reporterRase() { act(async () => { await api('/api/rase-auto/reporter', {}); toast('Rase reportée de 30 minutes'); await refresh(); }); },
  modePointage(on) { S.pointage = !!on; S.pointageAutorisation = null; S.ptAvant = false; S.ptType = null; S.ptLibre = null; clearTimeout(S._autorisationTimer); S.pointeMsg = null; pin = ''; render(); if (on) majPointageLibre(); },
  codeChanger(id) {
    const x = (S.codes || []).find(y => y.id === id); if (!x) return;
    modal(mh('Nouveau code pour ' + esc(x.nom)) + `<div class="field"><label>Nouveau code (4 à 6 chiffres)</label><input id="cd-pin" type="number" inputmode="numeric" autocomplete="off"></div>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.codeEnregistrer('${jsq(id)}')">Enregistrer</button></div>`);
  },
  codeNouveau() {
    const postes = ['serveur', 'maitre', 'caissier', 'cuisine'].filter(r => r !== 'caissier' || ['caissier', 'admin'].includes(S.etat.user.role));
    modal(mh('Nouvel employé') + `<div class="field"><label>Prénom</label><input id="cd-nom" type="text" autocomplete="off"></div>
      <div class="field"><label>Poste</label><select id="cd-role">${postes.map(r => `<option value="${r}">${ROLE[r]}</option>`).join('')}</select></div>
      <div class="field"><label>Code (4 à 6 chiffres)</label><input id="cd-pin" type="number" inputmode="numeric" autocomplete="off"></div>
      <div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.codeEnregistrer()">Créer</button></div>`);
  },
  codeEnregistrer(id) {
    const pin = String(($('#cd-pin') || {}).value || '').trim();
    const body = id ? { id, pin } : { nom: ($('#cd-nom') || {}).value || '', role: ($('#cd-role') || {}).value, pin };
    act(async () => {
      const r = await api('/api/equipe/code', body);
      closeModal(); vkbCacher();
      S.codes = await api('/api/equipe/codes');
      toast((id ? 'Nouveau code enregistré pour ' : 'Employé créé : ') + r.nom + ' ✓');
      render();
    });
  },
  async logout() { if (S.draft.length && !await demander('Des articles ne sont pas envoyés. Sortir quand même ?')) return; logout(); },
  close: closeModal,
  async go(v) {
    if (S.view === 'commande' && S.draft.length && v !== 'commande') { if (!await demander('Des articles ne sont pas encore envoyés. Les abandonner ?')) return; }
    if (v !== 'commande') { S.draft = []; S.cmdId = null; S.search = ''; S.sel = null; S.qty = ''; }
    S.view = v;
    if (v === 'caisse') await loadCaisse();
    if (v === 'resa') await loadResa();
    if (v === 'codes') { S.codes = await act(() => api('/api/equipe/codes')); }
    if (v === 'admin') { adm = {}; A.atab(S.adminTab); return; }
    render();
  },
  salle(id) { S.salle = id; localStorage.setItem('mb_salle', id); render(); },
  ouvrir(t) {
    const rs = resaBloquante(S.salle, t);
    let n = rs ? rs.couverts : 2;
    const draw = () => modal(mh('Table ' + esc(t)) + `${rs ? `<p class="pill warn" style="display:block;padding:10px 12px;border-radius:10px;font-size:15px">🔒 Table réservée à <b>${rs.heure.replace(':', 'h')}</b> pour <b>${esc(rs.nom)}</b> (${rs.couverts} pers.). ${peut('caissier') ? 'Ouvrez-la seulement si ce sont ces clients.' : 'Seul un caissier peut l’ouvrir : il faudra son badge ou son code.'}</p>` : ''}<p class="muted">Nombre de couverts</p><div class="qty"><button onclick="A.cv(-1)">−</button><span>${n}</span><button onclick="A.cv(1)">+</button></div>
      <div class="chips" style="justify-content:center">${[1, 2, 3, 4, 5, 6, 8, 10].map(k => `<button class="chip ${k === n ? 'on' : ''}" onclick="A.cvs(${k})">${k}</button>`).join('')}</div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.ok()">Ouvrir la table</button></div>`);
    A.cv = d => { n = Math.max(1, Math.min(99, n + d)); draw(); };
    A.cvs = k => { n = k; draw(); };
    A.ok = (pinC) => {
      if (rs && !peut('caissier') && pinC === undefined) return askPin('Table réservée : accord du caissier', v => A.ok(v), 'Badge ou code d’un caissier');
      return act(async () => { let c; try { c = await api('/api/commande/ouvrir', { salle: S.salle, table: t, couverts: n, pin: pinC }); } catch (e) { if (pinC !== undefined) closeModal(); throw e; } closeModal(); if (!S.etat.commandes.find(x => x.id === c.id)) S.etat.commandes.push(c); A.voir(c.id); });
    };
    draw();
  },
  comptoir() { act(async () => { const c = await api('/api/commande/ouvrir', { salle: 'comptoir', table: 'Comptoir', couverts: 1 }); S.etat.commandes.push(c); S.salle = 'emporter'; A.voir(c.id); }); },
  voir(id) {
    S.cmdId = id; S.draft = []; S.envoiOperation = null; S.search = ''; S.sel = null; S.qty = ''; S.view = 'commande';
    const brouillon = brouillonsVerrouilles.get(S.etat.user.id);
    if (brouillon?.table === id) {
      S.draft = brouillon.lignes;
      S.envoiOperation = brouillon.envoi;
      brouillonsVerrouilles.delete(S.etat.user.id);
    }
    render();
  },
  cat(id) { S.cat = id; S.search = ''; render(); },
  search(v) { S.search = v; render(); const i = $('#srch'); if (i) { i.focus(); i.setSelectionRange(v.length, v.length); } },
  nq(k) { if (k === 'C') { S.qty = ''; S.sel = null; } else if (S.qty.length < 2) S.qty = (S.qty + k).replace(/^0+/, ''); render(); },
  add(pid) {
    const p = prod(pid);
    if (estLibre(p)) return A.feuille(null, { pid, qte: 1, note: '', opts: [], suite: null, emporter: false }, true);
    if (p.stock === 0) return toast(p.nom + ' est épuisé', true);
    const n = Math.max(1, +S.qty || 1); S.qty = '';
    const deja = S.draft.filter(d => d.pid === pid).reduce((s, d) => s + d.qte, 0);
    if (p.stock > 0 && deja + n > p.stock) return toast('Il ne reste que ' + p.stock + ' « ' + p.nom + ' »', true);
    const groupes = (p.options || []).map(id => (S.etat.options || []).find(g => g.id === id)).filter(Boolean);
    if (groupes.length) return A.choixOptions(p, n, groupes);
    const last = S.draft[S.draft.length - 1];
    if (last && last.pid === pid && !last.note && !(last.opts || []).length && last.suite == null) last.qte += n; else S.draft.push({ pid, qte: n, note: '', opts: [], suite: null });
    S.sel = { t: 'd', i: S.draft.length - 1 };
    render();
  },
  choixOptions(p, n, groupes) {
    const sel = {};
    const ok = () => groupes.every(g => !g.obligatoire || (sel[g.id] || []).length) && (p.id !== 'supplement-fixe' || !!libre.trim());
    const draw = () => modal(mh(esc(p.nom) + (n > 1 ? ' × ' + n : '')) + groupes.map(g => `<p class="muted" style="margin:10px 0 0">${esc(g.nom)}${g.obligatoire ? ' <b style="color:var(--bad)">*</b>' : ''}${g.multiple ? ' (plusieurs possibles)' : ''}</p>
      <div class="chips">${g.choix.map((ch, i) => `<button class="chip big ${(sel[g.id] || []).includes(i) ? 'on' : ''}" onclick="A.och('${g.id}',${i})">${esc(ch.nom)}${ch.prix ? ' <small>+' + fmt(ch.prix) + '</small>' : ''}</button>`).join('')}</div>`).join('') +
      `<div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark big" ${ok() ? '' : 'disabled'} onclick="A.ook()">Ajouter</button></div>`);
    A.och = (gid, i) => { const g = groupes.find(x => x.id === gid); const a = sel[gid] || []; if (g.multiple) { const j = a.indexOf(i); if (j >= 0) a.splice(j, 1); else a.push(i); sel[gid] = a; } else sel[gid] = a[0] === i && !g.obligatoire ? [] : [i]; if (!g.multiple && groupes.length === 1 && ok()) return A.ook(); draw(); };
    A.ook = () => { const opts = []; for (const g of groupes) for (const i of sel[g.id] || []) opts.push({ g: g.id, i }); S.draft.push({ pid: p.id, qte: n, note: '', opts, suite: null }); S.sel = { t: 'd', i: S.draft.length - 1 }; closeModal(); render(); };
    draw();
  },
  suite() {
    if (!S.sel || S.sel.t !== 'd') return toast('Touchez d’abord un article pas encore envoyé, puis « Suite » pour choisir quand il part (Direct, Entrées, Plats, Desserts).', true, 5000);
    const d = S.draft[S.sel.i]; d.suite = (suiteDraft(d) + 1) % 4; render();
  },
  async reclamer() {
    const c = cmd(); const r = await act(() => api('/api/commande/reclamer', { id: c.id }));
    if (r) { showErrs(r); if (!r.erreurs.length) toast('Réclame envoyée : ' + r.suite + ' ✓'); refresh(); }
  },
  message() {
    const c = cmd(); let texte = '', poste = 'tous';
    const rapides = ['Presser la table', 'Client pressé', 'Allergie, voir le serveur', 'Retirer la sauce', 'Envoyer les desserts', 'Annuler la suite'];
    const draw = () => modal(mh('Message · Table ' + esc(c.table)) + `<div class="chips">${[['tous', 'Tous'], ...postes()].map(([k, p]) => `<button class="chip ${poste === k ? 'on' : ''}" onclick="A.mp('${k}')">${esc(k === 'tous' ? 'Tous les postes' : p.nom)}</button>`).join('')}</div>
      <div class="chips">${rapides.map(m => `<button class="chip" onclick="A.mt('${jsq(m)}')">${m}</button>`).join('')}</div>
      <div class="field"><input id="msg" value="${esc(texte)}" placeholder="Votre message…" oninput="A.mtx(this.value)"></div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.mgo()">Envoyer</button></div>`);
    A.mp = k => { poste = k; draw(); }; A.mt = m => { texte = m; draw(); }; A.mtx = v => { texte = v; };
    A.mgo = () => act(async () => { const r = await api('/api/commande/message', { id: c.id, poste, texte }); closeModal(); showErrs(r); if (!r.erreurs.length) toast('Message envoyé ✓'); });
    draw();
  },
  servi() { const c = cmd(); act(async () => { await api('/api/commande/servi', { id: c.id }); refresh(); }); },
  ruptures(poste) { rupturesModal(poste); },
  stk(pid, v) { act(async () => { if (v !== null && (v === '' || isNaN(+v))) return toast('Tapez une quantité', true); const r = await api('/api/produit/stock', { pid, stock: v === null ? null : +v }); const p = prod(pid); p.stock = r.stock; toast(p.nom + ' : ' + (r.stock === null ? 'disponible' : r.stock === 0 ? 'épuisé' : 'reste ' + r.stock)); if (S.etat.rupturesAFaire) render(); else rupturesModal(S._rupPoste); }); },
  resaAppel(id, resultat) { act(async () => { await api('/api/reservation/appel', { id, resultat }); await refresh(); }); },
  async resaAnnulerObl(id) { if (await demander('Annuler cette réservation ?')) act(async () => { await api('/api/reservation/statut', { id, statut: 'annulee' }); await refresh(); toast('Réservation annulée'); }); },
  resaValiderJour() { act(async () => { await api('/api/reservations/valider', {}); await refresh(); toast('Réservations du jour vérifiées ✓'); }); },
  rupValider() { act(async () => { await api('/api/ruptures/valider', {}); await refresh(); toast('Ruptures du jour enregistrées ✓'); }); },
  kPoste(k) { S.kdsPoste = k; localStorage.setItem('mb_kds', k); render(); },
  kPret(id) { act(async () => { await api('/api/kds/pret', { id }); await loadKds(); render(); }); },
  kRappel(id) { act(async () => { await api('/api/kds/rappel', { id }); await loadKds(); render(); }); },
  async rapportX() { const r = await act(() => api('/api/rapport-x', {})); if (r) { showErrs(r); if (!r.erreurs.length) toast('Rapport X imprimé ✓'); } },
  selD(i) { if (S.sel && S.sel.t === 'd' && S.sel.i === i) return A.editDraft(i); S.sel = { t: 'd', i }; render(); },
  selS(id) { const l = cmd().lignes.find(x => x.id === id); if (S.sel && S.sel.t === 's' && S.sel.id === id && l && !l.annule && !l.paye) return A.ligneEnvoyee(id); S.sel = { t: 's', id }; render(); },
  note() {
    if (S.sel && S.sel.t === 'd') return A.editDraft(S.sel.i);
    if (S.sel && S.sel.t === 's') return toast('La note se met avant d’envoyer : cet article est déjà parti en cuisine.', true);
    if (S.draft.length) return A.editDraft(S.draft.length - 1);
    toast('Touchez d’abord un article de la commande.', true);
  },
  annuler() {
    if (S.sel && S.sel.t === 'd') { const d = S.draft[S.sel.i]; const n = +S.qty || d.qte; S.qty = ''; if (n >= d.qte) S.draft.splice(S.sel.i, 1); else d.qte -= n; S.sel = null; return render(); }
    if (S.sel && S.sel.t === 's') { const l = cmd().lignes.find(x => x.id === S.sel.id); if (l && !l.annule && !l.paye && Date.now() - l.envoye > 0) return A.annLigne(S.sel.id); }
    if (S.sel && S.sel.t === 's') return A.annLigne(S.sel.id);
    toast('Touchez d’abord la ligne à annuler.', true);
  },
  editDraft(i) {
    const d = S.draft[i], p = prod(d.pid);
    const notes = ['Saignant', 'À point', 'Bien cuit', 'Sans sauce', 'Sauce à part', 'Sans oignon', 'Sans gluten', 'Allergie', 'Peu épicé', 'Sans glaçons', 'À emporter', 'En même temps', 'Après les entrées'];
    const draw = () => modal(mh(esc(p.nom)) + `<div class="qty"><button onclick="A.dq(-1)">−</button><span>${d.qte}</span><button onclick="A.dq(1)">+</button></div>
      <p class="muted">Remarque pour la cuisine / le comptoir</p><div class="chips">${notes.map(n => `<button class="chip ${d.note.split(', ').includes(n) ? 'on' : ''}" onclick="A.dn('${jsq(n)}')">${n}</button>`).join('')}</div>
      <div class="field"><input id="note" value="${esc(d.note)}" placeholder="Autre remarque…" oninput="A.dnt(this.value)"></div>
      <div class="mf"><button class="btn bad" onclick="A.drm()">Retirer</button><button class="btn dark" onclick="A.close();A.rr()">OK</button></div>`);
    A.dq = k => { d.qte = Math.max(1, d.qte + k); draw(); };
    A.dn = n => { const parts = d.note ? d.note.split(', ') : []; const j = parts.indexOf(n); if (j >= 0) parts.splice(j, 1); else parts.push(n); d.note = parts.join(', '); draw(); };
    A.dnt = v => { d.note = v; };
    A.drm = () => { S.draft.splice(i, 1); S.sel = null; closeModal(); render(); };
    draw();
  },
  rr() { render(); },
  async envoyer() {
    const c = cmd(); if (!c || !S.draft.length || S.envoiEnCours) return;
    const token = S.token;
    const utilisateur = S.etat.user.id;
    S.envoiEnCours = true;
    let r;
    const corps = avecOperation(S.envoiOperation ||= {}, { id: c.id, lignes: S.draft.slice() });
    try { r = await act(() => api('/api/commande/envoyer', corps)); }
    finally { S.envoiEnCours = false; }
    if (!r) return;
    if (brouillonsVerrouilles.get(utilisateur)?.envoi?.operation === corps.operation) brouillonsVerrouilles.delete(utilisateur);
    if (S.token !== token || S.cmdId !== c.id) return;
    // 3.7.7 : la commande est enregistrée → on sort TOUJOURS de la table (demande du gérant).
    // Si une imprimante n'a pas répondu, une fenêtre le dit clairement avec un bouton pour réimprimer les bons.
    S.envoiOperation = null; S.draft = []; S.sel = null; S.qty = '';
    closeModal(); S.view = 'tables'; S.cmdId = null;
    // 3.13.2 : tout s'est bien imprimé → retour à l'écran du code (sauf caissier/responsable à la caisse principale).
    const role = S.etat.user.role;
    if (!r.erreurs.length && (!CAISSE_PRINCIPALE || role === 'serveur' || role === 'maitre')) { logout(); toast('Commande envoyée ✓'); refresh(); return; }
    render();
    if (!r.erreurs.length) toast('Commande envoyée ✓');
    else {
      modal(mh('⚠ Commande enregistrée, mais impression à vérifier') + `<p>${r.erreurs.map(esc).join('<br>')}</p>
        <p class="muted">La commande de la table ${esc(c.table)} est bien enregistrée. Vérifiez que la cuisine a reçu le bon.</p>
        <div class="mf"><button class="btn" onclick="A.close()">OK</button><button class="btn dark" onclick="A.rebonsTable('${jsq(c.id)}')">Réimprimer les bons</button></div>`);
    }
    refresh();
  },
  ligneEnvoyee(id) {
    const c = cmd(), l = c.lignes.find(x => x.id === id);
    if (!l || l.annule || l.paye) return;
    modal(mh(l.qte + ' × ' + esc(l.nom)) + `<p class="muted">Envoyé à ${hm(l.envoye)}${l.note ? ' · ' + esc(l.note) : ''}</p>
      <div class="mf" style="flex-direction:column"><button class="btn" onclick="A.offrir('${id}')">${l.offert ? 'Ne plus offrir' : 'Offrir cet article'}</button><button class="btn bad" onclick="A.annLigne('${id}')">Annuler cet article</button><button class="btn ghost" onclick="A.close()">Fermer</button></div>`);
  },
  offrir(id) { const c = cmd(); askPin('Offrir un article', p => act(async () => { await api('/api/commande/offrir-ligne', { id: c.id, ligne: id, pin: p }); closeModal(); toast('C’est noté'); refresh(); })); },
  annLigne(id) {
    const c = cmd(), l = c.lignes.find(x => x.id === id);
    if (!l || l.annule) return toast('Cet article est déjà annulé.', true);
    if (l.paye) return toast('Cet article est déjà payé.', true);
    let q = Math.min(l.qte, +S.qty || l.qte), motif = ''; S.qty = '';
    const draw = () => modal(mh('Annuler ' + esc(l.nom)) + (l.qte > 1 ? `<p class="muted">Combien ?</p><div class="qty"><button onclick="A.aq(-1)">−</button><span>${q}</span><button onclick="A.aq(1)">+</button></div>` : '') +
      `<p class="muted">Motif</p><div class="chips">${S.etat.config.motifsAnnulation.map(m => `<button class="chip ${m === motif ? 'on' : ''}" onclick="A.am('${jsq(m)}')">${esc(m)}</button>`).join('')}</div>
      <div class="mf"><button class="btn" onclick="A.close()">Retour</button><button class="btn bad" ${motif ? '' : 'disabled'} onclick="A.ago()">Continuer</button></div>`);
    A.aq = d => { q = Math.max(1, Math.min(l.qte, q + d)); draw(); };
    A.am = m => { motif = m; draw(); };
    A.ago = () => (peut('caissier') ? (f => f('')) : f => askPin('Annulation par un caissier', f, 'Badge ou code d’un caissier'))(p => act(async () => { const r = await api('/api/commande/annuler-ligne', { id: c.id, ligne: id, qte: q, motif, pin: p }); closeModal(); S.sel = null; showErrs(r); if (!r.erreurs.length) toast('Article annulé, bon d’annulation imprimé'); refresh(); }));
    draw();
  },
  async addition() { const c = cmd(); if (S.draft.length) return toast('Envoyez d’abord la commande.', true); const r = await act(() => api('/api/commande/addition', { id: c.id })); if (r) { showErrs(r); if (!r.erreurs.length) toast('Addition imprimée à la caisse ✓'); refresh(); } },
  plus() {
    modal(mh('Options de la table') + `<div class="mf" style="flex-direction:column">
      ${peut('caissier') ? `<button class="btn" onclick="A.chServeur()">Changer de serveur</button>` : ''}
      <button class="btn" onclick="A.rebons()">Réimprimer les bons</button>
      ${enAttente(cmd()).length ? '<button class="btn" onclick="A.toutEnvoyer()">Tout lancer maintenant (sans attendre)</button>' : ''}
      <button class="btn bad" onclick="A.fermerVide()">Fermer la table (vide)</button>
      <button class="btn ghost" onclick="A.close()">Fermer</button></div>`);
  },
  transfert() {
    const c = cmd(); let salle = S.etat.config.salles.some(x => x.id === c.salle) ? c.salle : (S.salle && S.etat.config.salles.some(x => x.id === S.salle) ? S.salle : S.etat.config.salles[0].id);
    const draw = () => { const s = S.etat.config.salles.find(x => x.id === salle); modal(mh(c.salle === 'emporter' ? 'Passer sur une table (sur place)' : 'Transférer vers…') + `<div class="chips">${S.etat.config.salles.map(x => `<button class="chip ${x.id === salle ? 'on' : ''}" onclick="A.ts('${x.id}')">${esc(x.nom)}</button>`).join('')}</div>
      <p class="muted">Les tables en noir sont occupées : si vous en choisissez une, les deux tables sont regroupées.</p>
      <div class="chips">${s.tables.map(t => { const occ = S.etat.commandes.find(k => k.salle === salle && k.table === t.n && k.id !== c.id); return `<button class="chip ${occ ? 'on' : ''}" onclick="A.tt('${jsq(t.n)}')">${esc(t.n)}</button>`; }).join('')}</div>`, true); };
    A.ts = id => { salle = id; draw(); };
    A.tt = t => act(async () => {
      const occupee = S.etat.commandes.some(k => k.salle === salle && k.table === t && k.id !== c.id);
      if (occupee && !await demander('Regrouper ces deux tables ?')) return;
      const r = await api('/api/commande/modifier', { id: c.id, salle, table: t, confirmerFusion: occupee }); closeModal(); S.cmdId = r.id; S.salle = salle; if (r.erreurs && r.erreurs.length) showErrs(r); else toast(c.salle === 'emporter' ? 'Commande passée sur la table ' + t + ' ✓' : 'Table transférée ✓'); refresh(); });
    draw();
  },
  couverts() { const c = cmd(); let n = c.couverts; const draw = () => modal(mh('Couverts') + `<div class="qty"><button onclick="A.cv(-1)">−</button><span>${n}</span><button onclick="A.cv(1)">+</button></div><div class="mf"><button class="btn dark" onclick="A.ok()">OK</button></div>`); A.cv = d => { n = Math.max(1, n + d); draw(); }; A.ok = () => act(async () => { await api('/api/commande/modifier', { id: c.id, couverts: n }); closeModal(); refresh(); }); draw(); },
  chServeur() { const c = cmd(); modal(mh('Serveur de la table') + `<div class="chips">${S.etat.users.filter(u => u.actif).map(u => `<button class="chip ${u.id === c.serveurId ? 'on' : ''}" onclick="A.cs('${u.id}')">${esc(u.nom)}</button>`).join('')}</div>`); A.cs = id => act(async () => { await api('/api/commande/modifier', { id: c.id, serveurId: id }); closeModal(); refresh(); }); },
  async rebonsTable(id) { const r = await act(() => api('/api/commande/reimprimer-bons', { id })); if (r) { closeModal(); showErrs(r); if (!r.erreurs.length) toast('Bons réimprimés ✓'); } },
  async rebons() { const c = cmd(); const r = await act(() => api('/api/commande/reimprimer-bons', { id: c.id })); if (r) { closeModal(); showErrs(r); if (!r.erreurs.length) toast('Bons réimprimés ✓'); } },
  async toutEnvoyer() { const c = cmd(); closeModal(); while (enAttente(c).length) { const r = await act(() => api('/api/commande/reclamer', { id: c.id })); if (!r) break; showErrs(r); await refresh(); if (!cmd()) break; Object.assign(c, cmd()); } toast('Toutes les suites sont lancées ✓'); },
  fermerVide() { const c = cmd(); act(async () => { await api('/api/commande/fermer-vide', { id: c.id }); closeModal(); S.draft = []; S.view = 'tables'; S.cmdId = null; refresh(); }); },

  // Séparation : choisir les articles que ce client paie
  separer() {
    const c = cmd();
    if (S.draft.length) return toast('Envoyez d’abord la commande.', true);
    const ls = c.lignes.filter(l => !l.annule && !l.paye);
    const pick = {};
    const tot = () => ls.reduce((s, l) => s + (pick[l.id] || 0) * (l.offert ? 0 : l.prix), 0);
    const draw = () => modal(mh('Séparation de l’addition') + `<p class="muted">Touchez les articles que ce client paie (plusieurs fois s’il y en a plusieurs).</p>
      <table class="l sepa">${ls.map(l => `<tr><td><button class="btn sm" onclick="A.sp('${l.id}',-1)">−</button></td><td class="num" style="width:70px;text-align:center"><b>${pick[l.id] || 0}</b> / ${l.qte}</td><td onclick="A.sp('${l.id}',1)" style="cursor:pointer">${esc(l.nom)}</td><td class="r num">${l.offert ? 'offert' : fmt(l.prix)}</td><td><button class="btn sm" onclick="A.sp('${l.id}',1)">+</button></td></tr>`).join('')}</table>
      <div class="row" style="margin-top:8px"><button class="btn sm" onclick="A.spAll()">Tout</button><button class="btn sm ghost" onclick="A.spNone()">Rien</button><span class="grow"></span><b class="num" style="font-size:22px">${da(tot())}</b></div>
      <div class="mf"><button class="btn" onclick="A.close()">Retour</button>${['especes', 'cheque', 'tpe'].map(m => `<button class="btn ok" ${tot() > 0 ? '' : 'disabled'} onclick="A.spGo('${m}')">${MODES[m]}</button>`).join('')}</div>`, true);
    A.sp = (id, d) => { const l = ls.find(x => x.id === id); pick[id] = Math.max(0, Math.min(l.qte, (pick[id] || 0) + d)); draw(); };
    A.spAll = () => { ls.forEach(l => (pick[l.id] = l.qte)); draw(); };
    A.spNone = () => { ls.forEach(l => (pick[l.id] = 0)); draw(); };
    A.spGo = m => { const sel = ls.filter(l => pick[l.id] > 0).map(l => ({ id: l.id, qte: pick[l.id], nom: l.nom, prix: l.prix, offert: l.offert })); A.encaisser(m, sel); };
    draw();
  },

  encaisser(mode, partie, avecRemise) {
    const c = cmd();
    if (S.draft.length) return toast('Envoyez d’abord la commande (bouton Commande).', true);
    const lignes = partie || c.lignes.filter(l => !l.annule && !l.paye);
    const total = lignes.reduce((s, l) => s + (l.offert ? 0 : l.qte * l.prix), 0);
    const patron = c.salle !== 'comptoir' && c.salle !== 'emporter' && String(c.table) === String(S.etat.config.tablePatron);
    const st = { mode: patron ? 'offert' : (mode || 'especes'), saisie: '', pays: [], societe: '', reference: '', remise: null, pin: '', imprimer: !!S.etat.config.ticketAuto, motif: patron ? 'Table ' + c.table + ' offerte' : '' };
    const net = () => st.mode === 'offert' ? 0 : total - (st.remise ? (st.remise.type === 'pct' ? Math.round(total * st.remise.valeur / 100) : Math.min(total, st.remise.valeur)) : 0);
    const paye = () => st.pays.reduce((s, p) => s + p.montant, 0);
    const reste = () => net() - paye();
    const courant = () => +st.saisie || Math.max(0, reste());
    // ce qui serait encaissé si on valide maintenant
    const projete = () => st.mode === 'offert' ? [] : reste() > 0 ? [...st.pays, { mode: st.mode, montant: courant(), societe: st.societe, reference: st.reference }] : st.pays;
    const okValider = () => { if (st.mode === 'offert') return true; const pr = projete(); const s = pr.reduce((a, p) => a + p.montant, 0); const esp = pr.filter(p => p.mode === 'especes').reduce((a, p) => a + p.montant, 0); return s >= net() && s - net() <= esp && !pr.some(p => p.mode === 'societe' && !p.societe); };
    const draw = () => {
      if (patron) return modal(mh('Table ' + esc(c.table) + ' offerte') + `<div class="amount num">${fmt(total)} <small>DA</small></div><p class="muted" style="text-align:center">La table ${esc(c.table)} est toujours offerte : rien à payer, pas de code, pas comptée dans le chiffre d’affaires.</p><div class="row"><label class="chk" style="margin-left:auto"><input type="checkbox" ${st.imprimer ? 'checked' : ''} onchange="A.ei(this.checked)"> Imprimer le ticket</label></div><div class="mf"><button class="btn" onclick="A.close()">Retour</button><button class="btn ok big" onclick="A.ego()">Valider (offerte)</button></div>`);
      const n = net(), r = reste(), pr = projete(), somme = pr.reduce((a, p) => a + p.montant, 0), rendu = somme - n;
      const billets = [...new Set([Math.max(r, 0), Math.ceil(r / 500) * 500, Math.ceil(r / 1000) * 1000, Math.ceil(r / 2000) * 2000, Math.ceil(r / 5000) * 5000])].filter(x => x >= r && x > 0).slice(0, 4);
      const left = `${partie ? `<p class="pill" style="display:block;text-align:center;padding:6px">Paiement séparé : ${partie.reduce((s, l) => s + l.qte, 0)} article(s)</p>` : ''}
        <div class="muted" style="text-align:center">À payer${st.remise ? ' (total ' + da(total) + ', remise ' + (st.remise.type === 'pct' ? st.remise.valeur + ' %' : da(st.remise.valeur)) + ' <button class="btn sm ghost" onclick="A.er()">retirer</button>)' : ''}</div>
        <div class="amount num">${fmt(n)} <small>DA</small></div>
        ${st.pays.length ? `<table class="l">${st.pays.map((p, i) => `<tr><td>${MODES[p.mode]}${p.societe ? ' · ' + esc(p.societe) : ''}${p.reference ? ' · ' + esc(p.reference) : ''}</td><td class="r num">${da(p.montant)}</td><td class="r"><button class="btn sm ghost" onclick="A.erm(${i})">✕</button></td></tr>`).join('')}</table>` : ''}
        ${st.mode !== 'offert' ? `<div class="calc"><span>${r > 0 ? 'Reste à payer' : 'Payé'}</span><b class="num" style="color:${r > 0 ? 'var(--bad)' : 'var(--ok)'}">${da(Math.max(r, 0))}</b></div>
        ${rendu > 0 && okValider() ? `<div class="calc"><span>À rendre</span><b class="num" style="color:var(--ok)">${da(rendu)}</b></div>` : ''}
        <div class="row"><span class="muted">Partager :</span>${[2, 3, 4, 5].map(k => `<button class="chip" onclick="A.ediv(${k})">÷ ${k}</button>`).join('')}</div>` : ''}
        <div class="row" style="margin-top:10px">${st.mode !== 'offert' && !st.remise && !st.pays.length ? `<button class="btn sm" onclick="A.erem()">Remise…</button>` : ''}<label class="chk" style="margin-left:auto"><input type="checkbox" ${st.imprimer ? 'checked' : ''} onchange="A.ei(this.checked)"> Imprimer le ticket</label></div>`;
      const right = `<div class="pay">${Object.entries(MODES).filter(([k]) => k !== 'mixte').map(([k, v]) => `<button class="${st.mode === k ? 'on' : ''}" onclick="A.em('${k}')">${v}</button>`).join('')}</div>
        ${st.mode === 'offert' ? `<div class="field"><label>Motif</label><input value="${esc(st.motif)}" oninput="A.eo(this.value)" placeholder="ex. Influenceuse, geste commercial…"></div><p class="muted">Toute la note est offerte (code ou badge du responsable).</p>` : r <= 0 ? '<p class="muted" style="text-align:center;margin-top:30px">Tout est payé : validez.</p>' : `
        ${st.mode === 'cheque' ? `<div class="field"><label>N° du chèque / banque (facultatif)</label><input value="${esc(st.reference)}" oninput="A.ef(this.value)"></div>` : ''}
        ${st.mode === 'tpe' ? '<p class="muted" style="margin:4px 0">Faites passer la carte sur le terminal, puis validez quand c’est accepté.</p>' : ''}
        ${st.mode === 'societe' ? `<div class="field"><label>Société</label><input list="socs" value="${esc(st.societe)}" oninput="A.es(this.value)" placeholder="Nom de la société"><datalist id="socs">${S.etat.config.societes.map(s => `<option value="${esc(s)}">`).join('')}</datalist></div>
          <div class="chips">${S.etat.config.societes.map(s => `<button class="chip ${s === st.societe ? 'on' : ''}" onclick="A.es('${jsq(s)}',1)">${esc(s)}</button>`).join('')}</div>` : ''}
        <div class="calc"><span>${st.mode === 'especes' ? 'Reçu du client' : 'Montant'}</span><b class="num">${da(courant())}</b></div>
        ${st.mode === 'especes' ? `<div class="chips">${billets.map(b => `<button class="chip ${+st.saisie === b ? 'on' : ''}" onclick="A.eb(${b})">${b === r ? 'Compte juste' : da(b)}</button>`).join('')}</div>` : ''}
        ${numpad('pay', v => { st.saisie = v; draw(); })}
        <button class="btn" style="width:100%;margin-top:8px" onclick="A.eadd()">+ Ajouter ce paiement (payer le reste autrement)</button>`}`;
      modal(mh('Encaisser · ' + (c.salle === 'comptoir' ? 'Comptoir' : 'Table ' + esc(c.table))) +
        `<div class="enc"><div>${left}</div><div>${right}</div></div>
        <div class="mf"><button class="btn" onclick="A.close()">Retour</button><button class="btn ok big" onclick="A.ego()" ${okValider() ? '' : 'disabled'}>Valider${st.mode === 'offert' ? ' l’offert' : ''}</button></div>`, true);
      npv.pay = st.saisie;
    };
    A.em = m => { st.mode = m; st.saisie = ''; st.part = 0; if (m === 'offert') st.pays = []; draw(); };
    A.eb = b => { st.saisie = String(b); draw(); };
    A.es = (v, re) => { st.societe = v; if (re) draw(); else { const b = $('.mf .ok'); if (b) b.disabled = !okValider(); } };
    A.ef = v => { st.reference = v; };
    A.eo = v => { st.motif = v; };
    A.ei = v => { st.imprimer = v; };
    A.er = () => { st.remise = null; st.part = 0; draw(); };
    // 3.23.7 : `st.part` = part d'une personne après « ÷ N ». Si elle paie sa part en espèces avec un plus gros billet (part 1 217,
    // billet de 2 000), on n'enregistre que sa part et la monnaie à lui rendre est affichée. Avant, les 2 000 étaient comptés en
    // entier : la part des suivants devenait fausse (433 au lieu de 1 217) et la monnaie à rendre n'apparaissait jamais.
    A.ediv = k => { st.part = Math.min(Math.max(reste(), 0), Math.ceil(net() / k)); st.saisie = String(st.part); draw(); };
    A.eadd = () => { const m = courant(); if (!(m > 0)) return; if (st.mode === 'societe' && !st.societe.trim()) return toast('Nom de la société', true); if (m > reste() && st.mode !== 'especes') return toast('Seules les espèces peuvent dépasser le reste', true); const part = st.mode === 'especes' && st.part > 0 && m > st.part && st.part < reste() ? st.part : 0; st.pays.push({ mode: st.mode, montant: part || m, societe: st.societe.trim(), reference: st.reference }); st.saisie = ''; st.reference = ''; st.part = 0; draw(); if (part) toast('Part de ' + da(part) + ' enregistrée — rendre ' + da(m - part) + ' à ce client', false, 9000); };
    A.erm = i => { st.pays.splice(i, 1); st.part = 0; draw(); };
    A.erem = () => {
      let type = 'pct', val = '';
      const dr = () => modal(mh('Remise') + `<div class="chips"><button class="chip ${type === 'pct' ? 'on' : ''}" onclick="A.rt('pct')">En %</button><button class="chip ${type === 'da' ? 'on' : ''}" onclick="A.rt('da')">En DA</button></div>
        ${type === 'pct' ? `<div class="chips">${[5, 10, 15, 20, 25, 30, 50].map(p => `<button class="chip ${+val === p ? 'on' : ''}" onclick="A.rv(${p})">${p} %</button>`).join('')}</div>` : `<div class="amount num">${val ? da(val) : '—'}</div>${numpad('rem', v => { val = v; dr(); })}`}
        <div class="mf"><button class="btn" onclick="A.rback()">Retour</button><button class="btn dark" ${+val > 0 ? '' : 'disabled'} onclick="A.rok()">Appliquer</button></div>`);
      A.rt = t => { type = t; val = ''; npv.rem = ''; dr(); };
      A.rv = p => { val = String(p); dr(); };
      A.rback = draw;
      A.rok = () => { st.remise = { type, valeur: +val }; st.part = 0; draw(); };
      npv.rem = ''; dr();
    };
    const operationPaiement = {};
    A.ego = async () => {
      const go = async () => {
        const paiements = st.mode === 'offert' ? [{ mode: 'offert', montant: 0 }] : projete();
        const corps = avecOperation(operationPaiement, { id: c.id, paiements, remise: st.remise, pin: st.pin, imprimer: st.imprimer, motif: st.motif, lignes: partie ? partie.map(l => ({ id: l.id, qte: l.qte })) : null });
        const r = await act(() => api('/api/commande/encaisser', corps));
        if (!r) return;
        closeModal(); showErrs(r);
        const t = r.ticket;
        if (!r.erreurs.length) toast((t.rendu ? 'Encaissé ✓ — rendre ' + da(t.rendu) : 'Encaissé ✓') + (r.partiel ? ' · il reste des articles sur la table' : ''), false, 5000);
        S.sel = null; S.qty = '';
        if (!r.partiel) { S.draft = []; S.cmdId = null; S.view = c.salle === 'comptoir' ? 'caisse' : 'tables'; }
        if (S.view === 'caisse') await loadCaisse();
        refresh();
      };
      if (st.mode === 'offert' && !st.pin && !patron) askPin('Autoriser l’offert', p => { st.pin = p; go(); });
      else go();
    };
    npv.pay = ''; draw();
    if (avecRemise && !patron) A.erem();
  },
  np(id, k) {
    let v = npv[id] || '';
    if (k === '⌫') v = v.slice(0, -1); else if (v.length < 9) v = (v + k).replace(/^0+/, '');
    // 3.19.2 : à la rase, « 0 » doit pouvoir être tapé (journée sans espèces à retirer) ; sinon « Clôturer » restait grisé
    if (id === 'rase' && v === '' && /^0+$/.test(k)) v = '0';
    npv[id] = v; window.__np[id](v);
  },
  sortie() {
    const st = { montant: '', motif: '', detail: '' };
    const draw = () => modal(mh('Sortie de caisse') + `<div class="amount num">${st.montant ? da(st.montant) : '—'}</div>${numpad('sortie', v => { st.montant = v; draw(); })}
      <p class="muted">Motif</p><div class="chips">${S.etat.config.motifsSortie.map(m => `<button class="chip ${m === st.motif ? 'on' : ''}" onclick="A.sm('${jsq(m)}')">${esc(m)}</button>`).join('')}</div>
      <div class="field"><input value="${esc(st.detail)}" oninput="A.sd(this.value)" placeholder="Détail / justificatif (nom de l’influenceuse, fournisseur…)"></div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" ${+st.montant > 0 && st.motif ? '' : 'disabled'} onclick="A.sok()">Enregistrer la sortie</button></div>`);
    A.sm = m => { st.motif = m; draw(); };
    A.sd = v => { st.detail = v; };
    A.sok = () => act(async () => { await api('/api/sortie', st); closeModal(); toast('Sortie enregistrée ✓'); await loadCaisse(); refresh(); });
    npv.sortie = ''; draw();
  },
  supSortie(id) {
    modal(mh('Supprimer la sortie') + `<p>Supprimer cette sortie de caisse ?</p><div class="mf"><button class="btn" onclick="A.close()">Non</button><button class="btn dark" onclick="A.supSortieOk('${jsq(id)}')">Oui, supprimer</button></div>`);
  },
  supSortieOk(id) { act(async () => { await api('/api/sortie/supprimer', { id }); closeModal(); toast('Sortie supprimée ✓'); await loadCaisse(); refresh(); }); },
  async tiroir() { const r = await act(() => api('/api/tiroir', { motif: 'manuel' })); if (r) showErrs(r); },
  manque(num) {
    const t = (S.caisse.tickets || []).find(x => x.num === num); if (!t) return;
    S._mq = { num, qui: 'serveur' };
    modal(`<h3>Manque sur l’addition — ticket ${num}</h3>
      <p class="muted">Table ${esc(t.salle === 'comptoir' ? 'Comptoir' : String(t.table))} · addition ${fmt(t.net)} DA · serveur ${esc(t.serveur || '?')}</p>
      <label>Montant qui manque (DA)<input id="mqMontant" type="number" inputmode="numeric" min="1"></label>
      <p style="margin:10px 0 4px">Qui doit compléter ?</p>
      <div style="display:flex;gap:8px"><button id="mqS" class="btn dark" onclick="S._mq.qui='serveur';$('#mqS').className='btn dark';$('#mqC').className='btn'">Serveur : ${esc(t.serveur || '?')}</button>
        <button id="mqC" class="btn" onclick="S._mq.qui='caissier';$('#mqC').className='btn dark';$('#mqS').className='btn'">Caissier : ${esc(S.etat.user.nom)}</button></div>
      <label style="margin-top:10px">Note (facultatif)<input id="mqNote"></label>
      <div style="display:flex;gap:8px;margin-top:14px"><button class="btn ok" onclick="A.manqueEnr()">Enregistrer le manque</button><button class="btn ghost" onclick="closeModal()">Fermer</button></div>`);
  },
  manqueEnr() { act(async () => { await api('/api/manque', { num: S._mq.num, montant: +$('#mqMontant').value, qui: S._mq.qui, note: $('#mqNote').value }); closeModal(); await loadCaisse(); render(); toast('Manque enregistré'); }); },
  manqueOk(id) { act(async () => { await api('/api/manque/completer', { id }); await loadCaisse(); render(); toast('Manque complété ✓'); }); },
  async manqueSuppr(id) { if (await demander('Supprimer ce manque (erreur de saisie) ?')) act(async () => { await api('/api/manque/supprimer', { id }); await loadCaisse(); render(); }); },
  async dup(num) { const r = await act(() => api('/api/ticket/reimprimer', { num })); if (r) { showErrs(r); if (!r.erreurs.length) toast('Duplicata imprimé ✓'); } },
  annTicket(num) {
    let motif = '', rouvrir = true;
    const draw = () => modal(mh('Annuler le ticket n° ' + num) + `<div class="field"><label>Motif</label><input value="${esc(motif)}" oninput="A.tm(this.value)" placeholder="ex. erreur de mode de paiement"></div>
      <label class="chk"><input type="checkbox" ${rouvrir ? 'checked' : ''} onchange="A.tr(this.checked)"> Remettre les articles sur la table pour les réencaisser</label>
      <div class="mf"><button class="btn" onclick="A.close()">Retour</button><button class="btn bad" onclick="A.tgo()">Continuer</button></div>`);
    A.tm = v => { motif = v; }; A.tr = v => { rouvrir = v; };
    A.tgo = () => { if (!motif.trim()) return toast('Indiquez un motif', true); askPin('Autoriser l’annulation', p => act(async () => { await api('/api/ticket/annuler', { num, motif, rouvrir, pin: p }); closeModal(); toast('Ticket annulé'); await loadCaisse(); refresh(); })); };
    draw();
  },
  async reZ(id) { const r = await act(() => api('/api/rase/reimprimer', { jour: id })); if (r) { showErrs(r); if (!r.erreurs.length) toast('Rapport Z imprimé ✓'); } },
  rase() {
    const r = S.caisse.resume; if (!r) return;
    const st = { compte: '', completePar: '', commentaire: '', forcer: false };
    const draw = () => {
      const aRetirer = Math.max(0, r.aRemettre), entame = Math.max(0, -r.aRemettre);
      const ec = st.compte === '' ? null : +st.compte - aRetirer;
      modal(mh('Rase de fin de journée') + `
      ${r.tablesOuvertes ? `<p class="pill bad" style="display:block;padding:10px;border-radius:10px">⚠ Il reste ${r.tablesOuvertes} table(s) ouverte(s) pour ${da(r.montantOuvert)}. Encaissez-les d’abord.</p>` : ''}
      <table class="l"><tr><td>Espèces encaissées</td><td class="r num">${da(r.especes)}</td></tr><tr><td>− Sorties de caisse</td><td class="r num">${da(r.totalSorties)}</td></tr>
      ${r.manquesOuverts ? `<tr><td>− Manques sur additions non complétés (retenue sur la paie)</td><td class="r num">${da(r.manquesOuverts)}</td></tr>` : ''}
      <tr><td><b>Espèces à retirer (le fond de ${da(r.fondCaisse)} reste dans le tiroir)</b></td><td class="r num"><b>${da(aRetirer)}</b></td></tr>
      ${entame ? `<tr><td>Espèces du jour insuffisantes : fond de caisse entamé de</td><td class="r num">${da(entame)}</td></tr>` : ''}
      ${r.cheque ? `<tr><td class="muted">Chèques à remettre avec la rase (non comptés dans les espèces)</td><td class="r num muted">${da(r.cheque)}</td></tr>` : ''}
      ${r.tpe ? `<tr><td class="muted">Carte TPE (à vérifier avec le ticket du terminal)</td><td class="r num muted">${da(r.tpe)}</td></tr>` : ''}</table>
      <p class="muted" style="margin-top:12px">Comptez l’argent retiré (sans le fond de caisse) et tapez le montant :</p>
      <div class="amount num">${st.compte !== '' ? da(st.compte) : '—'}</div>
      ${ec !== null ? `<p style="text-align:center"><span class="pill ${ec ? 'bad' : 'ok'}" style="font-size:16px;padding:6px 14px">${ec === 0 ? 'Aucun écart ✓' : 'Écart : ' + (ec > 0 ? '+' : '') + da(ec)}</span></p>` : ''}
      ${numpad('rase', v => { st.compte = v; draw(); })}
      ${ec ? `<div class="field" style="margin-top:12px"><label>Qui complète l’écart ?</label><div class="chips">${S.etat.users.filter(u => u.actif && u.role !== 'admin').map(u => `<button class="chip ${st.completePar === u.nom ? 'on' : ''}" onclick="A.rp('${jsq(u.nom)}')">${esc(u.nom)}</button>`).join('')}</div><input value="${esc(st.completePar)}" oninput="A.rpt(this.value)" placeholder="Prénom"></div>` : ''}
      <div class="field"><label>Commentaire (facultatif)</label><input value="${esc(st.commentaire)}" oninput="A.rc(this.value)"></div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn gold big" ${st.compte === '' ? 'disabled' : ''} onclick="A.rgo()">Clôturer la journée</button></div>`);
    };
    A.rp = v => { st.completePar = v; draw(); }; A.rpt = v => { st.completePar = v; }; A.rc = v => { st.commentaire = v; };
    A.rgo = async () => {
      if (r.tablesOuvertes && !await demander('Des tables sont encore ouvertes : elles passeront sur la journée suivante. Clôturer quand même ?')) return;
      st.forcer = true;
      act(async () => {
        const res = await api('/api/rase', st);
        showErrs(res);
        const z = res.resume, rz = res.rase;
        const txt = `Rase La Maison Blanche – journée n° ${z.jour.n} du ${new Date(z.jour.ouvert).toLocaleDateString('fr-FR')}\nCA : ${da(z.ca)} (espèces ${da(z.especes)}, chèques ${da(z.cheque)}, TPE ${da(z.tpe)}, sur facture ${da(z.societe)})\nTickets : ${z.nbTickets} – couverts : ${z.couverts}\nTable ${S.etat.config.tablePatron} offerte : ${da(z.patron)}\nRemises : ${da(z.remises)} – offerts : ${da(z.offert)} – annulations après envoi : ${da(z.totalAnnulations)}\nSorties : ${da(z.totalSorties)}${z.sorties.map(s => '\n  - ' + s.motif + (s.detail ? ' (' + s.detail + ')' : '') + ' : ' + da(s.montant)).join('')}\nEspèces attendues : ${da(rz.attendu)} – comptées : ${da(rz.compte)} – écart : ${da(rz.ecart)}${rz.completePar ? ' (complété par ' + rz.completePar + ')' : ''}\nCaissier : ${rz.par}`;
        modal(mh('Journée clôturée ✓') + `<p>Le rapport Z est imprimé. Voici le résumé à envoyer pour l’appli de gestion :</p><textarea class="copy" id="ztxt" readonly>${esc(txt)}</textarea>
          <div class="mf"><button class="btn" onclick="A.cp()">Copier</button><a class="btn ok" href="https://wa.me/?text=${encodeURIComponent(txt)}" target="_blank">Envoyer sur WhatsApp</a></div><div class="mf"><button class="btn ghost" onclick="A.close()">Fermer</button></div>`);
        A.cp = () => { const t = $('#ztxt'); t.select(); try { navigator.clipboard.writeText(t.value); } catch (e) { document.execCommand('copy'); } toast('Copié ✓'); };
        await loadCaisse(); refresh();
      });
    };
    npv.rase = ''; draw();
  },

  // ---------- gestion
  async atab(t) {
    S.adminTab = t; render();
    if (t === 'rapports') { const [du, au] = periode(S.periode); S.rapport = await act(() => api(`/api/rapport?du=${du}&au=${au}`)); }
    if (t === 'equipe' && !adm.users) adm.users = await act(() => api('/api/admin/users'));
    if (t === 'journal') adm.journal = await act(() => api('/api/journal'));
    if (t === 'diagnostic') { adm.diag = await act(() => api('/api/admin/diagnostic')); }
    if (t === 'qr') { adm.qr = await act(() => api('/api/qr/admin')); adm.qrCfg = adm.qr ? JSON.parse(JSON.stringify(adm.qr.config)) : null; }
    if (t === 'reglages') { adm.maj = await api('/api/maj').catch(() => null); if (window.caisseApp) adm.info = await caisseApp.info().catch(() => null); }
    if (t === 'pointage') { const [du, au] = periode(S.periode); adm.pointages = await act(() => api(`/api/admin/pointages?du=${du}&au=${au}`)); if (!adm.planning) adm.planning = await act(() => api('/api/admin/planning')); }
    render();
  },
  periode(p) { S.periode = p; A.atab('rapports'); },
  async diagImp() { toast('Interrogation des imprimantes…'); adm.diagImp = await act(() => api('/api/admin/diagnostic/imprimantes', {})); render(); },
  // 3.8.0 : livraisons commandées sur le site (lues dans Gmail) : le caissier rappelle le client puis crée la commande
  async livraisons() {
    const L = await act(() => api('/api/livraisons')); if (!L) return;
    const st = { a_valider: 'À valider', acceptee: 'Acceptée', refusee: 'Refusée' };
    modal(mh('Livraisons du site') + (L.length ? L.map(x => `<div style="border-bottom:1px solid #eee;padding:10px 0">
      <div class="row" style="justify-content:space-between"><div><b>${esc(x.nom)}</b> · <a href="tel:${esc(x.tel)}">${esc(x.tel)}</a><br>${esc(x.adresse)}${x.commune ? ', ' + esc(x.commune) : ''}<br><span class="muted">${esc(x.jour)} · ${esc(x.heure)} · reçue à ${hm(x.recu)}</span></div>
      <div style="text-align:right"><b>${da(x.sousTotal)}</b><br><span class="muted">+ frais de livraison</span><br><span class="pill ${x.statut === 'a_valider' ? 'warn' : ''}">${st[x.statut] || x.statut}${x.par ? ' · ' + esc(x.par) : ''}</span></div></div>
      <div style="margin:6px 0">${x.lignes.map(l => `${l.qte} × ${esc(l.nom)} <span class="muted">(${da(l.qte * l.prix)})</span>${l.article ? '' : ' <span class="pill bad">à ajouter à la main</span>'}`).join('<br>')}</div>
      ${x.note ? `<div class="muted">Remarque : ${esc(x.note)}</div>` : ''}
      ${x.statut === 'a_valider' ? `<div class="row" style="margin-top:6px"><button class="btn ok" onclick="A.livOk('${x.id}')">Client rappelé : créer la commande</button><button class="btn" onclick="A.livNon('${x.id}')">Refuser</button></div>` : ''}
    </div>`).join('') : '<p>Aucune commande de livraison depuis 2 jours.</p>'), true);
    A.livOk = id => act(async () => {
      const r = await api('/api/livraison/accepter', { id }); closeModal();
      S.etat.commandes.push(r.commande); S.salle = 'emporter'; A.voir(r.commande.id); S.draft = r.lignes; render();
      toast(r.manquants.length ? 'À ajouter à la main : ' + r.manquants.join(', ') : 'Vérifiez la commande (cuissons…) puis appuyez sur Envoyer', !!r.manquants.length, 8000);
    });
    A.livNon = async id => { if (!await demander('Refuser cette commande de livraison ?')) return; act(async () => { await api('/api/livraison/refuser', { id }); A.livraisons(); }); };
  },
  async impressions() {
    const r = await act(() => api('/api/impressions')); if (!r) return;
    const dessin = () => modal(mh('Impressions non sorties') + (r.echecs.length ? r.echecs.map(x => `<div class="row" style="justify-content:space-between;border-bottom:1px solid #eee;padding:8px 0"><div><b>${esc(x.imprimante)}</b> · ${hm(x.ts)}<br>${esc(x.titre)}<br><span class="muted">${esc(x.erreur || '')}</span></div><div class="row"><button class="btn ok" onclick="A.reimp('${x.id}')">Réimprimer</button><button class="btn" onclick="A.ignimp('${x.id}')">Déjà sorti</button></div></div>`).join('') : '<p>Aucune impression en échec.</p>'), true);
    A.reimp = async id => { const x = await act(() => api('/api/impression/reimprimer', { id })); if (x) toast(x.ok ? 'Réimprimé ✓' : 'Toujours en échec : ' + x.erreurs.join(' '), !x.ok); A.impressions(); };
    A.ignimp = async id => { await act(() => api('/api/impression/ignorer', { id })); A.impressions(); };
    dessin();
  },
  perso(k, v, tab) { const [du, au] = periode(S.periode); S.du = du; S.au = au; S[k] = v; S.periode = 'perso'; A.atab(tab || 'rapports'); },
  cset(i, k, v) { adm.carte.categories[i][k] = v; },
  pset(i, k, v) { adm.carte.produits[i][k] = v; if (k === 'actif') render(); },
  // 3.23.7 : une case de prix vidée (ou un prix négatif) était enregistrée à 0 DA sans rien dire : le plat se vendait gratuitement.
  // Le prix d'avant est remis dans la case, avec un message. Taper 0 reste possible.
  pprix(i, el) {
    const txt = String(el.value).trim(), v = Math.round(+txt);
    if (txt === '' || !Number.isFinite(v) || v < 0) { el.value = adm.carte.produits[i].prix; return toast('Prix non changé : tapez un prix en DA (0 ou plus).', true); }
    adm.carte.produits[i].prix = v;
  },
  addCat() { adm.carte.categories.push({ id: 'c' + Date.now(), nom: 'Nouveau groupe', poste: postes()[0][0], couleur: '#efe3cc', suite: 2 }); render(); },
  mvCat(i, d) { const a = adm.carte.categories, j = i + d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; render(); },
  addProd(cat) { adm.carte.produits.push({ id: 'p' + Date.now(), nom: 'Nouvel article', prix: 0, cat, actif: true, options: [], stock: null }); render(); },
  async delProd(i) { if (await demander('Supprimer « ' + adm.carte.produits[i].nom + ' » ? (vous pouvez aussi juste le masquer)')) { adm.carte.produits.splice(i, 1); render(); } },
  addOpt() { adm.carte.options.push({ id: 'o' + Date.now(), nom: 'Accompagnement', obligatoire: false, multiple: false, choix: [{ nom: 'Frites', prix: 0 }] }); render(); },
  async delOpt(i) { if (await demander('Supprimer ce groupe d’options ?')) { const id = adm.carte.options[i].id; adm.carte.options.splice(i, 1); adm.carte.produits.forEach(p => (p.options = (p.options || []).filter(x => x !== id))); render(); } },
  oset(i, k, v) { adm.carte.options[i][k] = v; },
  chset(g, c, k, v) { adm.carte.options[g].choix[c][k] = v; },
  addCh(g) { adm.carte.options[g].choix.push({ nom: 'Nouveau choix', prix: 0 }); render(); },
  delCh(g, c) { adm.carte.options[g].choix.splice(c, 1); render(); },
  popt(pi, gid) { const p = adm.carte.produits[pi]; p.options = p.options || []; const j = p.options.indexOf(gid); if (j >= 0) p.options.splice(j, 1); else p.options.push(gid); render(); },
  ptSet(id, k, v) {
    const p = adm.pointages.find(x => x.id === id); if (!p) return;
    const base = new Date(p.in); let ts;
    if (v === 'maintenant') ts = Date.now(); else { const [h, m] = v.split(':').map(Number); const d = new Date(base); d.setHours(h, m, 0, 0); ts = d.getTime(); if (k === 'out' && ts < p.in && !p.arriveeManquante) ts += 864e5; }
    let tin = k === 'in' ? ts : p.in, tout = k === 'out' ? ts : p.out;
    // 3.21.2 : « départ seul » (arrivée non pointée, in = out = heure du départ). Départ après minuit : l'arrivée tapée
    // est la veille (avant : « Le départ est avant l'arrivée », correction impossible). Départ corrigé : l'heure la
    // plus proche de l'ancienne, et l'arrivée reste « non pointée ».
    if (p.arriveeManquante && v !== 'maintenant') {
      if (k === 'in') { if (ts > p.out) tin = ts - 864e5; }
      else { tout = [ts - 864e5, ts, ts + 864e5].sort((x, y) => Math.abs(x - p.out) - Math.abs(y - p.out))[0]; tin = tout; }
    }
    act(async () => { await api('/api/admin/pointage', { id, in: tin, out: tout }); adm.pointages = null; A.atab('pointage'); toast('Corrigé ✓'); });
  },
  planSet(id, i, v) { const P = adm.planning.planning; P[id] = P[id] || [null, null, null, null, null, null, null]; P[id][i] = v.trim() || null; },
  planSave() { act(async () => { await api('/api/admin/planning', { planning: adm.planning.planning }); adm.planning = null; adm.pointages = null; S.planAjout = null; A.atab('pointage'); toast('Planning enregistré ✓'); }); },
  ptAvc(id, v) { act(async () => { await api('/api/admin/pointage', { id, avantCaissier: !!v }); adm.pointages = null; A.atab('pointage'); }); },
  async ptDel(id) { if (await demander('Supprimer ce pointage ?')) act(async () => { await api('/api/admin/pointage', { id, supprimer: true }); adm.pointages = null; A.atab('pointage'); }); },
  ptAdd() {
    const st = { userId: '', date: ymd(new Date()), a: '09:00', d: '17:00' };
    modal(mh('Ajouter un pointage') + `<div class="field"><label>Personne</label><select onchange="A.pa('userId',this.value)"><option value="">Choisir…</option>${S.etat.users.filter(u => u.actif).map(u => `<option value="${u.id}">${esc(u.nom)}</option>`).join('')}</select></div>
      <div class="row"><div class="field"><label>Date</label><input type="date" value="${st.date}" onchange="A.pa('date',this.value)"></div><div class="field"><label>Arrivée</label><input type="time" value="${st.a}" onchange="A.pa('a',this.value)"></div><div class="field"><label>Départ</label><input type="time" value="${st.d}" onchange="A.pa('d',this.value)"></div></div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.pgo()">Ajouter</button></div>`);
    A.pa = (k, v) => { st[k] = v; };
    A.pgo = () => { if (!st.userId) return toast('Choisissez la personne', true); const tin = new Date(st.date + 'T' + st.a).getTime(); let tout = st.d ? new Date(st.date + 'T' + st.d).getTime() : null; if (tout && tout < tin) tout += 864e5; act(async () => { await api('/api/admin/pointage', { nouveau: true, userId: st.userId, in: tin, out: tout }); closeModal(); adm.pointages = null; A.atab('pointage'); }); };
  },
  mset(k, v) { adm.cfg.mail = adm.cfg.mail || { actif: false, user: 'maisonblanchehydra@gmail.com', dest: 'maisonblanchehydra@gmail.com', pass: '' }; if (!adm.cfg.mail.user) adm.cfg.mail.user = 'maisonblanchehydra@gmail.com'; if (!adm.cfg.mail.dest) adm.cfg.mail.dest = 'maisonblanchehydra@gmail.com'; adm.cfg.mail[k] = v; },
  mtest() { act(async () => { if (adm.cfg) await api('/api/admin/config', adm.cfg); toast('Envoi du mail d’essai…'); const r = await api('/api/admin/mail-test', {}); toast(r.ok ? 'Mail d’essai envoyé ✓ — regardez la boîte de réception' : r.erreur, !r.ok, 7000); }); },
  remail(jour) { act(async () => { toast('Envoi…'); const r = await api('/api/rase/renvoyer-mail', { jour }); toast(r.ok ? 'Rase envoyée ✓' : r.erreur, !r.ok, 6000); await loadCaisse(); render(); }); },
  suiviBureau(action) {
    act(async () => {
      if (action === 'renouveler' && !await demander('Remplacer la clé de lecture des rapports ?')) return;
      if (action === 'desactiver' && !await demander('Couper l’accès aux rapports depuis le bureau ?')) return;
      const r = await api('/api/admin/suivi-bureau', { [action || 'activer']: true });
      if (!r.actif) { closeModal(); toast('Accès bureau désactivé'); return; }
      modal(mh('Rapports du bureau') + '<p>Ouvrez cette adresse depuis le PC du bureau, sur le réseau du restaurant.</p>' +
        (r.adresses.length ? r.adresses.map(a => `<div class="field"><input aria-label="Adresse" readonly value="${esc(a)}"></div>`).join('') : '<p>Adresse réseau locale indisponible.</p>') +
        `<div class="field"><label>Clé de consultation</label><input readonly value="${esc(r.cle)}"></div><div class="mf"><button class="btn" onclick="A.suiviBureau('desactiver')">Désactiver</button><button class="btn" onclick="A.suiviBureau('renouveler')">Renouveler la clé</button><button class="btn dark" onclick="A.close()">Fermer</button></div>`);
    });
  },
  ouvrirMaj() { if (peut('caissier')) { S.view = 'maj'; A.actualiserMaj(); } },
  async actualiserMaj() {
    const token = S.token;
    const maj = await api('/api/maj').catch(() => null);
    if (token !== S.token) return;
    adm.maj = maj; render();
  },
  majVerif() { act(async () => {
    await api('/api/maj/verifier', {});
    toast('Vérification en cours…');
    const token = S.token;
    setTimeout(() => { if (token === S.token && (S.view === 'maj' || S.view === 'admin')) A.actualiserMaj(); }, 6000);
  }); },
  async majInstaller() { if (await demander('Installer la nouvelle version maintenant ? La caisse redémarre en quelques secondes. Les tables ouvertes sont gardées.')) act(async () => { await api('/api/maj/installer', {}); toast('Installation… la caisse redémarre'); }); },
  async quitterApp() { if (await demander('Fermer la caisse sur ce PC ?')) caisseApp.quitter(); },
  saveCarte() { act(async () => { await api('/api/admin/carte', adm.carte); adm.carte = null; toast('Carte enregistrée ✓'); refresh(); }); },
  uset(i, k, v) { adm.users[i][k] = v; if (k === 'actif') render(); },
  addUser() { A.employeClavier(); },
  employeClavier(i) {
    const nouveau = i === undefined;
    const u = nouveau ? null : adm.users[i];
    if (!nouveau && !u) return;
    let clavierNom = nouveau, nom = '', code = '';
    const afficher = () => {
      modal(mh(nouveau ? 'Ajouter un employé' : 'Changer le code · ' + esc(u.nom)) +
        (clavierNom
          ? `<div class="field"><label for="employe-nom">Nom</label><input id="employe-nom" maxlength="30" value="${esc(nom)}" oninput="A.employeNom(this.value)"></div>${clavier('employe-nom')}`
          : `<p class="muted">Saisissez un code de 4 à 6 chiffres.</p><div class="amount" aria-label="${code.length} chiffres saisis">${'•'.repeat(code.length) || '&nbsp;'}</div><div class="npad">${[1,2,3,4,5,6,7,8,9,'C',0,'⌫'].map(k => `<button onclick="A.employeTouche('${k}')">${k === 'C' ? 'Effacer' : k}</button>`).join('')}</div>`) +
        `<div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.employeConfirmer()">${clavierNom ? 'Choisir le code' : 'Valider'}</button></div>`, clavierNom);
    };
    A.employeTouche = k => {
      if (k === 'C') code = '';
      else if (k === '⌫') code = code.slice(0, -1);
      else if (/^\d$/.test(k) && code.length < 6) code += k;
      afficher();
    };
    A.employeNom = v => { nom = v.slice(0, 30); };
    A.employeConfirmer = () => {
      if (clavierNom) {
        nom = nom.trim();
        if (!nom) return toast('Saisissez le nom de l’employé.', true);
        clavierNom = false;
        return afficher();
      }
      if (code.length < 4) return toast('Saisissez au moins 4 chiffres.', true);
      if (adm.users.some((x, index) => index !== i && x.actif && (x.pin === code || x.badge === code)) && (nouveau || u.actif)) {
        return toast('Ce code est déjà utilisé.', true);
      }
      if (nouveau) adm.users.push({ nom, role: 'serveur', pin: code, badge: '', actif: true });
      else u.pin = code;
      closeModal(); render(); toast('Cliquez sur « Enregistrer » pour appliquer.');
    };
    afficher();
  },
  badge(i) {
    const u = adm.users[i];
    modal(mh('Badge de ' + esc(u.nom || 'la personne')) + `<div class="scanme">💳</div><p style="text-align:center;font-size:18px">Passez maintenant la carte sur le lecteur…</p>
      <div class="field"><label>Ou tapez le numéro du badge</label><input id="bman" placeholder="Numéro du badge"></div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.bok($('#bman').value)">OK</button></div>`);
    A.bok = v => { v = String(v || '').trim(); if (v.length < 3) return toast('Badge non lu', true); const autre = adm.users.find((x, j) => j !== i && x.badge === v); if (autre) return toast('Ce badge est déjà à ' + autre.nom, true); u.badge = v; closeModal(); toast('Badge lu ✓ — pensez à Enregistrer'); render(); };
    window.__badgeCapture = A.bok;
  },
  saveUsers() { act(async () => { adm.users = await api('/api/admin/users', { users: adm.users }); toast('Équipe enregistrée ✓'); refresh(); }); },
  // éditeur de plan
  esal(i) { adm.si = i; adm.selT = adm.selD = null; render(); },
  sset(k, v) { adm.cfg.salles[adm.si][k] = v; render(); },
  tnum(v) { v = String(v).trim(); const s = adm.cfg.salles[adm.si]; if (!v) return; const dbl = adm.cfg.salles.some(x => x.tables.some((t, j) => t.n === v && !(x === s && j === adm.selT))); if (dbl) { toast('La table ' + v + ' existe déjà', true); return render(); } s.tables[adm.selT].n = v; render(); },
  tdel() { adm.cfg.salles[adm.si].tables.splice(adm.selT, 1); adm.selT = null; render(); },
  tadd() {
    const all = adm.cfg.salles.flatMap(x => x.tables.map(t => +t.n)).filter(n => !isNaN(n));
    const s = adm.cfg.salles[adm.si];
    const base = s.tables.map(t => +t.n).filter(n => !isNaN(n));
    let n = (base.length ? Math.max(...base) : Math.max(0, ...all)) + 1; while (all.includes(n)) n++;
    s.tables.push({ n: String(n), x: 50, y: 50 }); adm.selT = s.tables.length - 1; adm.selD = null; render(); toast('Table ' + n + ' ajoutée au milieu : faites-la glisser');
  },
  dadd(type) { if (!type) return; const s = adm.cfg.salles[adm.si]; s.deco = s.deco || []; s.deco.push({ type, x: 50, y: 50 }); adm.selD = s.deco.length - 1; adm.selT = null; render(); },
  ddel() { adm.cfg.salles[adm.si].deco.splice(adm.selD, 1); adm.selD = null; render(); },
  desel() { adm.selT = adm.selD = null; render(); },
  addSalle() { adm.cfg.salles.push({ id: 's' + Date.now(), nom: 'Nouvelle salle', fond: 'creme', ratio: 1.6, taille: 7, grille: null, tables: [], deco: [] }); adm.si = adm.cfg.salles.length - 1; adm.selT = adm.selD = null; render(); },
  async delSalle() { if (adm.cfg.salles.length > 1 && await demander('Supprimer la salle « ' + adm.cfg.salles[adm.si].nom + ' » ?')) { adm.cfg.salles.splice(adm.si, 1); adm.si = 0; render(); } },
  itype(k, t) { adm.cfg.imprimantes[k].type = t; render(); if (t === 'usb' && !adm.winPrinters) A.chercherImpr(); },
  iwin(k, n) { adm.cfg.imprimantes[k].windows = n; render(); },
  chercherImpr() { act(async () => { toast('Recherche des imprimantes du PC…'); const r = await api('/api/admin/imprimantes-windows'); adm.winPrinters = r.liste; render(); if (!r.windows) toast('La recherche marche seulement sur le PC Windows de la caisse principale', true); else if (!r.liste.length) toast('Aucune imprimante installée dans Windows', true); }); },
  addImpr() { const k = 'imp' + Date.now().toString(36); adm.cfg.imprimantes[k] = { nom: 'Nouvelle imprimante', ip: '', port: 9100 }; render(); },
  async delImpr(k) { if (S.etat.categories.some(x => x.poste === k)) return toast('Des groupes de la carte utilisent cette imprimante : changez-les d’abord dans « Carte et prix ».', true); if (await demander('Supprimer cette imprimante ?')) { delete adm.cfg.imprimantes[k]; render(); } },
  saveCfg() { act(async () => { await api('/api/admin/config', adm.cfg); const keep = { si: adm.si }; adm = keep; toast('Réglages enregistrés ✓'); await refresh(); }); },
  testPrint(poste, tiroir) { act(async () => { if (adm.cfg) await api('/api/admin/config', adm.cfg); const r = await api('/api/admin/test-impression', { poste, tiroir }); toast(r.ok ? (r.simule ? 'Pas d’adresse IP : test simulé (fichier dans data)' : 'Test envoyé ✓') : r.erreur, !r.ok, 6000); }); },
};

// ------------------------------------------------------------ Actions de la prise de commande (v4)
Object.assign(A, {
  univ(u) { S.univ = u; S.search = ''; render(); const c = $('#cat'); if (c) c.scrollTop = 0; },
  saut(id) { const e = document.getElementById('sec-' + id); if (e) e.scrollIntoView({ behavior: 'smooth', block: 'start' }); },
  add(pid, long) {
    const p = prod(pid);
    if (p.stock === 0) return toast(p.nom + ' est épuisé', true);
    const deja = S.draft.filter(d => d.pid === pid).reduce((s, d) => s + d.qte, 0);
    if (p.stock > 0 && deja + 1 > p.stock) return toast('Il ne reste que ' + p.stock + ' « ' + p.nom + ' »', true);
    if (long || pid === 'supplement-fixe' || estLibre(p) || (p.options || []).length) return A.feuille(null, { pid, qte: 1, note: '', opts: [], suite: null, emporter: false }, !long);
    const j = S.draft.findIndex(d => d.pid === pid && !d.note && !(d.opts || []).length && d.suite == null && !d.emporter);
    if (j >= 0) S.draft[j].qte++; else S.draft.push({ pid, qte: 1, note: '', opts: [], suite: null, emporter: false });
    S.flash = j >= 0 ? j : S.draft.length - 1; clearTimeout(S._fl); S._fl = setTimeout(() => { S.flash = null; }, 400);
    render();
    const l = $('.tk-l'); if (l) { const e = l.querySelector('.tl.d.flash'); if (e) e.scrollIntoView({ block: 'nearest' }); }
  },
  dqte(i, k) { const d = S.draft[i]; if (!d) return; d.qte += k; if (d.qte <= 0) S.draft.splice(i, 1); render(); },
  // fiche d'un article : quantité, cuisson/options, commentaires, à emporter, suite
  feuille(i, nouveau, rapide) {
    const c = cmd();
    const d = nouveau ? { ...nouveau } : { ...S.draft[i], opts: [...(S.draft[i].opts || [])] };
    const p = prod(d.pid);
    const groupes = (p.options || []).map(id => (S.etat.options || []).find(g => g.id === id)).filter(Boolean);
    const coms = S.etat.config.commentaires || [];
    const sel = {}; for (const o of d.opts || []) (sel[o.g] = sel[o.g] || []).push(o.i);
    const parts = d.note ? d.note.split(', ') : [];
    let chips = parts.filter(x => coms.includes(x)), libre = parts.filter(x => !coms.includes(x)).join(', ');
    // 3.7.7 : le « Supplément » exige le nom du supplément écrit (avant, « Ajouter » restait actif et l'envoi était refusé ensuite)
    const libreP = estLibre(p); let prixL = libreP && d.prix ? String(d.prix) : '';
    const prixOk = () => !libreP || (/^\d+$/.test(prixL) && +prixL >= 1);
    const ok = () => groupes.every(g => !g.obligatoire || (sel[g.id] || []).length) && (p.id !== 'supplement-fixe' || !!String(libre || '').trim()) && prixOk();
    const prixU = () => (libreP ? (+prixL || 0) : (p.prix || 0)) + groupes.reduce((s, g) => s + (sel[g.id] || []).reduce((a, k) => a + (+g.choix[k].prix || 0), 0), 0);
    const draw = () => modal(mh(esc(p.nom) + ` <small class="muted">${fmt(prixU())} DA</small>`) + `<div class="fe">
      ${libreP ? `<div class="fe-g ${prixOk() ? '' : 'req'}"><div class="fe-l">Prix (DA) <b>*</b></div><div class="row"><input id="fe-prix" type="number" inputmode="numeric" min="1" class="fe-in grow" value="${esc(prixL)}" placeholder="Prix à taper, ex. 3500" oninput="A.fp(this.value)"></div></div>` : ''}
      <div class="fe-row"><span>Quantité</span><div class="qty sm"><button onclick="A.fq(-1)">−</button><span>${d.qte}</span><button onclick="A.fq(1)">+</button></div></div>
      ${groupes.map(g => `<div class="fe-g ${g.obligatoire && !(sel[g.id] || []).length ? 'req' : ''}"><div class="fe-l">${esc(g.nom)}${g.obligatoire ? ' <b>*</b>' : ''}${g.multiple ? ' <span class="muted">(plusieurs possibles)</span>' : ''}</div>
        <div class="chips">${g.choix.map((ch, k) => `<button class="chip big ${(sel[g.id] || []).includes(k) ? 'on' : ''}" onclick="A.fo('${g.id}',${k})">${esc(ch.nom)}${ch.prix ? ' <small>+' + fmt(ch.prix) + '</small>' : ''}</button>`).join('')}</div></div>`).join('')}
      <div class="fe-g"><div class="fe-l">${p.id === 'supplement-fixe' ? 'Quel supplément ? (obligatoire)' : 'Commentaire pour la cuisine'}</div>
        <div class="chips">${coms.map(x => `<button class="chip ${chips.includes(x) ? 'on' : ''}" onclick="A.fc('${jsq(x)}')">${esc(x)}</button>`).join('')}</div>
        <div class="row"><input id="fe-libre" class="fe-in grow" value="${esc(libre)}" placeholder="Autre commentaire…" oninput="A.fl(this.value)"><button class="btn sm" onclick="const i=$('#fe-libre');if(i)i.focus()">⌨</button></div>
        ${S.kbOn ? clavier('fe-libre') : ''}</div>
      ${c.salle !== 'emporter' ? `<div class="fe-row"><span>🥡 À emporter</span><button class="tog ${d.emporter ? 'on' : ''}" onclick="A.fe()">${d.emporter ? 'Oui' : 'Non'}</button></div>` : ''}
      <div class="fe-row"><span>Part en cuisine</span><div class="seg">${[0, 1, 2, 3].map(s => `<button class="${suiteDraft(d) === s ? 'on' : ''}" onclick="A.fs(${s})">${SUITE_NOM(s)}</button>`).join('')}</div></div>
      </div>
      <div class="mf">${nouveau ? '<button class="btn" onclick="A.close()">Annuler</button>' : '<button class="btn bad" onclick="A.fdel()">Retirer</button><button class="btn" onclick="A.fdup()">Dupliquer</button>'}<button class="btn dark big" ${ok() ? '' : 'disabled'} onclick="A.fok()">${nouveau ? 'Ajouter ' + fmt(prixU() * d.qte) + ' DA' : 'OK'}</button></div>`, true);
    A.fdraw = draw;
    A.fq = k => { d.qte = Math.max(1, d.qte + k); draw(); };
    A.fo = (gid, k) => {
      const g = groupes.find(x => x.id === gid), a = sel[gid] || [];
      if (g.multiple) { const j = a.indexOf(k); if (j >= 0) a.splice(j, 1); else a.push(k); sel[gid] = a; }
      else sel[gid] = a[0] === k && !g.obligatoire ? [] : [k];
      // cuisson choisie en un geste : l'article est ajouté tout de suite
      if (rapide && nouveau && groupes.length === 1 && !g.multiple && ok()) return A.fok();
      draw();
    };
    A.fc = x => { const j = chips.indexOf(x); if (j >= 0) chips.splice(j, 1); else chips.push(x); draw(); };
    A.fp = v => { prixL = String(v || '').replace(/[^0-9]/g, ''); const t = document.querySelector('.mh small'); if (t) t.textContent = fmt(prixU()) + ' DA'; const b = document.querySelector('.mf .btn.dark.big'); if (b) { b.disabled = !ok(); if (nouveau) b.textContent = 'Ajouter ' + fmt(prixU() * d.qte) + ' DA'; } };
    A.fl = v => { libre = v; const b = document.querySelector('.mf .btn.dark.big'); if (b && p.id === 'supplement-fixe') b.disabled = !ok(); };
    A.fe = () => { d.emporter = !d.emporter; draw(); };
    A.fs = s => { d.suite = s === suiteProd(p) ? null : s; draw(); };
    A.fdel = () => { S.draft.splice(i, 1); closeModal(); render(); };
    A.fdup = () => { A.fok(true); };
    A.fok = dup => {
      if (!prixOk()) return toast('Tapez le prix (en DA) avant de continuer.', true);
      if (!ok()) return toast(p.id === 'supplement-fixe' ? 'Écrivez quel supplément (ex. gruyère) avant de continuer.' : 'Choisissez les options obligatoires (*).', true);
      if (libreP) d.prix = +prixL;
      d.opts = []; for (const g of groupes) for (const k of sel[g.id] || []) d.opts.push({ g: g.id, i: k });
      d.note = [...chips, libre.trim()].filter(Boolean).join(', ');
      // 3.7.7 : un « Supplément » part avec le plat juste avant lui (même suite : plats, entrées…)
      if (nouveau && p.id === 'supplement-fixe' && d.suite == null && S.draft.length) d.suite = suiteDraft(S.draft[S.draft.length - 1]);
      if (nouveau) S.draft.push(d); else { S.draft[i] = d; if (dup) S.draft.splice(i + 1, 0, { ...d, opts: [...d.opts] }); }
      closeModal(); render();
    };
    draw();
  },
  ligneEnvoyee(id) {
    const c = cmd(), l = c.lignes.find(x => x.id === id);
    if (!l) return;
    modal(mh(l.qte + ' × ' + esc(l.nom)) + `<p class="muted">Envoyé à ${hm(l.envoye)}${(l.opts || []).length ? ' · ' + l.opts.map(o => esc(o.nom)).join(', ') : ''}${l.note ? ' · ' + esc(l.note) : ''}</p>
      <div class="grille">
        <button class="gb" onclick="A.recommander('${id}')">↻<span>Recommander le même</span></button>
        ${!l.annule && !l.paye ? `<button class="gb" onclick="A.offrir('${id}')">🎁<span>${l.offert ? 'Ne plus offrir' : 'Offrir'}</span></button><button class="gb bad" onclick="A.annLigne('${id}')">✕<span>Annuler l’article</span></button>` : ''}
      </div><div class="mf"><button class="btn ghost" onclick="A.close()">Fermer</button></div>`);
  },
  recommander(id) {
    const l = cmd().lignes.find(x => x.id === id); if (!l) return;
    const p = prod(l.pid); const opts = (l.opts || []).map(o => { const g = (S.etat.options || []).find(x => x.id === o.g); return g ? { g: g.id, i: g.choix.findIndex(ch => ch.nom === o.nom) } : null; }).filter(o => o && o.i >= 0);
    const d = { pid: l.pid, qte: 1, note: l.note || '', opts, suite: l.suite === suiteProd(p) ? null : l.suite, emporter: !!l.emporter };
    // 3.11.1 : article à prix libre (gâteau d'anniversaire) : on reprend le prix tapé la première fois (sinon 0 DA et envoi refusé)
    if (estLibre(p)) d.prix = Math.max(0, (+l.prix || 0) - optsDe(d).reduce((s, o) => s + o.prix, 0));
    S.draft.push(d);
    closeModal(); render(); toast('Ajouté : ' + l.nom + ' — appuyez sur Envoyer');
  },
  kb(id, k) {
    const i = document.getElementById(id); if (!i) return;
    let v = i.value;
    if (k === '⌫') v = v.slice(0, -1); else if (k === 'C') v = ''; else v += (!v || /[.!?]\s$/.test(v)) && k.length === 1 && /[a-zéèàçù]/.test(k) ? k.toUpperCase() : k;
    i.value = v; i.dispatchEvent(new Event('input'));
  },
  // note pour toute la commande (imprimée en haut des bons)
  noteCmd() {
    const c = cmd(); const coms = S.etat.config.commentairesCommande || [];
    const parts = c.note ? c.note.split(', ') : [];
    let chips = parts.filter(x => coms.includes(x)), libre = parts.filter(x => !coms.includes(x)).join(', ');
    const draw = () => modal(mh('Note pour toute la commande') + `<p class="muted">Elle s’imprime en haut des bons de cuisine et s’affiche sur l’écran cuisine.</p>
      <div class="chips">${coms.map(x => `<button class="chip big ${chips.includes(x) ? 'on' : ''}" onclick="A.nc('${jsq(x)}')">${esc(x)}</button>`).join('')}</div>
      <input id="nc-libre" class="fe-in" style="width:100%" value="${esc(libre)}" placeholder="Autre note…" oninput="A.nl(this.value)">${clavier('nc-libre')}
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark" onclick="A.nok()">Enregistrer</button></div>`, true);
    A.nc = x => { const j = chips.indexOf(x); if (j >= 0) chips.splice(j, 1); else chips.push(x); draw(); };
    A.nl = v => { libre = v; };
    A.nok = () => act(async () => { await api('/api/commande/modifier', { id: c.id, note: [...chips, libre.trim()].filter(Boolean).join(', ') }); closeModal(); refresh(); });
    draw();
  },
  menuCmd() {
    const c = cmd(); const caisse = peut('caissier');
    const b = (ic, t, fn, cls = '') => `<button class="gb ${cls}" onclick="A.close();${fn}">${ic}<span>${t}</span></button>`;
    modal(mh(esc(titreCmd(c))) + `<div class="grille">
      ${b('🧾', 'Addition', 'A.addition()')}${peut('maitre') ? b('⇄', 'Transférer / regrouper', 'A.transfert()') : c.salle === 'emporter' ? b('🍽', 'Passer sur une table', 'A.transfert()') : ''}${b('👥', 'Couverts', 'A.couverts()')}
      ${b('✉', 'Message à la cuisine', 'A.message()')}${b('🖨', 'Réimprimer les bons', 'A.rebons()')}${enAttente(c).length ? b('⏩', 'Tout lancer maintenant', 'A.toutEnvoyer()') : ''}
      ${c.salle === 'emporter' ? b('🥡', 'Client et heure de retrait', 'A.infosEmporter()') : ''}
      ${caisse ? b('✂', 'Séparer l’addition', 'A.separer()') + b('％', 'Remise', 'A.encaisser(\'especes\',null,true)') + b('💳', 'Autres paiements', 'A.encaisser(\'tpe\')') + b('🧑‍🍳', 'Changer de serveur', 'A.chServeur()') + b('⛔', 'Ruptures', 'A.ruptures()') : ''}
      ${b('🗑', 'Fermer la table vide', 'A.fermerVide()', 'bad')}
    </div>`, true);
  },
  infosEmporter(c0) {
    const c = c0 === undefined ? cmd() : null;
    const st = { nom: c && c.client ? c.client.nom : '', tel: c && c.client ? c.client.tel : '', retrait: c ? c.retrait : null, champ: 'em-nom' };
    const heures = [0, 15, 20, 30, 45, 60];
    const draw = () => modal(mh(c ? 'Commande à emporter ' + esc(c.table) : 'Nouvelle commande à emporter') + `
      <div class="row"><div class="field grow"><label>Nom du client</label><input id="em-nom" value="${esc(st.nom)}" onfocus="A.emf('em-nom')" oninput="A.ems('nom',this.value)"></div>
      <div class="field grow"><label>Téléphone</label><input id="em-tel" inputmode="tel" value="${esc(st.tel)}" onfocus="A.emf('em-tel')" oninput="A.ems('tel',this.value)"></div></div>
      ${clavier(st.champ)}
      <p class="muted" style="margin:10px 0 0">Heure de retrait</p>
      <div class="chips">${heures.map(m => { const v = m ? Date.now() + m * 60000 : null; const on = m === 0 ? !st.retrait : st.retrait && Math.abs(st.retrait - v) < 60000; return `<button class="chip big ${on ? 'on' : ''}" onclick="A.emr(${m})">${m ? '+ ' + m + ' min (' + hm(v) + ')' : 'Dès que possible'}</button>`; }).join('')}
</div>
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark big" onclick="A.emok()">${c ? 'Enregistrer' : 'Commencer la commande'}</button></div>`, true);
    A.emf = id => { if (st.champ !== id) { st.champ = id; draw(); const i = document.getElementById(id); if (i) i.focus(); } };
    A.ems = (k, v) => { st[k] = v; };
    A.emr = m => { st.retrait = m ? Date.now() + m * 60000 : null; draw(); };
    A.emok = () => act(async () => {
      if (c) { await api('/api/commande/modifier', { id: c.id, client: { nom: st.nom, tel: st.tel }, retrait: st.retrait }); closeModal(); refresh(); return; }
      const n = await api('/api/commande/ouvrir', { salle: 'emporter', client: { nom: st.nom, tel: st.tel }, retrait: st.retrait });
      closeModal(); S.etat.commandes.push(n); S.salle = 'emporter'; A.voir(n.id);
    });
    draw();
  },
  nouvelEmporter() { A.infosEmporter(null); },
  // ---- réservations
  async resaJour(n, abs) { const auj = ymd(new Date()); S.resaDate = n === 0 ? auj : abs ? plusJours(auj, n) : plusJours(S.resaDate || auj, n); await loadResa(); render(); },
  async resaDate(v) { if (v) { S.resaDate = v; await loadResa(); render(); } },
  async resaSt(id, st) {
    if (st === 'annulee' && !await demander('Annuler cette réservation ?')) return;
    act(async () => { await api('/api/reservation/statut', { id, statut: st }); toast(st === 'arrivee' ? 'Client arrivé ✓' : 'Enregistré ✓'); await refresh(); });
  },
  resaSite() { act(async () => { toast('Lecture des mails du site…'); const r = await api('/api/reservations/site', {}); toast(r.erreur ? r.erreur : 'Réservations du site à jour ✓', !!r.erreur, 5000); await refresh(); }); },
  resaForm(id, confirmer) {
    const ex = id ? [...(S.resa ? S.resa.reservations : []), ...(S.resaConfirmer || [])].find(r => r.id === id) : null;
    const auj = ymd(new Date());
    const st = ex ? { ...ex } : { date: S.resaDate && S.resaDate >= auj ? S.resaDate : auj, heure: '', nom: '', tel: '', couverts: 2, salle: '', table: '', note: '', source: 'telephone' };
    st.champ = st.champ || 'rs-nom'; st.kb = !ex;
    const heures = []; for (let h = 9; h <= 22; h++) for (const m of [0, 30]) heures.push(String(h).padStart(2, '0') + ':' + (m ? '30' : '00'));
    const draw = () => {
      const salle = S.etat.config.salles.find(x => x.id === st.salle);
      const prises = new Map((st._liste || (S.resa && S.resa.date === st.date ? S.resa.reservations : [])).filter(r => r.id !== st.id && r.salle === st.salle && ['prevue', 'a_confirmer'].includes(r.statut) && st.heure && Math.abs(minR(r.heure) - minR(st.heure)) < 120).map(r => [r.table, r]));
      modal(mh(ex ? (confirmer ? 'Confirmer la réservation du site' : 'Modifier la réservation') : 'Nouvelle réservation') + `
      ${confirmer ? '<p class="pill warn" style="display:block;padding:8px 12px;border-radius:10px">Vérifiez avec le client (WhatsApp ou téléphone), choisissez la table, puis confirmez.</p>' : ''}
      <div class="row"><div class="field grow"><label>Nom du client</label><input id="rs-nom" value="${esc(st.nom)}" onfocus="A.rsf('rs-nom')" oninput="A.rss('nom',this.value)"></div>
        <div class="field grow"><label>Téléphone</label><input id="rs-tel" inputmode="tel" value="${esc(st.tel)}" onfocus="A.rsf('rs-tel')" oninput="A.rss('tel',this.value)"></div></div>
      <div class="field"><label>Remarque (anniversaire, chaise bébé…)</label><input id="rs-note" value="${esc(st.note)}" onfocus="A.rsf('rs-note')" oninput="A.rss('note',this.value)"></div>
      
      <div class="rs-g"><label>Jour</label><div class="chips">${[0, 1, 2].map(n => { const d = plusJours(auj, n); return `<button class="chip big ${st.date === d ? 'on' : ''}" onclick="A.rsv('date','${d}')">${n === 0 ? 'Aujourd’hui' : n === 1 ? 'Demain' : new Date(d + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long' })}</button>`; }).join('')}
        <input type="date" class="rdate" value="${st.date}" min="${auj}" onchange="A.rsv('date',this.value)"></div></div>
      <div class="rs-g"><label>Heure</label><div class="chips rs-h">${heures.map(h => `<button class="chip ${st.heure === h ? 'on' : ''}" onclick="A.rsv('heure','${h}')">${h.replace(':', 'h')}</button>`).join('')}</div></div>
      ${ex ? '' : `<div class="rs-g"><label>Reçue par</label><div class="chips"><button class="chip big ${st.source !== 'whatsapp' ? 'on' : ''}" onclick="A.rsv('source','telephone')">📞 Téléphone</button><button class="chip big ${st.source === 'whatsapp' ? 'on' : ''}" onclick="A.rsv('source','whatsapp')">💬 WhatsApp</button></div></div>`}
      <div class="rs-g"><label>Personnes</label><div class="chips">${[1, 2, 3, 4, 5, 6, 7, 8, 10, 12].map(n => `<button class="chip big ${+st.couverts === n ? 'on' : ''}" onclick="A.rsv('couverts',${n})">${n}</button>`).join('')}
        <button class="chip big" onclick="A.rsv('couverts',${Math.max(1, (+st.couverts || 0) + 1)})">+1</button>${+st.couverts > 12 || ![1, 2, 3, 4, 5, 6, 7, 8, 10, 12].includes(+st.couverts) ? `<b style="align-self:center;font-size:20px">${st.couverts}</b>` : ''}</div></div>
      <div class="rs-g"><label>Salle</label><div class="chips"><button class="chip big ${!st.salle ? 'on' : ''}" onclick="A.rsv('salle','')">Pas encore</button>${S.etat.config.salles.map(x => `<button class="chip big ${st.salle === x.id ? 'on' : ''}" onclick="A.rsv('salle','${x.id}')">${esc(x.nom)}</button>`).join('')}</div></div>
      ${salle ? `<div class="rs-g"><label>Table ${st.heure ? '' : '(choisissez d’abord l’heure pour voir les tables prises)'}</label><div class="rs-t"><button class="${!st.table ? 'on' : ''}" onclick="A.rsv('table','')">—</button>${salle.tables.map(t => { const p = prises.get(t.n); return `<button class="${st.table === t.n ? 'on' : ''} ${p ? 'prise' : ''}" ${p ? `title="${esc(p.nom)} ${p.heure}"` : ''} onclick="A.rsv('table','${jsq(t.n)}')">${esc(t.n)}${p ? `<small>${p.heure.replace(':', 'h')}</small>` : ''}</button>`; }).join('')}</div></div>` : ''}
      <div class="mf"><button class="btn" onclick="A.close()">Annuler</button><button class="btn dark big" onclick="A.rsok()">${confirmer ? 'Confirmer la réservation' : ex ? 'Enregistrer' : 'Enregistrer la réservation'}</button></div>`, true);
    };
    A.rsf = c => { if (st.champ !== c || !st.kb) { st.champ = c; st.kb = true; draw(); const i = document.getElementById(c); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } } };
    A.rskb = on => { st.kb = !!on; draw(); };
    A.rss = (k, v) => { st[k] = v; };
    A.rsv = async (k, v) => { st[k] = v; st.kb = false; if (k === 'salle') st.table = ''; if (k === 'date') { const r = await api('/api/reservations?du=' + v + '&au=' + v).catch(() => null); st._liste = r ? r.reservations : []; } draw(); };
    A.rsok = (forcer) => act(async () => {
      try { await api('/api/reservation', { ...st, _liste: undefined, id: ex ? ex.id : undefined, confirmer: !!confirmer, forcer: !!forcer }); }
      catch (e) { if (e.status === 409 && await demander(e.message + '. Réserver quand même ?')) return A.rsok(true); throw e; }
      closeModal(); toast(confirmer ? 'Réservation confirmée ✓' : 'Réservation enregistrée ✓'); S.resaDate = st.date; if (S.view !== 'resa') S.view = 'resa'; await refresh();
    });
    draw();
  },
  // ---- encaissement rapide en espèces (le cas habituel)
  async payer() {
    let c = cmd();
    if (S.draft.length) {
      if (S.envoiEnCours) return;
      S.envoiEnCours = true;
      const corps = avecOperation(S.envoiOperation ||= {}, { id: c.id, lignes: S.draft.slice() });
      let r;
      try { r = await act(() => api('/api/commande/envoyer', corps)); }
      finally { S.envoiEnCours = false; }
      if (!r) return; S.envoiOperation = null; S.draft = []; showErrs(r); await refresh(); c = cmd(); if (!c) return;
    }
    // 3.8.2 : la table du patron est toujours offerte
    if (c.salle !== 'comptoir' && c.salle !== 'emporter' && String(c.table) === String(S.etat.config.tablePatron)) return A.encaisser();
    const n = totalCmd(c);
    let recu = '';
    let avecTicket = !!S.etat.config.ticketAuto; const ticket = () => avecTicket;
    const billets = () => { const s = new Set(); for (const m of [500, 1000, 2000, 5000, 10000]) s.add((Math.floor(n / m) + 1) * m); if (n < 20000) s.add(20000); return [...s].sort((a, b) => a - b).slice(0, 6); };
    const draw = () => {
      const r = +recu || 0, rendu = r - n;
      const lignes = c.lignes.filter(l => !l.annule && !l.paye);
      modal(`<div class="ps">
        <div class="ps-l"><div class="ps-t">${esc(titreCmd(c))}</div><div class="ps-s">${c.couverts} couv. · ${lignes.reduce((a, l) => a + l.qte, 0)} articles</div>
          <div class="ps-lines">${lignes.map(l => `<div><span>${l.qte}</span><span>${esc(l.nom)}${(l.opts || []).length ? '<small>' + l.opts.map(o => esc(o.nom)).join(', ') + '</small>' : ''}</span><b class="num">${l.offert ? 'offert' : fmt(l.qte * l.prix)}</b></div>`).join('')}</div>
          <div class="ps-tot"><span>Total</span><b class="num">${fmt(n)} DA</b></div>
          <div class="ps-other"><span>Autre paiement</span>
            <div><button onclick="A.encaisser('tpe')">Carte TPE</button><button onclick="A.encaisser('cheque')">Chèque</button><button onclick="A.encaisser('societe')">Facture</button><button onclick="A.encaisser('offert')">Offert</button></div>
            <div><button onclick="A.encaisser('especes')">Partager / plusieurs</button><button onclick="A.separer()">Séparer</button><button onclick="A.encaisser('especes',null,true)">Remise</button></div></div></div>
        <div class="ps-r"><button class="x" onclick="A.close()">×</button>
          <div class="ps-k">Espèces</div>
          <button class="ps-exact" onclick="A.cgo(${n})"><small>Le client donne le compte juste</small>${fmt(n)} DA</button>
          <div class="ps-k">Ou il donne :</div>
          <div class="ps-bil">${billets().map(b => `<button class="${r === b ? 'on' : ''}" onclick="A.cb(${b})"><b class="num">${fmt(b)}</b><small>rendre ${fmt(b - n)}</small></button>`).join('')}</div>
          <div class="ps-k">Autre montant</div>
          <div class="ps-in"><div class="num">${r ? fmt(r) : '<span class="muted">0</span>'} <small>DA</small></div>${numpad('cash', v => { recu = v; draw(); })}</div>
          <div class="ps-rendu ${r && rendu < 0 ? 'bad' : ''}"><span>${r && rendu < 0 ? 'Il manque' : 'À rendre'}</span><b class="num">${r ? fmt(Math.abs(rendu)) + ' DA' : '—'}</b></div>
          <div class="ps-foot"><label class="chk"><input type="checkbox" ${ticket() ? 'checked' : ''} onchange="A.ctk(this.checked)"> Imprimer le ticket</label>
          <button class="btn ok big" ${r >= n ? '' : 'disabled'} onclick="A.cgo(${r})">Valider${r > n ? ' · rendre ' + da(rendu) : ''}</button></div>
        </div></div>`, 'full');
      npv.cash = recu;
    };
    A.cb = b => { recu = String(b); draw(); };
    A.ctk = v => { avecTicket = v; };
    const operationPaiement = {};
    A.cgo = montant => act(async () => {
      const corps = avecOperation(operationPaiement, { id: c.id, paiements: [{ mode: 'especes', montant }], imprimer: ticket() });
      const r = await api('/api/commande/encaisser', corps);
      closeModal(); showErrs(r);
      const t = r.ticket;
      if (t.rendu > 0) modal(`<div class="rendu-big"><div>Rendre au client</div><b class="num">${da(t.rendu)}</b><button class="btn dark big" onclick="A.close()">OK</button></div>`);
      else toast('Encaissé ✓ ' + da(t.net), false, 3000);
      if (t.rendu > 0) setTimeout(() => { if ($('.rendu-big')) closeModal(); }, 8000);
      S.draft = []; S.cmdId = null; S.view = c.salle === 'comptoir' || c.salle === 'emporter' ? (peut('caissier') && c.salle === 'comptoir' ? 'caisse' : 'tables') : 'tables';
      if (S.view === 'caisse') await loadCaisse();
      refresh();
    });
    npv.cash = ''; draw();
  },
});

// ------------------------------------------------------------ Rendu

// ------------------------------------------------------------ Commandes QR des clients (3.6.0)
// Bouton flottant en bas à droite + petit panneau : n'empêche jamais de travailler sur le reste de l'écran.
S.qr = { ouvert: false, retirer: {}, refus: null, vus: null };
// 3.12.1 : sonnerie bien audible (3 fois ding-dong) à chaque nouvelle commande, rappel toutes les 30 s tant qu'elle attend
function sonQr() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    for (let r = 0; r < 3; r++) [1319, 988].forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(); o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      const t = actx.currentTime + r * .9 + i * .35; g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(.7, t + .02); g.gain.exponentialRampToValueAtTime(.001, t + .5); o.start(t); o.stop(t + .52);
    });
  } catch (e) {}
}
function qrSonner(attente, son) {
  if (!son) { S.qr.vus = new Set(attente.map(x => x.id)); return; }
  const ids = new Set(attente.map(x => x.id));
  const nv = S.qr.vus ? attente.filter(x => !S.qr.vus.has(x.id)) : [];
  if (nv.length || (attente.length && Date.now() - (S.qr.dernierSon || 0) > 30000 && S.qr.vus)) { sonQr(); S.qr.dernierSon = Date.now(); }
  S.qr.vus = ids;
}
function qrSurveiller() {
  const q = S.etat && S.etat.qr; if (!q || !q.actif) return;
  qrSonner(q.attente.filter(x => x.statut === 'attente'), q.son);
}
// 3.12.1 : même sans personne de connecté (écran de connexion, écran laissé en veille), les commandes QR s'affichent et sonnent
S.qrVeille = null;
async function qrVeiller() {
  if (S.token && S.etat && S.view !== 'login') return;
  try {
    const r = await fetch('/api/qr/alerte'); if (!r.ok) return;
    const j = await r.json();
    const avant = JSON.stringify(S.qrVeille && S.qrVeille.attente.map(x => x.id));
    S.qrVeille = j.actif ? j : null;
    if (j.actif) qrSonner(j.attente, j.son);
    if (S.view === 'login' && avant !== JSON.stringify(S.qrVeille && S.qrVeille.attente.map(x => x.id))) render();
  } catch (e) {}
}
setInterval(qrVeiller, 3000);
function qrBanniereVeille() {
  const q = S.qrVeille; if (!q || !q.attente.length) return '';
  const p = q.attente[0], n = q.attente.length;
  const titre = (p.type === 'addition' ? 'Addition demandée' : 'Nouvelle commande QR') + (n > 1 ? ' (+' + (n - 1) + ')' : '');
  return `<div id="qralerte" class="veille"><span class="tx"><span class="ti">📱 ${titre}</span>
    <span class="li">${esc(p.salleNom)} · Table ${esc(p.table || '?')} — connectez-vous (badge ou code) pour la valider</span></span></div>`;
}
function qrWidget() {
  if (!peut('serveur')) return '';
  const q = S.etat && S.etat.qr;
  if (!q || !q.actif || S.view === 'login') return '';
  const att = q.attente.filter(x => x.statut === 'attente' || x.statut === 'traitement');
  const echecs = q.attente.filter(x => x.statut === 'acceptee');
  const n = att.length + echecs.length;
  const fab = `<button class="qr-fab ${n ? 'alerte' : ''} ${q.enLigne ? '' : 'horsligne'}" onclick="A.qrToggle()" title="Commandes des clients">📱${n ? '<span class="lb">Commande' + (n > 1 ? 's' : '') + ' QR</span><b>' + n + '</b>' : ''}</button>`;
  if (!S.qr.ouvert) {
    const attente = att.filter(x => x.statut === 'attente');
    const prochaine = attente[0];
    if (!prochaine) return fab;
    const titre = prochaine.type === 'addition' ? 'Addition demandée' : 'Nouvelle commande QR';
    const autres = attente.length - 1;
    return fab + `<button type="button" id="qralerte" onclick="A.qrToggle()">
      <span class="tx"><span class="ti">${titre}${autres ? ' (+' + autres + ')' : ''}</span>
      <span class="li">${esc(prochaine.salleNom)} · Table ${esc(prochaine.table || '?')}</span></span>
      <span class="ok">Voir</span>
    </button>`;
  }
  const ligne = (it, l, i) => {
    const r = (S.qr.retirer[it.id] || []).includes(i);
    return `<div class="qr-ln ${r ? 'retire' : ''}" onclick="A.qrRetirer('${it.id}',${i})"><b>${l.qte}×</b><div class="grow">${esc(l.nom)}${l.opts && l.opts.length ? '<small>' + esc(l.opts.join(', ')) + '</small>' : ''}${l.note ? '<small>« ' + esc(l.note) + ' »</small>' : ''}</div><span>${fmt(l.prix * l.qte)}</span></div>`;
  };
  const carte = it => {
    const tete = `<div class="t"><span>${esc(it.salleNom)} · Table ${esc(it.table || '?')}</span><span class="muted">${hm(it.recu)}</span></div>${it.premiere && it.type !== 'addition' ? '<div class="muted" style="font-size:13px">1re commande : la table s’ouvrira à l’acceptation</div>' : ''}`;
    const al = it.alertes.map(a => `<div class="al ${it.invalide ? 'bad' : ''}">${esc(a)}</div>`).join('');
    if (it.statut === 'acceptee') return `<div class="qr-card echec">${tete}<div class="al bad">Bons NON imprimés : ${esc(it.echecs.join(', '))}. Vérifiez l’imprimante puis réimprimez.</div>
      <div class="act"><button class="btn sm dark" onclick="A.qrReimprimer('${it.id}')">Réimprimer les bons manquants</button><button class="btn sm" onclick="A.qrVuImpr('${it.id}')">C’est réglé</button></div></div>`;
    if (it.type === 'addition') return `<div class="qr-card addition">${tete}<div>Le client demande <b>l’addition</b>.</div>${al}
      <div class="act"><button class="btn sm dark" onclick="A.qrAccepter('${it.id}')">Imprimer l’addition</button><button class="btn sm" onclick="A.qrRefuser('${it.id}','')">Vu</button></div></div>`;
    const ret = S.qr.retirer[it.id] || [];
    const total = it.detail.reduce((s, l, i) => s + (ret.includes(i) ? 0 : l.prix * l.qte), 0);
    const refus = S.qr.refus === it.id ? `<div class="qr-motifs">${['Article indisponible', 'Table non occupée', 'Commande en double', 'Cuisine fermée', 'Merci de voir un serveur'].map(m => `<button class="btn sm" onclick="A.qrRefuser('${it.id}','${jsq(m)}')">${esc(m)}</button>`).join('')}<button class="btn sm ghost" onclick="A.qrRefus(null)">Annuler</button></div>` : '';
    return `<div class="qr-card">${tete}${al}${it.detail.map((l, i) => ligne(it, l, i)).join('')}
      ${it.note ? `<div class="muted" style="margin-top:6px">Note : « ${esc(it.note)} »</div>` : ''}
      <div class="t" style="margin-top:6px"><span>Total</span><span>${da(total)}</span></div>
      ${it.statut === 'traitement' ? '<p class="muted">Acceptation en cours…</p>' : `<div class="act"><button class="btn sm ok" onclick="A.qrAccepter('${it.id}')">Accepter${ret.length ? ' (sans ' + ret.length + ')' : ''}</button><button class="btn sm bad" onclick="A.qrRefus('${it.id}')">Refuser</button></div>${refus}`}
      ${ret.length ? '' : '<p class="muted" style="font-size:13px;margin:6px 0 0">Touchez un article pour le retirer avant d’accepter.</p>'}</div>`;
  };
  const etat = q.enLigne ? '' : `<div class="qr-card echec"><b>Relais injoignable</b><br><span class="muted">${esc(q.erreur || 'Pas de connexion internet')}. Les clients ne peuvent pas commander pour l’instant ; la caisse marche normalement.</span></div>`;
  return fab + `<div class="qr-panel"><h4>📱 Commandes des clients<span class="grow"></span><button class="btn sm ghost" onclick="A.qrToggle()">Fermer</button></h4>${etat}
    ${n ? [...echecs, ...att].map(carte).join('') : '<p class="muted" style="padding:8px">Aucune demande en attente.</p>'}</div>`;
}
function render() {
  if (S.dragging) return;
  const app = $('#app');
  let h;
  if (!S.etat || S.view === 'login') h = viewLogin();
  else if (S.etat.rupturesAFaire) h = viewRupturesJour();
  else if (S.etat.resasAFaire) h = viewResasObligatoires();
  else if (S.view === 'commande') h = viewCommande();
  else if (S.view === 'caisse') h = viewCaisse();
  else if (S.view === 'admin' && peut('admin')) h = viewAdmin();
  else if (S.view === 'maj' && peut('caissier')) h = topbar() + `<div class="main"><div class="panel"><h3>Mises à jour</h3>${admApp(false)}</div><button class="btn" onclick="A.go('caisse')">Retour à la caisse</button></div>`;
  else if (S.view === 'codes' && S.etat.user.gereCodes) h = viewCodes();
  else if (S.view === 'resa' && S.etat.user.role !== 'cuisine') h = viewResa();
  // 3.17.0 : plus d'écran cuisine (pas d'écran en cuisine, les bons sont imprimés). Un compte « cuisine » ne voit que les ruptures.
  else if (S.view === 'kds' || S.etat.user.role === 'cuisine') { S.view = 'kds'; h = topbar() + `<div class="main" style="padding:30px;text-align:center"><p class="muted">Les bons partent sur les imprimantes de la cuisine, du bar et de l’asiatique.</p><button class="btn" onclick="A.ruptures('tous')">Ruptures / épuisés</button></div>`; }
  else { S.view = 'tables'; h = viewTables(); }
  const sels = ['.main', '.fc-art', '.fc-lines', '.fc-grp', '.ed-side', '.kds'];
  const cle = S.view + '|' + S.adminTab + '|' + S.cmdId;
  const sc = S._scKey === cle ? sels.map(q => { const e = app.querySelector(q); return e ? e.scrollTop : 0; }) : [];
  const focusSearch = document.activeElement && document.activeElement.id === 'srch';
  // 3.6.4 : un champ en cours de saisie n'est plus effacé quand l'écran se met à jour tout seul (commandes QR, autres écrans…)
  const ae = document.activeElement;
  let garde = null;
  if (ae && ae.id !== 'srch' && app.contains(ae) && /^(INPUT|TEXTAREA)$/.test(ae.tagName) && S._scKey === cle) {
    let pos = null; try { pos = ae.selectionStart; } catch (x) {}
    garde = { i: [...app.querySelectorAll('input,textarea')].indexOf(ae), id: ae.id, type: ae.type, v: ae.value, pos };
  }
  if (S.etat && S.view !== 'login') h = `<div class="shell">${rail()}<main class="pane">${h}</main></div>`;
  if (S.etat && S.view !== 'login') {
    const z = S.etat.raseAutoEtat;
    if (z && z.dansCinqMinutes) {
      const bouton = peut('admin') ? '<button class="btn dark" onclick="A.reporterRase()">Reporter de 30 min</button>' : '';
      h = '<div style="background:#ffe4ad;color:#362200;padding:12px;text-align:center;font-weight:bold">La caisse va faire la rase à ' + hm(z.ts) + ' ' + bouton + '</div>' + h;
    }
  }
  if (S.etat && S.view !== 'login') h += qrWidget();
  else if (S.view === 'login') h += qrBanniereVeille();
  const qp = app.querySelector('.qr-panel'), qrScroll = qp ? qp.scrollTop : 0;
  app.innerHTML = h;
  { const np = app.querySelector('.qr-panel'); if (np) np.scrollTop = qrScroll; }
  S._scKey = cle;
  sels.forEach((q, i) => { const e = app.querySelector(q); if (e && sc[i]) e.scrollTop = sc[i]; });
  if (garde) {
    const e = garde.id ? document.getElementById(garde.id) : app.querySelectorAll('input,textarea')[garde.i];
    if (e && app.contains(e) && e.type === garde.type) {
      const change = e.value !== garde.v;
      if (change) e.value = garde.v;
      e.focus();
      if (change) VKB.modif = true; // le « change » sera envoyé en quittant le champ
      try { const p = garde.pos == null ? e.value.length : garde.pos; e.setSelectionRange(p, p); } catch (x) {}
    }
  }
  if (focusSearch) { const i = $('#srch'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  const l = app.querySelector('.fc-lines'); if (l && S.view === 'commande' && S._lastDraft !== S.draft.length) { l.scrollTop = l.scrollHeight; S._lastDraft = S.draft.length; }
  fitPlans();
}
// clavier : code au clavier sur l'écran de connexion (le badge est géré à part)
document.addEventListener('keydown', e => {
  if (S.view === 'login' && !$('#modal').innerHTML) { if (/^\d$/.test(e.key)) A.pin(e.key); else if (e.key === 'Backspace') A.pin('C'); else if (e.key === 'Enter') { e.preventDefault(); if (!e.repeat) A.pin('OK'); } }
  else if (e.key === 'Escape') closeModal();
});

// ------------------------------------------------------------ Clavier à l'écran partout (3.6.3)
// Écrans tactiles sans clavier : dès qu'un champ à écrire est touché, un clavier s'ouvre en bas de l'écran.
// Les touches ne prennent pas le focus (pointerdown/mousedown annulés) : le champ reste actif.
const VKB = { el: null, cible: null, id: '', mode: 'abc', maj: false, modif: false };
const VKB_TYPES = ['', 'text', 'search', 'password', 'email', 'tel', 'url', 'number'];
function vkbChamp(e) {
  if (!e || e.disabled || e.readOnly || (e.dataset && 'nokb' in e.dataset)) return false;
  if (e.tagName === 'TEXTAREA') return true;
  return e.tagName === 'INPUT' && VKB_TYPES.includes((e.getAttribute('type') || '').toLowerCase());
}
function vkbNum(e) { const t = (e.getAttribute('type') || '').toLowerCase(), m = (e.getAttribute('inputmode') || '').toLowerCase(); return t === 'number' || t === 'tel' || ['numeric', 'decimal', 'tel'].includes(m); }
function vkbDessin() {
  const k = (c, cl, t) => `<button type="button" data-k="${esc(c)}"${cl ? ` class="${cl}"` : ''}>${t || esc(c)}</button>`;
  let h;
  if (VKB.mode === '123') {
    const tel = VKB.cible && ((VKB.cible.getAttribute('type') || '') === 'tel' || (VKB.cible.getAttribute('inputmode') || '') === 'tel');
    h = `<div class="vkb-num">${['7', '8', '9', '4', '5', '6', '1', '2', '3'].map(c => k(c)).join('')}${k(tel ? '+' : (VKB.cible && VKB.cible.type === 'number' ? '.' : ','))}${k('0')}${k('⌫', 'fn', '⌫')}</div>
      <div class="vkb-r">${k('ABC', 'fn', 'ABC')}${k('C', 'fn', 'Effacer')}${k('⏎', 'ok', 'OK')}${k('⌄', 'fn', '⌄')}</div>`;
  } else {
    const rangs = ['1234567890', 'azertyuiop', 'qsdfghjklm', "wxcvbn,.'-", 'éèêàçù@:/?'];
    const L = c => VKB.maj && /[a-zéèêàçù]/.test(c) ? c.toUpperCase() : c;
    h = rangs.map((r, n) => `<div class="vkb-r">${n === 3 ? k('⇧', 'fn' + (VKB.maj ? ' on' : ''), '⇧ Maj') : ''}${[...r].map(c => k(L(c))).join('')}${n === 3 ? k('⌫', 'fn', '⌫') : ''}</div>`).join('') +
      `<div class="vkb-r">${k('123', 'fn', '123')}${k(' ', 'sp', 'espace')}${k('C', 'fn', 'Effacer')}${k('⏎', 'ok', 'OK')}${k('⌄', 'fn', '⌄')}</div>`;
  }
  VKB.el.innerHTML = h;
  document.documentElement.style.setProperty('--vkbh', VKB.el.offsetHeight + 'px');
}
function vkbMontrer(e) {
  if (!VKB.el) {
    VKB.el = document.createElement('div'); VKB.el.id = 'vkb'; VKB.el.hidden = true; document.body.appendChild(VKB.el);
    const stop = ev => ev.preventDefault();
    VKB.el.addEventListener('pointerdown', stop); VKB.el.addEventListener('mousedown', stop);
    VKB.el.addEventListener('click', ev => { const b = ev.target.closest('button[data-k]'); if (b) vkbTouche(b.dataset.k); });
  }
  if (VKB.cible !== e) { VKB.modif = false; VKB.maj = false; }
  VKB.cible = e; VKB.id = e.id || '';
  VKB.mode = vkbNum(e) ? '123' : (VKB.el.hidden || VKB.mode === '123' ? 'abc' : VKB.mode);
  VKB.el.hidden = false; document.body.classList.add('vkb-on'); vkbDessin();
  setTimeout(() => { try { e.scrollIntoView({ block: 'nearest' }); } catch (x) {} }, 30);
}
function vkbCacher() { if (!VKB.el) return; VKB.el.hidden = true; document.body.classList.remove('vkb-on'); VKB.cible = null; }
function vkbChange(e) { if (VKB.modif && e && document.contains(e)) { VKB.modif = false; e.dispatchEvent(new Event('change', { bubbles: true })); } }
function vkbTouche(k) {
  let e = VKB.cible;
  if (!e || !document.contains(e)) { e = VKB.id ? document.getElementById(VKB.id) : null; if (!e) return vkbCacher(); VKB.cible = e; }
  if (k === '⌄') { vkbChange(e); e.blur(); return vkbCacher(); }
  if (k === 'ABC' || k === '123') { VKB.mode = k === 'ABC' ? 'abc' : '123'; return vkbDessin(); }
  if (k === '⇧') { VKB.maj = !VKB.maj; return vkbDessin(); }
  if (k === '⏎') {
    if (e.tagName === 'TEXTAREA') k = '\n';
    else { vkbChange(e); e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); if (document.contains(e)) e.blur(); return vkbCacher(); }
  }
  let v = e.value, d = null, f = null;
  try { d = e.selectionStart; f = e.selectionEnd; } catch (x) {}
  if (d == null || f == null) { d = f = v.length; }
  if (k === 'C') { v = ''; d = 0; }
  else if (k === '⌫') { if (d !== f) { v = v.slice(0, d) + v.slice(f); } else if (d > 0) { v = v.slice(0, d - 1) + v.slice(d); d--; } }
  else {
    const t = (e.getAttribute('type') || '').toLowerCase();
    if (!VKB.maj && !['email', 'url', 'password'].includes(t) && !/^(off|none)$/i.test(e.getAttribute('autocapitalize') || '') && !/https?:|@|www/i.test(e.placeholder || '') && k.length === 1 && /[a-zéèêàçù]/.test(k) && (d === 0 || /[.!?]\s$/.test(v.slice(0, d)))) k = k.toUpperCase();
    const max = e.maxLength > 0 ? e.maxLength : Infinity;
    if (v.length - (f - d) + k.length > max) return;
    v = v.slice(0, d) + k + v.slice(f); d += k.length;
    if (VKB.maj) { VKB.maj = false; vkbDessin(); }
  }
  e.value = v; VKB.modif = true;
  e.dispatchEvent(new Event('input', { bubbles: true }));
  // si l'écran a été redessiné, on retrouve le champ par son id
  if (!document.contains(e) && VKB.id) { const n = document.getElementById(VKB.id); if (n) { VKB.cible = e = n; d = n.value.length; } }
  if (document.activeElement !== e) e.focus();
  try { e.setSelectionRange(d, d); } catch (x) {}
}
document.addEventListener('focusin', ev => { if (vkbChamp(ev.target)) vkbMontrer(ev.target); });
document.addEventListener('focusout', ev => {
  if (ev.target === VKB.cible) vkbChange(ev.target);
  setTimeout(() => { if (!vkbChamp(document.activeElement)) vkbCacher(); }, 60);
});

(async function start() {
  live();
  if (S.token) { try { S.etat = await api('/api/etat'); S.view = S.etat.user.role === 'cuisine' ? 'kds' : 'tables'; alertesPrets(); } catch (e) { S.token = ''; } }
  render();
  setInterval(() => { if (S.view === 'tables' && !$('#modal').innerHTML) render(); }, 20000);
  // 3.18.0 : « pas de réponse » rebloque la caisse au bout de 30 min : on relit l'état chaque minute
  setInterval(() => { if (S.token && S.etat && S.etat.user && S.etat.user.role === 'caissier') refresh(); }, 60000);
})();
