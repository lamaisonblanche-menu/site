'use strict';
// Pour les tests : décale l'horloge du serveur (FAUSSE_HEURE = « HH:MM », heure locale d'aujourd'hui au démarrage).
// Usage : node -r ./fausse-heure.js server.js
if (process.env.FAUSSE_HEURE) {
  const Vraie = Date;
  const [h, m] = process.env.FAUSSE_HEURE.split(':').map(Number);
  const cible = new Vraie(); cible.setHours(h, m, 0, 0);
  const decalage = cible.getTime() - Vraie.now();
  class FausseDate extends Vraie {
    constructor(...a) { if (a.length) super(...a); else super(Vraie.now() + decalage); }
    static now() { return Vraie.now() + decalage; }
  }
  global.Date = FausseDate;
}
