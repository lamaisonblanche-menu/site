// Remplit la caisse de démonstration avec un service fictif (commandes, encaissements, tables ouvertes).
// Usage : node remplir-demo.js [http://localhost:8099]
'use strict';
const BASE = process.argv[2] || 'http://localhost:8099';
let graine = 7;
const alea = () => (graine = (graine * 16807) % 2147483647) / 2147483647;
const pick = a => a[Math.floor(alea() * a.length)];

async function api(token, route, corps) {
  const r = await fetch(BASE + route, { method: corps ? 'POST' : 'GET', headers: { 'content-type': 'application/json', 'x-token': token || '' }, body: corps ? JSON.stringify(corps) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(route + ' : ' + (j.error || r.status));
  return j;
}
const login = async pin => (await api('', '/api/login', { pin })).token;

(async () => {
  const caisse = await login('1111');
  await api(caisse, '/api/ruptures/valider', {});
  const serveurs = [await login('2222'), await login('3333')];
  const etat = await api(caisse, '/api/etat');
  const produits = (etat.produits || []).filter(p => p.actif !== false && !/^essai-/.test(p.id) && p.id !== 'supplement-fixe');
  const parCat = c => produits.filter(p => p.cat === c);
  const cats = [...new Set(produits.map(p => p.cat))];
  const tables = [];
  for (const s of etat.config.salles) for (const t of s.tables) tables.push({ salle: s.id, table: t.n });

  const ligne = p => {
    const l = { pid: p.id, qte: alea() < 0.2 ? 2 : 1 };
    if ((p.options || []).includes('cuisson')) l.opts = [{ g: 'cuisson', i: 1 + Math.floor(alea() * 2) }];
    return l;
  };
  const commande = async (tok, t, encaisser) => {
    const couverts = 1 + Math.floor(alea() * 4);
    const c = await api(tok, '/api/commande/ouvrir', { ...t, couverts });
    const lignes = [];
    for (let i = 0; i < couverts; i++) {
      for (const cat of cats) {
        const liste = parCat(cat);
        if (!liste.length) continue;
        const proba = /boisson/.test(cat) ? 0.8 : /plat|pates/.test(cat) ? 0.7 : 0.35;
        if (alea() < proba) lignes.push(ligne(pick(liste)));
      }
    }
    if (!lignes.length) lignes.push(ligne(pick(produits)));
    await api(tok, '/api/commande/envoyer', { id: c.id, lignes });
    if (encaisser) {
      const r = alea(), mode = r < 0.75 ? 'especes' : r < 0.9 ? 'tpe' : 'societe';
      await api(caisse, '/api/commande/encaisser', { id: c.id, mode, societe: mode === 'societe' ? 'Société Démo SARL' : undefined });
    }
  };
  const melange = tables.slice().sort(() => alea() - 0.5);
  let n = 0;
  for (const t of melange.slice(0, 18)) { await commande(pick(serveurs), t, true); n++; }
  for (const t of melange.slice(18, 24)) { await commande(pick(serveurs), t, false); n++; }
  // deux commandes à emporter
  for (let i = 0; i < 2; i++) {
    const c = await api(caisse, '/api/commande/ouvrir', { salle: 'emporter', client: { nom: pick(['M. Amrani', 'Mme Benali', 'Sami']), tel: '' } });
    await api(caisse, '/api/commande/envoyer', { id: c.id, lignes: [ligne(pick(parCat('plats'))), ligne(pick(parCat('boissons-fraiches')))] });
    await api(caisse, '/api/commande/encaisser', { id: c.id, mode: 'especes' });
  }
  await api(caisse, '/api/sortie', { montant: 2500, motif: 'Achat marché', note: 'Herbes fraîches' }).catch(e => console.log('sortie :', e.message));
  console.log('Démo remplie :', n, 'tables (dont 6 encore ouvertes) + 2 à emporter.');
})().catch(e => { console.error(e.message); process.exit(1); });
