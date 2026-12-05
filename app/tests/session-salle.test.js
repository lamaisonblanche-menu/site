'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../core/public/app.js'), 'utf8').split('(async function start()')[0];

function ecran(hostname = '192.168.1.10') {
  const element = { addEventListener() {} };
  const contexte = vm.createContext({
    location: { hostname }, window: { addEventListener() {} },
    // 3.14.3 : getElementById est utilisé depuis 3.14.2 (fenêtre Oui/Non #dlg) ; null = aucune fenêtre ouverte
    document: { addEventListener() {}, querySelector: () => element, getElementById: () => null },
    localStorage: { getItem: () => null, removeItem() {} },
    // 3.15.2 : setTimeout est appelé au chargement depuis 3.15.1 (vérification « mauvaise caisse »)
    setInterval() {}, setTimeout() {}, clearTimeout() {}, crypto: require('node:crypto').webcrypto,
  });
  vm.runInContext(source, contexte);
  return code => vm.runInContext(code, contexte);
}

function connecter(evaluer, role = 'serveur') {
  evaluer(`render = () => {}; refresh = () => {}; toast = () => {}; api = async () => {};
    S.token = 'session'; S.view = 'commande'; S.cmdId = 'T1';
    S.etat = { user: { id: 'u1', role: '${role}' }, config: { deconnexionServeurSec: 0 }, commandes: [{ id: 'T1' }] };
    S.draft = [{ pid: 'plat', qte: 1 }];`);
}

test('Le poste de salle verrouille après 30 secondes et rend le brouillon à son auteur', () => {
  const evaluer = ecran();
  connecter(evaluer);
  evaluer('lastTouch = Date.now() - 31000; verifierInactivite()');
  assert.equal(evaluer('S.view'), 'login');
  assert.equal(evaluer('S.token'), '');
  connecter(evaluer);
  evaluer("S.etat.user.id = 'u2'; A.voir('T1')");
  assert.equal(evaluer('S.draft.length'), 0);
  evaluer("S.etat.user.id = 'u1'; A.voir('T1')");
  assert.equal(evaluer('S.draft.length'), 1);
});

test('Caisse principale : serveur ET caissier reviennent à l’écran du code après 30 s (brouillon gardé)', () => {
  const evaluer = ecran('127.0.0.1');
  connecter(evaluer, 'serveur');
  evaluer('lastTouch = Date.now() - 31000; verifierInactivite()');
  assert.equal(evaluer('S.view'), 'login');
  for (const role of ['caissier', 'admin']) {
    const ev2 = ecran('127.0.0.1');
    connecter(ev2, role);
    ev2("document.querySelector = () => ({ hidden: true, addEventListener() {} })");
    ev2('lastTouch = Date.now() - 31000; verifierInactivite()');
    assert.equal(ev2('S.view'), 'login');
    assert.equal(ev2('S.token'), '');
    connecter(ev2, role); ev2('S.draft = []');
    ev2("A.voir('T1')");
    assert.equal(ev2('S.draft.length'), 1);
  }
  // Fenêtre ouverte (encaissement) : 2 min de délai
  const ev3 = ecran('127.0.0.1');
  connecter(ev3, 'caissier');
  ev3("document.querySelector = () => ({ hidden: false, addEventListener() {} })");
  ev3('lastTouch = Date.now() - 60000; verifierInactivite()');
  assert.equal(ev3('S.view'), 'commande');
  ev3('lastTouch = Date.now() - 121000; verifierInactivite()');
  assert.equal(ev3('S.view'), 'login');
});

test('Écran de salle : un caissier ou le responsable est aussi déconnecté après 30 s, même si le réglage dit 0', () => {
  for (const role of ['caissier', 'admin']) {
    const evaluer = ecran();
    connecter(evaluer, role);
    evaluer('lastTouch = Date.now() - 31000; verifierInactivite()');
    assert.equal(evaluer('S.view'), 'login');
  }
  const evaluer = ecran();
  connecter(evaluer);
  evaluer('lastTouch = Date.now() - 20000; verifierInactivite()');
  assert.equal(evaluer('S.view'), 'commande');
});

test('Envoyer quitte toujours la table pour tous les rôles, même si une imprimante ne répond pas', async () => {
  for (const role of ['serveur', 'caissier']) {
    const evaluer = ecran();
    connecter(evaluer, role);
    evaluer('modal = () => {}');
    await evaluer("api = async () => ({ erreurs: ['Imprimante indisponible'] }); A.envoyer()");
    assert.equal(evaluer('S.view'), 'tables');
    assert.equal(evaluer('S.draft.length'), 0);
    connecter(evaluer, role);
    await evaluer("api = async () => ({ erreurs: [] }); A.envoyer()");
    assert.equal(evaluer('S.view'), 'login', 'envoi réussi sur un écran de salle : retour à l’écran du code');
    assert.equal(evaluer('S.token'), '');
    connecter(evaluer, role);
    await evaluer("api = async () => { throw new Error('réseau'); }; A.envoyer()");
    assert.equal(evaluer('S.view'), 'commande', 'sans réponse de la caisse, on reste sur la table avec les articles');
    assert.equal(evaluer('S.draft.length'), 1);
  }
  // Caisse principale : le caissier reste sur le plan après Envoyer, le serveur revient au code
  for (const [role, vue] of [['caissier', 'tables'], ['serveur', 'login']]) {
    const evaluer = ecran('127.0.0.1');
    connecter(evaluer, role);
    await evaluer("api = async () => ({ erreurs: [] }); A.envoyer()");
    assert.equal(evaluer('S.view'), vue);
  }
});
