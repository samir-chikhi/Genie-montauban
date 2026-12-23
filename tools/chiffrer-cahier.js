#!/usr/bin/env node
// Fabrique cahier-outils.html : le contenu (_prive/) est chiffré (AES-256-GCM, clé dérivée
// d'une phrase secrète), seul le résultat chiffré part dans le dépôt public.
// Usage : node tools/chiffrer-cahier.js
// La phrase est lue dans la variable CAHIER_PHRASE, sinon dans _prive/phrase-secrete.txt
// (créée au premier lancement).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const racine = path.join(__dirname, '..');
const prive = path.join(racine, '_prive');
const ITERATIONS = 600000;

// Deux accès au même contenu (lecture seule) : le tien et celui des administrateurs.
// Pour changer une phrase (départ d'un administrateur) : supprimer son fichier, relancer, publier.
function lirePhrase(fichier, variable) {
  let p = (process.env[variable] || '').trim();
  const chemin = path.join(prive, fichier);
  if (!p && fs.existsSync(chemin)) p = fs.readFileSync(chemin, 'utf8').trim();
  if (p) return p;
  // 20 caractères sans ambiguïté (pas de 0/O, 1/l) : environ 99 bits.
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  p = Array.from({ length: 20 }, (_, i) => (i && i % 5 === 0 ? '-' : '') + alphabet[crypto.randomInt(alphabet.length)]).join('');
  fs.writeFileSync(chemin, p + '\n');
  console.log('Phrase secrète créée dans _prive/' + fichier);
  return p;
}
const phrases = [
  lirePhrase('phrase-secrete.txt', 'CAHIER_PHRASE'),
  lirePhrase('phrase-admins.txt', 'CAHIER_PHRASE_ADMINS'),
];

const donnees = require(path.join(prive, 'cahier.js'));
donnees.fiches = fs.readdirSync(racine)
  .filter(n => /_process_.*\.md$/.test(n))
  .sort()
  .map(n => ({ nom: n, texte: fs.readFileSync(path.join(racine, n), 'utf8') }));

// Contrôle : chaque outil cité doit exister (sinon la carte aurait des trous).
const ids = new Set(donnees.outils.map(o => o.id));
const cites = [
  ...donnees.outils.flatMap(o => o.liens),
  ...donnees.parcours.flatMap(p => p.etapes.map(e => e[0])),
  ...donnees.procedures.flatMap(p => p.outils),
];
const inconnus = [...new Set(cites.filter(i => !ids.has(i)))];
if (inconnus.length) throw new Error('Outils inconnus : ' + inconnus.join(', '));

const clair = JSON.stringify(donnees);
const coffres = phrases.map(phrase => {
  const sel = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cle = crypto.pbkdf2Sync(phrase, sel, ITERATIONS, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', cle, iv);
  const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final(), c.getAuthTag()]);
  return { it: ITERATIONS, sel: sel.toString('base64'), iv: iv.toString('base64'), d: chiffre.toString('base64') };
});

const gabarit = fs.readFileSync(path.join(__dirname, 'cahier-gabarit.html'), 'utf8');
fs.writeFileSync(path.join(racine, 'cahier-outils.html'), gabarit.replace('__COFFRE__', () => JSON.stringify(coffres)));
console.log(`cahier-outils.html : ${donnees.outils.length} outils, ${donnees.parcours.length} parcours, ${donnees.procedures.length} procédures, ${donnees.fiches.length} fiche(s).`);
