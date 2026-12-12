'use strict';
// Pour les tests : décale l'horloge du serveur.
//  - FAUSSE_HEURE = « HH:MM » : heure locale d'aujourd'hui au démarrage (repris de a2fe107) ;
//  - FAUSSE_TS = horodatage en millisecondes (date ET heure, pour passer minuit) — 3.22.1.
// Usage : node -r ./fausse-heure.js server.js
if (process.env.FAUSSE_HEURE || process.env.FAUSSE_TS) {
  const Vraie = Date;
  let cibleMs;
  if (process.env.FAUSSE_TS) cibleMs = Number(process.env.FAUSSE_TS);
  else { const [h, m] = process.env.FAUSSE_HEURE.split(':').map(Number); const c = new Vraie(); c.setHours(h, m, 0, 0); cibleMs = c.getTime(); }
  const decalage = cibleMs - Vraie.now();
  class FausseDate extends Vraie {
    constructor(...a) { if (a.length) super(...a); else super(Vraie.now() + decalage); }
    static now() { return Vraie.now() + decalage; }
  }
  global.Date = FausseDate;
}
