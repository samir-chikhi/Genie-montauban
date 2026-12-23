#!/usr/bin/env node
// Fabrique cahier-outils.html : le contenu (_prive/cahier.json) est chiffré (AES-256-GCM, clé
// dérivée d'une phrase secrète), seul le résultat chiffré part dans le dépôt public.
//
//   node tools/chiffrer-cahier.js                      reconstruit la page
//   node tools/chiffrer-cahier.js --importer <fichier> reprend les changements téléchargés depuis la page
//
// Deux accès : le propriétaire (_prive/phrase-secrete.txt, peut préparer des ajouts) et les
// administrateurs (_prive/phrase-admins.txt, lecture seule). Pour changer une phrase : supprimer
// son fichier, relancer, publier.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const racine = path.join(__dirname, '..');
const prive = path.join(racine, '_prive');
const source = path.join(prive, 'cahier.json');
const ITERATIONS = 600000;
const empreinte = d => crypto.createHash('sha256').update(JSON.stringify(d)).digest('hex').slice(0, 12);

// Refuse un contenu incohérent ou piégé avant de le chiffrer.
function controler(d) {
  const err = m => { throw new Error('Contenu refusé : ' + m); };
  for (const k of ['familles', 'outils', 'parcours', 'automatismes', 'procedures', 'aFaire'])
    if (!Array.isArray(d[k])) err('liste manquante : ' + k);
  const idOk = i => /^[a-z0-9-]+$/.test(i);
  const fams = new Set(d.familles.map(f => f.id)), ids = new Set(d.outils.map(o => o.id));
  if (fams.size !== d.familles.length || ids.size !== d.outils.length) err('identifiant en double');
  d.familles.forEach(f => { if (!idOk(f.id) || !/^#[0-9a-fA-F]{6}$/.test(f.couleur)) err('famille ' + f.nom); });
  d.parcours.forEach(p => { if (!idOk(p.id)) err('parcours ' + p.nom); });
  d.outils.forEach(o => {
    if (!idOk(o.id) || !fams.has(o.f) || !['ok', 'verif', 'attention', 'arret'].includes(o.etat)) err('outil ' + o.nom);
    if (!Array.isArray(o.infos) || !Array.isArray(o.liens)) err('outil ' + o.nom);
  });
  const cites = [...d.outils.flatMap(o => o.liens), ...d.parcours.flatMap(p => p.etapes.map(e => e[0])), ...d.procedures.flatMap(p => p.outils)];
  const inconnus = [...new Set(cites.filter(i => !ids.has(i)))];
  if (inconnus.length) err('outils inconnus : ' + inconnus.join(', '));
}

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

const aImporter = process.argv.indexOf('--importer');
if (aImporter > 0) {
  const recu = JSON.parse(fs.readFileSync(process.argv[aImporter + 1], 'utf8'));
  const actuel = fs.readFileSync(source, 'utf8');
  if (recu.base !== empreinte(JSON.parse(actuel)) && !process.argv.includes('--forcer'))
    throw new Error('Le cahier a changé depuis ce brouillon : comparer avant, puis ajouter --forcer.');
  delete recu.base;
  controler(recu);
  fs.writeFileSync(source + '.avant', actuel);
  fs.writeFileSync(source, JSON.stringify(recu, null, 1));
  console.log('Changements repris (ancienne version dans _prive/cahier.json.avant).');
}

const donnees = JSON.parse(fs.readFileSync(source, 'utf8'));
controler(donnees);
const version = empreinte(donnees);
const fiches = fs.readdirSync(racine)
  .filter(n => /_process_.*\.md$/.test(n))
  .sort()
  .map(n => ({ nom: n, texte: fs.readFileSync(path.join(racine, n), 'utf8') }));

const acces = [
  { phrase: lirePhrase('phrase-secrete.txt', 'CAHIER_PHRASE'), edition: true },
  { phrase: lirePhrase('phrase-admins.txt', 'CAHIER_PHRASE_ADMINS'), edition: false },
];
const coffres = acces.map(a => {
  const sel = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const cle = crypto.pbkdf2Sync(a.phrase, sel, ITERATIONS, 32, 'sha256');
  const c = crypto.createCipheriv('aes-256-gcm', cle, iv);
  const clair = JSON.stringify({ donnees, fiches, version, edition: a.edition });
  const chiffre = Buffer.concat([c.update(clair, 'utf8'), c.final(), c.getAuthTag()]);
  return { it: ITERATIONS, sel: sel.toString('base64'), iv: iv.toString('base64'), d: chiffre.toString('base64') };
});

const gabarit = fs.readFileSync(path.join(__dirname, 'cahier-gabarit.html'), 'utf8');
fs.writeFileSync(path.join(racine, 'cahier-outils.html'), gabarit.replace('__COFFRE__', () => JSON.stringify(coffres)));
console.log(`cahier-outils.html : ${donnees.outils.length} outils, ${donnees.parcours.length} parcours, ${donnees.procedures.length} procédures, ${fiches.length} fiche(s).`);
