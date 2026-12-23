// ============================================================
// GÉNIE MONTAUBAN — Google Apps Script Unifié v5.0
// Durcissement v5.0 vs v4.3 :
//   1. AUTH ADMIN : toutes les actions admin (getAll, addResa,
//      updateResa, deleteResa, saveConfig, ADMIN_UPDATE_STATUS,
//      getCalendar, syncFromCal) exigent un token de session délivré
//      par ADMIN_LOGIN et vérifié côté serveur. Sessions 8h.
//   2. ANTI DOUBLE-RÉSERVATION : creerReservation vérifie les
//      chevauchements de créneaux (LockService + capacité par espace).
//   3. PRIX SERVEUR : le montant est recalculé depuis la grille
//      tarifaire serveur ; écart signalé dans l'email admin.
//   4. SANITISATION : neutralisation de l'injection de formules
//      Sheets (=, +, @) sur toutes les entrées publiques.
//   5. RATE LIMITING : max 5 soumissions/heure par email sur les
//      formulaires publics (réservation, inscription, adhésion, contact).
//   6. IDEMPOTENCE : une resoumission identique (même email/espace/
//      date/heure) renvoie la réservation existante au lieu d'un doublon.
//   7. deleteResa supprime aussi l'événement Google Calendar lié.
// Durcissement v5.1 :
//   8. AUTH CLIENT : GET_PROFIL et GET_RESERVATIONS_CLIENT exigent un
//      jeton de session délivré par VALIDER_TOKEN (lien magique).
//      Auparavant, connaître l'email d'un adhérent suffisait à lire son
//      profil et toutes ses réservations. Sessions 24h.
//   9. WEBHOOK SIGNÉ : la notification de paiement HelloAsso exige un
//      secret partagé, sans quoi déclarer une réservation « payée » ne
//      coûtait qu'une requête. Le montant encaissé est aussi comparé au
//      montant attendu ; un écart alerte l'admin sans confirmer.
//  10. Le lien magique est soumis au rate limiting, pour ne pas noyer
//      une boîte mail ni épuiser le quota d'envoi du script.
//
// PROPRIÉTÉS DU SCRIPT À RENSEIGNER (Paramètres du projet → Propriétés) :
//   HELLOASSO_CLIENT_ID       identifiant API HelloAsso
//   HELLOASSO_CLIENT_SECRET   secret API HelloAsso
//   HELLOASSO_WEBHOOK_SECRET  chaîne aléatoire de votre choix, à recopier
//                             à la fin de l'URL de notification déclarée
//                             chez HelloAsso : …/exec?whsecret=LA_CHAINE
//                             Sans elle, les paiements ne sont plus
//                             enregistrés automatiquement.
//   Mot de passe admin : exécuter definirMotDePasseAdmin() dans
//   l'éditeur → hash stocké dans Config, mot de passe envoyé par email.
// ============================================================

const CONFIG = {
  SPREADSHEET_ID:     '1mf3D2YGnpWpzufGOaLLaomxAkuzp0AiJY7RzcbpIq2w',
  EMAIL_ADMIN:        'genie.montauban@gmail.com',
  NOM_LIEU:           'Génie Montauban',
  ADRESSE:            '12 rue du Génie, 82000 Montauban',
  TEL:                '06 51 50 97 18',
  URL_SITE:           'https://genie-montauban.fr',
  // Identifiants API HelloAsso : jamais ici (depot public), ils sont lus
  // dans Fichier > Parametres du projet > Proprietes du script.
  HELLOASSO_SLUG:     'association-genie',
  URL_MON_COMPTE:     'https://genie-montauban.fr/mon-compte.html',
  CALENDAR_ID:        'genie.montauban@gmail.com',
  TOKEN_EXPIRY_MIN:   60,
  QUOTA_ALERTE_MIN:   20,
  RESA_ATTENTE_MAX_H: 24,
  ADH_ATTENTE_MAX_H:  48,
  SESSION_ADMIN_H:    8,   // durée de validité d'une session admin
  SESSION_CLIENT_H:   24,  // durée de validité d'une session « Mon compte »
  RATE_LIMIT_MAX:     5,   // soumissions max / heure / email
  // Associations du quartier dont les réservations sont gratuites : profil
  // « asso » imposé côté serveur, même si la fiche Clients dit autre chose.
  ASSOS_GRATUITES:    ['gaetan.deltour@fne82.org'],   // FNE 82
  // ── Documents envoyés automatiquement (facture + convention) ──
  RAISON_SOCIALE:     'Association Génie',
  SIRET:              '100 178 730 00014',
  RNA:                'W822009896',
  REPRESENTANT:       'Samir CHIKHI, directeur',
  EMAIL_CONTACT:      'contact@genie-montauban.fr',
  MENTION_TVA:        'TVA non applicable — association exonérée, article 261-7 du CGI',
  FACTURE_PREFIXE:    'GEN-',      // numéro : GEN-2026-0001, suite continue par année
};

// ============================================================
// GRILLE TARIFAIRE SERVEUR — grille V2026-12 du 4 décembre 2026
// (05_Immobilier_Locatif/02_Contrats/01_Socle_commun et tarifs.html).
// Ne contient QUE les espaces réservables en ligne au tarif public.
// capacite = nb de réservations simultanées possibles sur le même créneau
// ============================================================
const TARIFS = {
  bourdelle  : { type:'salle',  capacite:1,  plein:{heure:45,demi:150,journee:250}, adherent:{heure:30,demi:90,journee:150}, locataire:{heure:20,demi:70,journee:120}, asso:{heure:0,demi:0,journee:0} },
  freinet    : { type:'salle',  capacite:1,  plein:{heure:30,demi:100,journee:180}, adherent:{heure:20,demi:60,journee:100}, locataire:{heure:15,demi:45,journee:80},  asso:{heure:0,demi:0,journee:0} },
  gouges     : { type:'salle',  capacite:1,  plein:{heure:30,demi:100,journee:180}, adherent:{heure:20,demi:60,journee:100}, locataire:{heure:15,demi:45,journee:80},  asso:{heure:0,demi:0,journee:0} },
  montessori : { type:'salle',  capacite:1,  plein:{heure:20,demi:60,journee:100},  adherent:{heure:15,demi:45,journee:80},  locataire:{heure:10,demi:30,journee:70},  asso:{heure:0,demi:0,journee:0} },
  // Jean-Jacques Rousseau : seuls les forfaits semaine / mois passent par ici.
  // L'heure, la demi-journée et la journée se vendent via L'Escale du Génie
  // (creerReservationEscale, prix ESCALE_PRIX_*).
  rousseau   : { type:'nomade', capacite:6,  plein:{semaine:90,mois:250}, adherent:{semaine:60,mois:180}, locataire:{semaine:60,mois:180}, asso:{semaine:60,mois:180} },  // pas de gratuité hors salles : tarif adhérent
};

// ESPACES HORS GRILLE PUBLIQUE — connus du système (anciennes réservations,
// détection des chevauchements, agenda, statistiques) mais SANS prix public.
//  - michel    : Louise Michel, loué à l'année (décision du 04/12/2026).
//  - lavoisier : loué à WELCOMPRO depuis le 01/12/2026 (convention).
//  - aristote  : ne se loue plus (local technique reprographie).
const ESPACES_PRIVES = {
  michel     : { type:'salle',  capacite:1 },
  lavoisier  : { type:'salle',  capacite:1 },
  aristote   : { type:'nomade', capacite:1 },
};

// Fiche d'un espace connu (grille publique ou hors grille), null sinon.
function infoEspace(cle) {
  return (cle && (TARIFS[cle] || ESPACES_PRIVES[cle])) || null;
}

// Retrouve la clé tarifaire d'un espace depuis son nom libre
// ('Antoine Bourdelle' → 'bourdelle'). null si espace inconnu.
function cleEspace(nom) {
  var s = String(nom || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  var cles = Object.keys(TARIFS).concat(Object.keys(ESPACES_PRIVES));
  for (var i = 0; i < cles.length; i++) {
    if (s.indexOf(cles[i]) !== -1) return cles[i];
  }
  // Anciennes lignes saisies avec l'identifiant « olympe » (au lieu de
  // « gouges ») : sans cet alias, elles n'étaient comptées ni dans les
  // disponibilités ni dans la détection de chevauchement → double réservation
  // possible de la salle Olympe de Gouges (constaté le 29/09/2026).
  if (s.indexOf('olympe') !== -1) return 'gouges';
  return null;
}

// Jours où une salle n'est pas louable (0 = dimanche … 6 = samedi).
// Montessori : entrée autonome par clé, pas de location le week-end ; le
// jeudi est loué à l'année (demandes de Samir, 26/11/2026).
// Contrôle serveur, sans contournement possible (même « forcer » en admin).
const JOURS_FERMES = { montessori: [0, 4, 6] };
function refusSiWeekend(espace, dateStr) {
  var cle = cleEspace(espace);
  var d = dateISO(dateStr);
  if (!cle || !JOURS_FERMES[cle] || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  var j = new Date(d + 'T12:00:00').getDay();
  if (JOURS_FERMES[cle].indexOf(j) === -1) return null;
  return { success: false, code: 'JOUR_FERME', error: 'JOUR_FERME',
           message: 'La salle Maria Montessori ne se loue pas le jeudi ni le week-end. Choisissez un lundi, mardi, mercredi ou vendredi.' };
}

// Clé espace d'une ligne de réservation. La colonne 6 (espace) porte le nom
// réel de la salle ('Antoine Bourdelle') ; la colonne 7 peut contenir le type
// ('salle'/'nomade'). On résout donc col6 en priorité, puis col7 en secours.
// Tarif horaire negocie pour un client : feuille Locataires_Genie
// (Email | Espace | Tarif horaire | Valable jusqu'au | Note). L'espace vide
// vaut "tous". Ne s'applique que si la date RESERVEE est avant la fin de
// validite (inclusive) ; ensuite le client retombe sur son profil habituel.
function tarifHoraireNegocie(email, cle, dateResa, ss) {
  try {
    var sh = ss.getSheetByName('Locataires_Genie');
    if (!sh || sh.getLastRow() < 2 || !email || !cle) return 0;
    var mail = String(email).toLowerCase().trim();
    var jour = String(dateResa || '').slice(0, 10);
    var rows = sh.getDataRange().getValues();
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0]).toLowerCase().trim() !== mail) continue;
      var esp = String(rows[i][1] || '').trim();
      if (esp && cleEspace(esp) !== cle) continue;
      var prix = parseFloat(String(rows[i][2]).replace(',', '.'));
      if (!(prix > 0)) continue;
      var fin = rows[i][3];
      if (fin) {
        var f = fin instanceof Date ? Utilities.formatDate(fin, 'Europe/Paris', 'yyyy-MM-dd') : String(fin).slice(0, 10);
        if (jour && f < jour) continue;
      }
      return prix;
    }
  } catch (e) { logErreur('tarifHoraireNegocie', e); }
  return 0;
}

// Tarifs negocies encore valables aujourd'hui pour un email, pour l'affichage
// du formulaire (le montant facture reste recalcule par creerReservation).
// Ne renvoie que { cleEspace: prix } ; la cle '*' vaut « tous les espaces ».
function getTarifsNegocies(data) {
  try {
    var email = String(data && data.email || '').toLowerCase().trim();
    if (!email || !rateLimitOk('nego_' + email)) return { success: true, tarifs: {} };
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sh = ss.getSheetByName('Locataires_Genie');
    var out = {};
    if (sh && sh.getLastRow() >= 2) {
      var aujourdhui = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
      var rows = sh.getDataRange().getValues();
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0]).toLowerCase().trim() !== email) continue;
        var prix = parseFloat(String(rows[i][2]).replace(',', '.'));
        if (!(prix > 0)) continue;
        var fin = rows[i][3];
        if (fin) {
          var f = fin instanceof Date ? Utilities.formatDate(fin, 'Europe/Paris', 'yyyy-MM-dd') : String(fin).slice(0, 10);
          if (f < aujourdhui) continue;
        }
        var esp = String(rows[i][1] || '').trim();
        var cle = esp ? cleEspace(esp) : '*';
        if (cle) out[cle] = prix;
      }
    }
    return { success: true, tarifs: out };
  } catch (e) { logErreur('getTarifsNegocies', e); return { success: true, tarifs: {} }; }
}

function cleEspaceRow(row) {
  return cleEspace(row[6]) || cleEspace(row[7]);
}

// Meilleur prix serveur pour nbH heures (hors options badge/adhésion).
// null si l'espace est inconnu de la grille.
function calculerMontantServeur(espaceNom, nbH, profil, tarifNegocie) {
  var cle = cleEspace(espaceNom);
  if (!cle) return null;
  var h = Math.ceil(parseFloat(nbH) || 0);
  if (!(h > 0)) return null;
  var p = ['plein', 'adherent', 'locataire', 'asso'].indexOf(String(profil)) !== -1 ? profil : 'plein';
  // Espace hors grille publique (loué à l'année ou plus loué) : aucune
  // réservation en ligne, quel que soit le profil ou le tarif négocié.
  if (!TARIFS[cle]) return null;
  var t = TARIFS[cle][p];
  var candidats = [];
  if (t.heure !== undefined) candidats.push(t.heure * h);
  if (t.demi !== undefined && h <= 4) candidats.push(t.demi);
  if (t.journee !== undefined && h <= 8) candidats.push(t.journee);
  // Forfaits (coworking Rousseau) : semaine = jusqu'à 40 h, mois au-delà.
  if (t.semaine !== undefined && h > 8 && h <= 40) candidats.push(t.semaine);
  if (t.mois !== undefined && h > 8) candidats.push(t.mois);
  // Tarif horaire negocie (feuille Locataires_Genie) : jamais au-dessus de la grille.
  if (tarifNegocie > 0 && candidats.length) candidats.push(tarifNegocie * h);
  // Aucune formule de la grille ne couvre cette durée : on refuse plutôt que
  // de facturer un montant au hasard (avant v94 : la journée, ou 0 €).
  if (!candidats.length) return null;
  return Math.min.apply(null, candidats);
}

// ============================================================
// SÉCURITÉ v5 — sanitisation, rate limiting, sessions admin
// ============================================================

// Neutralise l'injection de formules Sheets et borne la longueur
function sanit(v) {
  if (v === null || v === undefined) return '';
  var s = String(v);
  if (/^[=+@\t\r]/.test(s)) s = "'" + s;
  return s.substring(0, 2000);
}

// Nom d'espace saisi par le formulaire public : il est ré-affiché dans des
// pages (Mon compte) et des e-mails. On ne garde que lettres, chiffres,
// espaces, tiret, apostrophe et point ; si rien de valable ne reste, on
// retombe sur la clé tarifaire canonique (ex. « bourdelle »).
function nettoyerEspace(valeur, cle) {
  var s = String(valeur == null ? '' : valeur).replace(/[^A-Za-z0-9À-ÿ '’.\-]/g, '').trim().substring(0, 60);
  return s || cle || '';
}

// Limiteur « sur les échecs seulement » : consulter sans compter, puis
// compter chaque échec. Un administrateur qui se trompe une fois ne s'use
// pas un essai à chaque connexion réussie, et on est alerté quand le seuil
// est atteint (tentative de force brute ou de blocage volontaire).
function echecsConnexion(cle) {
  try { return parseInt(CacheService.getScriptCache().get('ec_' + cle) || '0', 10); } catch (e) { return 0; }
}
function noterEchecConnexion(cle, seuil) {
  try {
    var cache = CacheService.getScriptCache();
    var n = parseInt(cache.get('ec_' + cle) || '0', 10) + 1;
    cache.put('ec_' + cle, String(n), 3600);
    if (n === seuil) {
      try { MailApp.sendEmail(CONFIG.EMAIL_ADMIN, 'Génie — ' + seuil + ' échecs de connexion admin (' + cle + ')',
        'Le compte « ' + cle + ' » est verrouillé pendant 1 heure après ' + seuil + ' échecs.\n' +
        'Si ce n\'est pas vous, quelqu\'un essaie de deviner un code. Aucun accès n\'a été accordé.'); } catch (e2) {}
    }
  } catch (e) {}
}

// true si l'appelant (clé = email) n'a pas dépassé le quota horaire
function rateLimitOk(cle) {
  try {
    var cache = CacheService.getScriptCache();
    var k = 'rl_' + String(cle || 'anonyme').toLowerCase();
    var n = parseInt(cache.get(k) || '0', 10);
    if (n >= CONFIG.RATE_LIMIT_MAX) return false;
    cache.put(k, String(n + 1), 3600);
    return true;
  } catch (e) { return true; }
}

function hashSha256(txt) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, txt)
    .map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); }).join('');
}

// Comparaison à durée constante : ne révèle pas, par son temps d'exécution,
// combien de caractères d'un hash proposé sont corrects.
function comparaisonConstante(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Le hash du mot de passe admin vivait dans l'onglet « Config », c'est-à-dire
// DANS le classeur : toute fuite du classeur emportait le hash. Il vit
// désormais dans les Propriétés du script (jamais exportées, jamais partagées),
// salé et itéré pour qu'un hash volé ne se casse pas hors ligne.
var ADMIN_HASH_ITERATIONS = 10000;

function hashMotDePasseAdmin(mdp, sel) {
  var h = String(sel) + '|' + String(mdp);
  for (var i = 0; i < ADMIN_HASH_ITERATIONS; i++) h = hashSha256(h);
  return h;
}

// Range le mot de passe dans les Propriétés du script et efface le hash
// resté dans la feuille Config.
function rangerMotDePasseAdmin(mdp, ss) {
  var sel = Utilities.getUuid() + Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('ADMIN_PASSWORD_SALT', sel);
  PropertiesService.getScriptProperties().setProperty('ADMIN_PASSWORD_HASH', hashMotDePasseAdmin(mdp, sel));
  try {
    var cfg = (ss || SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)).getSheetByName('Config');
    if (!cfg) return;
    var rows = cfg.getDataRange().getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      if (rows[i][0] === 'ADMIN_PASSWORD_HASH') cfg.deleteRow(i + 1);
    }
  } catch (err) { logErreur('rangerMotDePasseAdmin', err); }
}

function lireSessions() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty('ADMIN_SESSIONS') || '{}');
  } catch (e) { return {}; }
}

// Une Propriété du script ne peut pas dépasser 9 Ko : au-delà, setProperty
// échoue et plus personne ne pourrait se connecter. On borne donc la taille
// en écartant les sessions qui expirent le plus tôt.
function borneSessions(sessions, expDe) {
  var json = JSON.stringify(sessions);
  while (json.length > 8000) {
    var plusAncien = null, min = Infinity;
    Object.keys(sessions).forEach(function(t) {
      var e = expDe(sessions[t]);
      if (e < min) { min = e; plusAncien = t; }
    });
    if (plusAncien === null) break;
    delete sessions[plusAncien];
    json = JSON.stringify(sessions);
  }
  return json;
}

function ecrireSessions(sessions) {
  PropertiesService.getScriptProperties().setProperty('ADMIN_SESSIONS', borneSessions(sessions, expirationSession));
}

// Une session vaut soit un nombre (ancien format = expiration, rôle responsable),
// soit { exp, role, nom, id } pour un membre de l'équipe.
function expirationSession(s) { return typeof s === 'number' ? s : (s && s.exp) || 0; }

function creerSessionAdmin(role, nom, id) {
  var sessions = lireSessions();
  var now = Date.now();
  Object.keys(sessions).forEach(function(t) { if (expirationSession(sessions[t]) < now) delete sessions[t]; });
  var token = Utilities.getUuid() + '-' + hashSha256(String(Math.random()) + now).substring(0, 12);
  sessions[token] = {
    exp: now + CONFIG.SESSION_ADMIN_H * 3600000,
    role: role || 'responsable',
    nom: nom || 'Responsable',
    id: id || ''
  };
  ecrireSessions(sessions);
  return token;
}

function verifierSessionAdmin(token) {
  if (!token) return false;
  var sessions = lireSessions();
  return !!(sessions[token] && expirationSession(sessions[token]) > Date.now());
}

// { role, nom, id } de la session, ou null
function infoSession(token) {
  if (!verifierSessionAdmin(token)) return null;
  var s = lireSessions()[token];
  if (typeof s === 'number') return { role: 'responsable', nom: 'Responsable', id: '' };
  return { role: s.role || 'responsable', nom: s.nom || '', id: s.id || '' };
}

// null si la session est valide, sinon l'objet d'erreur à renvoyer
function requireAdmin(data) {
  return verifierSessionAdmin(data && data.adminToken)
    ? null
    : { success: false, error: 'NON_AUTORISE', message: 'Session admin requise. Reconnectez-vous.' };
}

// ============================================================
// ÉQUIPE (bénévoles) — codes personnels, rôles, journal
// ============================================================
// Rôles : 'responsable' (tout) ; 'accueil' (réservations et adhésions, sans
// suppression définitive, sans tarifs/config/invitations/équipe).
// Les codes ne sont JAMAIS stockés en clair : sel + hash dans les Propriétés
// du script (propriété EQUIPE), comme le mot de passe responsable.
var ALPHABET_CODE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sans O/0/I/1/L

function lireEquipe() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('EQUIPE') || '{}'); }
  catch (e) { return {}; }
}
function ecrireEquipe(eq) {
  PropertiesService.getScriptProperties().setProperty('EQUIPE', JSON.stringify(eq));
}

function genererCodeEquipe() {
  // Aléa de la plateforme (UUID) et non Math.random(), qui est prévisible.
  var octets = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + Utilities.getUuid() + Date.now());
  var code = '';
  for (var i = 0; i < 8; i++) code += ALPHABET_CODE.charAt((octets[i] & 0xFF) % ALPHABET_CODE.length);
  return code.substring(0, 4) + '-' + code.substring(4);
}
function normaliserCode(c) { return String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function normaliserPrenom(p) { return String(p || '').trim().toLowerCase(); }

function adminEquipeListe() {
  var eq = lireEquipe();
  return { success: true, equipe: Object.keys(eq).map(function(id) {
    return { id: id, nom: eq[id].nom, role: eq[id].role, actif: !!eq[id].actif, cree: eq[id].cree || '' };
  }) };
}

// Liste publique des noms (menu déroulant de la page de connexion). Aucun code,
// aucun hash : seulement prénom et niveau d'accès.
function equipeNomsPublic() {
  var eq = lireEquipe();
  return { success: true, equipe: Object.keys(eq).filter(function(id) { return eq[id].actif; })
    .map(function(id) { return { nom: eq[id].nom, role: eq[id].role }; }) };
}

function adminEquipeAjouter(data) {
  var nom = String(data.nom || '').trim();
  if (!nom) return { success: false, error: 'Prénom obligatoire.' };
  var role = data.role === 'responsable' ? 'responsable' : 'accueil';
  var eq = lireEquipe();
  var existe = Object.keys(eq).some(function(id) {
    return eq[id].actif && normaliserPrenom(eq[id].nom) === normaliserPrenom(nom);
  });
  if (existe) return { success: false, error: 'Un membre actif porte déjà ce prénom. Ajoutez une initiale (ex. « Marie D »).' };
  var code = genererCodeEquipe();
  var sel = Utilities.getUuid();
  var id = 'M' + Date.now();
  eq[id] = { nom: nom, role: role, sel: sel, hash: hashMotDePasseAdmin(normaliserCode(code), sel),
             actif: true, cree: new Date().toISOString() };
  ecrireEquipe(eq);
  return { success: true, id: id, nom: nom, role: role, code: code };
}

function adminEquipeNouveauCode(data) {
  var eq = lireEquipe();
  var m = eq[data.id];
  if (!m) return { success: false, error: 'Membre introuvable.' };
  var code = genererCodeEquipe();
  m.sel = Utilities.getUuid();
  m.hash = hashMotDePasseAdmin(normaliserCode(code), m.sel);
  m.actif = true;
  ecrireEquipe(eq);
  fermerSessionsDe(data.id);
  return { success: true, id: data.id, nom: m.nom, code: code };
}

function adminEquipeRetirer(data) {
  var eq = lireEquipe();
  if (!eq[data.id]) return { success: false, error: 'Membre introuvable.' };
  eq[data.id].actif = false;
  ecrireEquipe(eq);
  fermerSessionsDe(data.id);
  return { success: true };
}

function fermerSessionsDe(id) {
  var sessions = lireSessions();
  Object.keys(sessions).forEach(function(t) {
    if (sessions[t] && typeof sessions[t] === 'object' && sessions[t].id === id) delete sessions[t];
  });
  ecrireSessions(sessions);
}

// Connexion d'un membre : prénom + code personnel. Limite de tentatives PAR
// prénom, pour qu'une faute de frappe (ou un tiers) ne bloque pas les autres.
function adminLoginEquipe(data) {
  var prenom = normaliserPrenom(data.prenom);
  if (!prenom) return { success: false, message: 'Indiquez votre prénom.' };
  if (echecsConnexion('adminlogin_' + prenom) >= 5)
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure.' };
  var code = normaliserCode(data.code);
  var eq = lireEquipe();
  var trouve = null;
  Object.keys(eq).forEach(function(id) {
    var m = eq[id];
    if (m.actif && normaliserPrenom(m.nom) === prenom && comparaisonConstante(hashMotDePasseAdmin(code, m.sel), m.hash)) trouve = id;
  });
  if (!trouve) {
    noterEchecConnexion('adminlogin_' + prenom, 5);
    return { success: false, message: 'Prénom ou code incorrect.' };
  }
  var m2 = eq[trouve];
  journaliser({ nom: m2.nom, role: m2.role }, 'Connexion', '', '');
  return { success: true, token: creerSessionAdmin(m2.role, m2.nom, trouve),
           role: m2.role, nom: m2.nom, expireDansH: CONFIG.SESSION_ADMIN_H };
}

// Journal : onglet « Journal » (date, qui, rôle, action, cible, détail).
// Ne contient aucun secret. Une erreur de journal ne bloque jamais l'action.
function journaliser(qui, action, cible, detail) {
  try {
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sh = ss.getSheetByName('Journal');
    if (!sh) { sh = ss.insertSheet('Journal'); sh.appendRow(['date', 'qui', 'role', 'action', 'cible', 'detail']); }
    sh.appendRow([Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd HH:mm:ss'),
      (qui && qui.nom) || '', (qui && qui.role) || '', action, cible || '', detail || '']);
  } catch (e) { logErreur('journaliser', e); }
}

function adminJournal() {
  try {
    var sh = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Journal');
    if (!sh) return { success: true, journal: [] };
    var rows = sh.getDataRange().getValues().slice(1).slice(-300).reverse();
    return { success: true, journal: rows.map(function(r) {
      return { date: String(r[0]), qui: r[1], role: r[2], action: r[3], cible: r[4], detail: r[5] };
    }) };
  } catch (e) { logErreur('adminJournal', e); return { success: false, error: 'Journal illisible.' }; }
}

// Plafond de remise pour le rôle accueil (en % du prix de la grille).
// 100 = pas de plafond. Au-delà, l'accord du responsable est requis.
var PLAFOND_REMISE_ACCUEIL_PCT = 30;

// Droits par action : true = tout membre connecté ; 'responsable' = réservé.
var ACTIONS_ADMIN = {
  addResa: true, updateResa: true, ADMIN_UPDATE_STATUS: true, ENVOYER_DOCUMENTS: true, RENVOYER_CODES: true, CODE_VISITEUR: true,
  deleteResa: 'responsable', saveConfig: 'responsable', INVITER_MEMBRES: 'responsable',
  EQUIPE_LISTE: 'responsable', EQUIPE_AJOUTER: 'responsable',
  EQUIPE_NOUVEAU_CODE: 'responsable', EQUIPE_RETIRER: 'responsable', JOURNAL: 'responsable'
};

// Contrôle du prix saisi par un membre « accueil ». montantAvant = montant déjà
// enregistré (ou montantBase pour une création). null si tout va bien.
function controlerPrixAccueil(resa, montantAvant, qui) {
  if (!qui || qui.role === "responsable") return null;
  var montant = parseFloat(resa.montant) || 0;
  var base = parseFloat(resa.montantBase) || 0;
  // Prix inchangé : rien à contrôler (ex. simple confirmation d'une remise déjà accordée)
  if (Math.abs(montant - (parseFloat(montantAvant) || 0)) <= 0.001) return null;
  if (!String(resa.motifPrix || "").trim())
    return { success: false, error: "Indiquez le motif du changement de prix." };
  if (base > 0 && montant < base * (1 - PLAFOND_REMISE_ACCUEIL_PCT / 100) - 0.001)
    return { success: false, error: "Remise supérieure à " + PLAFOND_REMISE_ACCUEIL_PCT + " % : l'accord du responsable est nécessaire." };
  return null;
}

function routeAdmin(data) {
  var err = requireAdmin(data);
  if (err) return err;
  var qui = infoSession(data.adminToken);
  if (ACTIONS_ADMIN[data.action] === 'responsable' && qui.role !== 'responsable')
    return { success: false, error: 'Cette action est réservée au responsable.' };
  data._qui = qui;
  var res;
  switch (data.action) {
    case 'addResa':  res = adminAddResa(data.resa, qui); break;
    case 'updateResa': res = adminUpdateResa(data.resa, qui); break;
    case 'deleteResa': res = adminDeleteResa(data.id); journaliser(qui, 'Suppression', data.id, ''); break;
    case 'saveConfig': res = adminSaveConfig(data.config); break;
    case 'ADMIN_UPDATE_STATUS': res = adminUpdateStatus(data);
      journaliser(qui, 'Statut ' + data.type, data.id, data.statut); break;
    case 'INVITER_MEMBRES': res = adminInviterMembres(data); break;
    case 'RENVOYER_CODES': res = adminRenvoyerCodes(data, qui); break;
    case 'ENVOYER_DOCUMENTS': res = adminEnvoyerDocuments(data);
      journaliser(qui, 'Documents envoyés', data.id, ''); break;
    case 'EQUIPE_LISTE': res = adminEquipeListe(); break;
    case 'EQUIPE_AJOUTER': res = adminEquipeAjouter(data);
      journaliser(qui, 'Équipe : ajout', data.nom, data.role || 'accueil'); break;
    case 'EQUIPE_NOUVEAU_CODE': res = adminEquipeNouveauCode(data);
      journaliser(qui, 'Équipe : nouveau code', data.id, ''); break;
    case 'EQUIPE_RETIRER': res = adminEquipeRetirer(data);
      journaliser(qui, 'Équipe : retrait', data.id, ''); break;
    case 'JOURNAL': res = adminJournal(); break;
    case 'CODE_VISITEUR': res = (typeof adminCodeVisiteur === 'function')
      ? adminCodeVisiteur(data, qui) : { success: false, error: 'Module SwitchBot absent' }; break;
    default: res = { success: false, error: 'Action inconnue: ' + data.action };
  }
  return res;
}

// ============================================================
// SESSIONS CLIENT
// ============================================================
// Le lien magique authentifie une fois, puis la page « Mon compte »
// interrogeait le serveur avec le seul email. Connaître l'adresse d'un
// adhérent suffisait donc à lire son profil et toutes ses réservations.
// Le lien magique délivre désormais un jeton de session lié à cet email,
// et c'est lui qui ouvre l'accès aux données personnelles.

function lireSessionsClient() {
  try {
    return JSON.parse(PropertiesService.getScriptProperties().getProperty('CLIENT_SESSIONS') || '{}');
  } catch (e) { return {}; }
}

function ecrireSessionsClient(sessions) {
  PropertiesService.getScriptProperties().setProperty('CLIENT_SESSIONS',
    borneSessions(sessions, function(s) { return (s && s.exp) || 0; }));
}

function creerSessionClient(email) {
  var sessions = lireSessionsClient();
  var now = Date.now();
  // purge des sessions expirées à chaque création : la propriété reste petite
  Object.keys(sessions).forEach(function(t) {
    if (!sessions[t] || sessions[t].exp < now) delete sessions[t];
  });
  var token = Utilities.getUuid() + '-' + hashSha256(String(Math.random()) + now).substring(0, 12);
  sessions[token] = { email: String(email).toLowerCase(),
                      exp: now + CONFIG.SESSION_CLIENT_H * 3600000 };
  ecrireSessionsClient(sessions);
  return token;
}

// Renvoie l'email associé à la session, ou null si elle est absente/expirée
function emailDeSession(token) {
  if (!token) return null;
  var s = lireSessionsClient()[token];
  return (s && s.exp > Date.now()) ? s.email : null;
}

// Renvoie null si l'accès est légitime, sinon l'objet d'erreur à renvoyer.
// En cas de succès, data.email est réécrit avec l'email de la session :
// un client ne peut donc pas demander les données d'un autre.
function requireClient(data) {
  var email = emailDeSession(data && data.clientToken);
  if (!email) {
    return { success: false, error: 'NON_AUTORISE',
             message: 'Session expirée. Demandez un nouveau lien de connexion.' };
  }
  data.email = email;
  return null;
}

// À exécuter DEPUIS L'ÉDITEUR Apps Script pour (ré)initialiser le mot
// de passe admin : génère un mot de passe fort, stocke son hash dans
// l'onglet Config, invalide les sessions et envoie le mot de passe
// par email à CONFIG.EMAIL_ADMIN. À relancer pour changer de mot de passe.
function genererMotDePasseAdmin() {
  // Math.random() n'est pas un générateur cryptographique : on tire les
  // caractères d'un condensé d'UUID (aléatoire fourni par la plateforme).
  var alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!#%*+';
  var octets = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
    Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now());
  var mdp = '';
  for (var i = 0; i < 20; i++) mdp += alphabet.charAt((octets[i] & 0xFF) % alphabet.length);
  return mdp;
}

function definirMotDePasseAdmin() {
  var mdp = genererMotDePasseAdmin();
  var ss  = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  rangerMotDePasseAdmin(mdp, ss);
  ecrireSessions({});
  MailApp.sendEmail(CONFIG.EMAIL_ADMIN, '🔐 Génie — Nouveau mot de passe admin',
    'Nouveau mot de passe de l\'interface admin (' + CONFIG.URL_SITE + '/admin.html) :\n\n' + mdp +
    '\n\nConservez-le dans un gestionnaire de mots de passe.\n' +
    'Pour le changer : relancer definirMotDePasseAdmin() dans l\'éditeur Apps Script.\n' +
    'Toutes les sessions admin en cours ont été déconnectées.');
  Logger.log('✅ Mot de passe régénéré et envoyé à ' + CONFIG.EMAIL_ADMIN);
}

// ============================================================
// ESPACE MEMBRES — invitation depuis l'admin (sans passer par l'e-mail de Supabase)
// Demande une propriété du script : SUPABASE_SERVICE_KEY (clé « secret » du projet
// Supabase thlppdjdepvgkislacel). Jamais dans le dépôt. Le lien est généré côté
// Supabase puis envoyé depuis la boîte du Génie (MailApp) : pas de limite de 2 mails/h.
// ============================================================
var SUPABASE_URL_MEMBRES = 'https://thlppdjdepvgkislacel.supabase.co';

// Une clé ne contient jamais d'espace : un copier-coller en avait glissé un
// au milieu (« Invalid API key » à l'invitation, 26/11/2026).
function cleSupabase_() {
  return String(PropertiesService.getScriptProperties().getProperty('SUPABASE_SERVICE_KEY') || '').replace(/\s+/g, '');
}

// Diagnostic depuis l'éditeur : la clé est-elle acceptée par Supabase ?
function testerSupabase() {
  var brute = String(PropertiesService.getScriptProperties().getProperty('SUPABASE_SERVICE_KEY') || '');
  [['telle quelle', brute], ['sans espaces', brute.replace(/\s+/g, '')]].forEach(function (c) {
    var r = UrlFetchApp.fetch(SUPABASE_URL_MEMBRES + '/auth/v1/admin/users?per_page=1',
      { headers: { apikey: c[1], Authorization: 'Bearer ' + c[1] }, muteHttpExceptions: true });
    Logger.log('Clé ' + c[0] + ' (' + c[1].length + ' caractères) → HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 80));
  });
}

function adminInviterMembres(data) {
  var cle = cleSupabase_();
  if (!cle) return { success: false, error: 'SUPABASE_SERVICE_KEY manquante dans les Propriétés du script.' };
  var brut = String((data && data.emails) || '');
  var emails = brut.split(/[\s,;]+/).filter(function (x) { return x; });
  var vus = {}; emails = emails.filter(function (x) { x = x.toLowerCase(); if (vus[x]) return false; vus[x] = 1; return true; });
  if (!emails.length) return { success: false, error: 'Aucune adresse e-mail.' };
  if (emails.length > 30) return { success: false, error: '30 adresses maximum par envoi.' };

  var resultats = emails.map(function (email) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { email: email, ok: false, message: 'Adresse invalide' };
    try {
      var lien = genererLienMembre_(email, 'invite', cle);
      if (lien.deja) lien = genererLienMembre_(email, 'magiclink', cle);
      if (!lien.url) return { email: email, ok: false, message: lien.erreur || 'Lien non généré' };
      var html = '<div style="font-family:Arial,sans-serif;max-width:520px;color:#1C2B3A;line-height:1.55">' +
        '<h2 style="margin:0 0 12px">Bienvenue dans l\'espace membres du Génie 👋</h2>' +
        '<p>Résidents et adhérents du Génie ont leur petit coin en ligne : qui déjeune là, annonces, bons plans, discussion.</p>' +
        '<p style="margin:24px 0"><a href="' + lien.url + '" style="background:#C9993E;color:#1C2B3A;padding:13px 22px;border-radius:8px;text-decoration:none;font-weight:bold">Entrer dans l\'espace membres</a></p>' +
        '<p style="font-size:13px;color:#57626D">Ce bouton est personnel et valable un temps limité. S\'il a expiré, rendez-vous sur ' +
        '<a href="' + CONFIG.URL_SITE + '/espace-membres.html">' + CONFIG.URL_SITE + '/espace-membres.html</a> et saisissez cette adresse e-mail : vous recevrez un nouveau lien. Pas de mot de passe.</p>' +
        '<p style="font-size:13px;color:#57626D">À bientôt au Génie !<br>' + CONFIG.NOM_LIEU + '</p></div>';
      var envoye = envoyerEmailSafe(email, 'Votre accès à l\'espace membres du Génie',
        'Bienvenue dans l\'espace membres du Génie. Ouvrez ce lien pour entrer : ' + lien.url,
        { htmlBody: html, name: CONFIG.NOM_LIEU, replyTo: CONFIG.EMAIL_ADMIN });
      return { email: email, ok: envoye, message: envoye ? 'Invitation envoyée' : 'Envoi impossible (quota ?)' };
    } catch (err) {
      return { email: email, ok: false, message: 'Erreur : ' + err.message };
    }
  });
  return { success: true, resultats: resultats };
}

function genererLienMembre_(email, type, cle) {
  var rep = UrlFetchApp.fetch(SUPABASE_URL_MEMBRES + '/auth/v1/admin/generate_link', {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: cle, Authorization: 'Bearer ' + cle },
    payload: JSON.stringify({ type: type, email: email, redirect_to: CONFIG.URL_SITE + '/espace-membres.html' }),
    muteHttpExceptions: true
  });
  var code = rep.getResponseCode();
  var corps = {};
  try { corps = JSON.parse(rep.getContentText()); } catch (e) {}
  if (code >= 200 && code < 300) return { url: corps.action_link || (corps.properties && corps.properties.action_link) };
  if (type === 'invite' && (code === 422 || /already|registered|exists/i.test(rep.getContentText()))) return { deja: true };
  return { erreur: corps.msg || corps.message || corps.error_description || ('Supabase HTTP ' + code) };
}

// Invitation depuis l'onglet Archipel de l'espace membres (sans accès à l'admin du site).
// On présente à Supabase la session du membre : seul un e-mail inscrit dans la table
// archipel_admins obtient « true ». La clé ci-dessous est la clé publique du site.
var SUPABASE_CLE_PUBLIQUE = 'sb_publishable_nwRbZEkcOrTAAdk_BeWltQ_l09UG4T0';

function archipelInviter(data) {
  var jeton = String((data && data.jeton) || '');
  if (!jeton) return { success: false, error: 'Reconnectez-vous à l’espace membres.' };
  var rep = UrlFetchApp.fetch(SUPABASE_URL_MEMBRES + '/rest/v1/rpc/archipel_est_admin', {
    method: 'post', contentType: 'application/json', payload: '{}',
    headers: { apikey: SUPABASE_CLE_PUBLIQUE, Authorization: 'Bearer ' + jeton },
    muteHttpExceptions: true
  });
  if (rep.getResponseCode() !== 200 || rep.getContentText().trim() !== 'true')
    return { success: false, error: 'Réservé aux admins. Si vous l’êtes, reconnectez-vous.' };
  return adminInviterMembres({ emails: data.emails });
}

// ============================================================
// POINT D'ENTRÉE POST
// ============================================================
function doPost(e) {
  var data = null;
  try {
    data = JSON.parse(e.postData.contents);
    // Notification HelloAsso : pas de champ "action", mais un "eventType".
    // HelloAsso ne signe pas ses notifications : on exige un secret partagé
    // dans l'URL de notification, sans quoi n'importe qui pourrait déclarer
    // une réservation ou une adhésion payée.
    if (!data.action && data.eventType) return ok(haWebhook(data, e && e.parameter));
    // Notification Stripe (L'Escale) : object==='event' + type. Voir apps-script-stripe-webhook.gs
    if (!data.action && typeof data.type === 'string' && data.object === 'event') {
      return ok(stripeWebhook(data, e && e.parameter));
    }
    switch (data.action) {
      case 'INSCRIRE':                return ok(inscrireClient(data));
      case 'DEMANDER_LIEN':           return ok(demanderLienMagique(data));
      case 'GET_PROFIL':              return ok(getProfil(data));
      case 'RESERVER':                return ok(creerReservation(data));
      case 'GET_TARIFS_NEGOCIES':     return ok(getTarifsNegocies(data));
      case 'RESERVER_ESCALE':        return ok(creerReservationEscale(data));
      case 'GET_RESERVATIONS_CLIENT': return ok(getReservationsClient(data));
      case 'RELANCER_PAIEMENT':       return ok(relancerPaiement(data));
      case 'ADHERER':                 return ok(creerAdhesion(data));
      case 'CONTACT':                 return ok(traiterContact(data));
      case 'INSCRIPTION_ACADEMIE':    return ok(traiterInscriptionAcademie(data));
      case 'PROPOSITION_FORMATEUR':   return ok(traiterPropositionFormateur(data));
      case 'SALON_VISITE':            return ok(salonVisite(data));
      case 'SALON_RAPPEL':            return ok(salonRappel(data));
      // ── Actions admin : session vérifiée côté serveur ──
      case 'addResa': return ok(routeAdmin(data));
      case 'updateResa': return ok(routeAdmin(data));
      case 'deleteResa': return ok(routeAdmin(data));
      case 'saveConfig': return ok(routeAdmin(data));
      case 'ADMIN_LOGIN': return ok(adminLogin(data));
      case 'EQUIPE_LISTE': case 'EQUIPE_AJOUTER': case 'EQUIPE_NOUVEAU_CODE': case 'EQUIPE_RETIRER': case 'JOURNAL': return ok(routeAdmin(data));
      case 'ADMIN_UPDATE_STATUS': case 'ENVOYER_DOCUMENTS': case 'RENVOYER_CODES': case 'CODE_VISITEUR': return ok(routeAdmin(data));
      case 'INVITER_MEMBRES': return ok(routeAdmin(data));
      case 'ARCHIPEL_INVITER': return ok(archipelInviter(data));
      default: return ok({ success: false, error: 'Action inconnue: ' + data.action });
    }
  } catch (err) {
    logErreur('doPost', err);
    return ok({ success: false, error: err.message });
  } finally {
    // Webhooks HelloAsso/Stripe et écritures : invalide le cache des lectures.
    if (!(data && ACTIONS_LECTURE[data.action])) donneesModifiees();
  }
}

// ============================================================
// POINT D'ENTRÉE GET
// ============================================================
function doGet(e) {
  var ecriture = false;
  try {
    const a = e.parameter.action || '';
    // Liens ACCEPTER / REFUSER des e-mails de demande (apps-script-aiguillage.gs)
    // (ces trois pages écrivent dans le classeur : le cache est invalidé dans le finally)
    if (a === 'DECISION' && typeof decisionDemande === 'function') { ecriture = true; return decisionDemande(e.parameter); }
    if (a === 'RC' && typeof pageRC === 'function') { ecriture = true; return pageRC(e.parameter); }
    if (a === 'IDV' && typeof pageIdentiteVerifiee === 'function') { ecriture = true; return pageIdentiteVerifiee(e.parameter); }
    if (a === 'GET_DISPO')         return ok(getDisponibilites(e.parameter));
    if (a === 'GET_RESERVATIONS')  return ok(getReservations(e.parameter));
    if (a === 'VALIDER_TOKEN')     return ok(validerToken(e.parameter));
    if (a === 'GET_AVIS')          return ok(getAvis());
    if (a === 'EQUIPE_NOMS')       return ok(equipeNomsPublic());
    // ── Lectures admin : session vérifiée côté serveur ──
    if (a === 'getAll' || a === 'ADMIN_GET_ALL')
      return ok(requireAdmin(e.parameter) || adminGetAll(e.parameter));
    if (a === 'getCalendar')
      return ok(requireAdmin(e.parameter) || getCalendarEvents(e.parameter));
    if (a === 'syncFromCal') {
      ecriture = true;
      return ok(requireAdmin(e.parameter) || syncFromCal(e.parameter));
    }

    if (e.parameter.payload) {
      var data = JSON.parse(e.parameter.payload);
      ecriture = !ACTIONS_LECTURE[data.action];
      switch (data.action) {
        case 'RESERVER':            return ok(creerReservation(data));
        case 'RELANCER_PAIEMENT':   return ok(relancerPaiement(data));
        case 'INSCRIRE':            return ok(inscrireClient(data));
        case 'ADHERER':             return ok(creerAdhesion(data));
        case 'CONTACT':             return ok(traiterContact(data));
        case 'INSCRIPTION_ACADEMIE': return ok(traiterInscriptionAcademie(data));
        case 'PROPOSITION_FORMATEUR': return ok(traiterPropositionFormateur(data));
        // ── Actions admin : session vérifiée côté serveur ──
        case 'addResa': return ok(routeAdmin(data));
        case 'updateResa': return ok(routeAdmin(data));
        case 'deleteResa': return ok(routeAdmin(data));
        case 'ADMIN_LOGIN': return ok(adminLogin(data));
        case 'EQUIPE_LISTE': case 'EQUIPE_AJOUTER': case 'EQUIPE_NOUVEAU_CODE': case 'EQUIPE_RETIRER': case 'JOURNAL': return ok(routeAdmin(data));
        case 'ADMIN_UPDATE_STATUS': case 'ENVOYER_DOCUMENTS': case 'RENVOYER_CODES': case 'CODE_VISITEUR': return ok(routeAdmin(data));
        case 'INVITER_MEMBRES': return ok(routeAdmin(data));
        case 'saveConfig': return ok(routeAdmin(data));
        case 'GET_RESERVATIONS_CLIENT': return ok(getReservationsClient(data));
        case 'GET_PROFIL':          return ok(getProfil(data));
        default: return ok({ success: false, error: 'Action inconnue: ' + data.action });
      }
    }
    return ok({ success: true, message: 'API Génie Montauban v5.0' });
  } catch (err) {
    logErreur('doGet', err);
    return ok({ success: false, error: err.message });
  } finally {
    // Après l'écriture (le return est déjà évalué) : l'admin et les
    // disponibilités ne resservent pas une version périmée.
    if (ecriture) donneesModifiees();
  }
}

function ok(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ============================================================
// CACHE DES LECTURES (admin + disponibilités)
// ============================================================
// Lire tout l'onglet Reservations coûte 1 à 3 s à chaque appel. Le résultat
// est gardé en cache (CacheService) sous une clé qui contient un numéro de
// version des données : toute écriture passée par l'API ou par un
// déclencheur appelle donneesModifiees(), ce qui change la version et rend
// l'ancien cache inutilisable. Une modification faite à la main dans le
// classeur est vue au plus tard après CACHE_LECTURES_S secondes (ou tout de
// suite avec le bouton « Actualiser » de l'admin).
// Aucun risque de double réservation : creerReservation() relit toujours
// le classeur avant d'accepter un créneau.
var CACHE_LECTURES_S = 300;
var CACHE_MORCEAU = 90000;   // un élément de cache est limité à 100 Ko

function versionDonnees_() {
  return CacheService.getScriptCache().get('DATA_V') || '0';
}

function donneesModifiees() {
  try { CacheService.getScriptCache().put('DATA_V', Date.now().toString(36) + Math.random().toString(36).slice(2, 6), 21600); } catch (e) {}
}

// Le JSON est compressé puis découpé en morceaux de 90 Ko.
function ecrireCache_(cle, obj) {
  try {
    var b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(JSON.stringify(obj))).getBytes());
    var morceaux = {};
    var n = Math.ceil(b64.length / CACHE_MORCEAU);
    for (var i = 0; i < n; i++) morceaux[cle + '#' + i] = b64.substr(i * CACHE_MORCEAU, CACHE_MORCEAU);
    morceaux[cle] = String(n);
    CacheService.getScriptCache().putAll(morceaux, CACHE_LECTURES_S);
  } catch (e) { Logger.log('Cache non écrit (' + cle + ') : ' + e.message); }
}

function lireCache_(cle) {
  try {
    var cache = CacheService.getScriptCache();
    var n = parseInt(cache.get(cle), 10);
    if (!n) return null;
    var cles = [];
    for (var i = 0; i < n; i++) cles.push(cle + '#' + i);
    var morceaux = cache.getAll(cles);
    var b64 = '';
    for (var j = 0; j < n; j++) {
      if (!morceaux[cles[j]]) return null;
      b64 += morceaux[cles[j]];
    }
    var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip');
    return JSON.parse(Utilities.ungzip(blob).getDataAsString());
  } catch (e) { return null; }
}

// Renvoie la valeur en cache pour (nom, version courante), sinon la calcule.
// Un résultat { success: false } n'est jamais mis en cache.
function enCache_(nom, calculer) {
  var cle = nom + '@' + versionDonnees_();
  var valeur = lireCache_(cle);
  if (valeur) return valeur;
  valeur = calculer();
  if (valeur && valeur.success !== false) ecrireCache_(cle, valeur);
  return valeur;
}

// Actions de l'API qui ne modifient ni Reservations, ni Adhesions, ni Config.
var ACTIONS_LECTURE = {
  GET_PROFIL: 1, GET_RESERVATIONS_CLIENT: 1, GET_TARIFS_NEGOCIES: 1,
  EQUIPE_LISTE: 1, JOURNAL: 1, ADMIN_LOGIN: 1, DEMANDER_LIEN: 1,
  SALON_VISITE: 1, SALON_RAPPEL: 1, ARCHIPEL_INVITER: 1
};

// ============================================================
// EMAIL SÉCURISÉ — identique v4.2
// ============================================================
function envoyerEmailSafe(destinataire, sujet, corps, options) {
  try {
    var quota = MailApp.getRemainingDailyQuota();
    if (quota < 2) {
      Logger.log('⛔ QUOTA EPUISE — email non envoyé à ' + destinataire);
      return false;
    }
    if (quota <= CONFIG.QUOTA_ALERTE_MIN) {
      Logger.log('⚠️ Quota faible : ' + quota + ' emails restants');
    }
    if (options) {
      MailApp.sendEmail(destinataire, sujet, corps, options);
    } else {
      MailApp.sendEmail(destinataire, sujet, corps);
    }
    return true;
  } catch (err) {
    Logger.log('❌ Erreur envoi email à ' + destinataire + ' : ' + err.message);
    try {
      if (destinataire !== CONFIG.EMAIL_ADMIN) {
        MailApp.sendEmail(CONFIG.EMAIL_ADMIN,
          '⚠️ Génie — Echec envoi email',
          'Email non délivré à : ' + destinataire + '\nSujet : ' + sujet + '\nErreur : ' + err.message);
      }
    } catch(e2) { Logger.log('❌ Impossible d\'alerter l\'admin : ' + e2.message); }
    return false;
  }
}

// ============================================================
// LOG D'ERREUR CENTRALISÉ — identique v4.2
// ============================================================
function logErreur(contexte, err) {
  var msg = '[' + new Date().toISOString() + '] ERREUR dans ' + contexte + ' : ' + err.message;
  Logger.log(msg);
  try {
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var logSheet = ss.getSheetByName('Logs');
    if (logSheet) {
      logSheet.appendRow([new Date().toISOString(), contexte, err.message, err.stack || '']);
    }
  } catch(e) {}
}

// ============================================================
// INSCRIPTION CLIENT — identique v4.2
// ============================================================
function inscrireClient(data) {
  if (!data.email || !data.prenom || !data.nom)
    return { success: false, error: 'CHAMPS_MANQUANTS', message: 'Prénom, nom et email sont obligatoires.' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'EMAIL_INVALIDE', message: 'Format email invalide.' };
  if (!rateLimitOk('insc_' + data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure.' };
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Clients');
    const rows = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][4] && rows[i][4].toString().toLowerCase() === data.email.toLowerCase())
        return { success: false, error: 'EMAIL_EXISTE', message: 'Un compte existe déjà avec cet email.' };
    }
    const id = 'CLI-' + Date.now();
    const now = new Date().toISOString();
    // Le profil tarifaire n'est JAMAIS accorde sur declaration : locataire
    // et asso supposent un bail ou un justificatif, et sont poses a la main
    // dans la feuille Clients. Le statut d'adherent, lui, se deduit de la
    // feuille Adhesions. Toute inscription demarre donc au tarif plein.
    const profil = 'plein';
    sheet.appendRow([id, now, sanit(data.prenom), sanit(data.nom), data.email.toLowerCase(),
      sanit(data.tel), sanit(data.type || 'particulier'), sanit(data.structure),
      profil, 'ACTIF', data.cgv ? now : '', data.ri ? now : '', data.statuts ? now : '',
      sanit(data.ip), 0, now]);
    envoyerEmailSafe(data.email, '🎉 Bienvenue chez Génie Montauban !',
      'Bonjour ' + data.prenom + ',\n\nVotre compte est créé !\n\nRéférence : ' + id +
      '\nProfil : ' + (data.type || 'particulier') +
      '\n\nConnectez-vous : ' + CONFIG.URL_MON_COMPTE +
      '\n\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE + ' · ' + CONFIG.TEL);
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '🆕 Inscription — ' + data.prenom + ' ' + data.nom + ' (' + (data.type || '') + ')',
      'ID : ' + id + '\nNom : ' + data.prenom + ' ' + data.nom +
      '\nEmail : ' + data.email + '\nType : ' + (data.type || ''));
    return { success: true, id: id, message: 'Compte créé.' };
  } catch (err) {
    logErreur('inscrireClient', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// LIEN MAGIQUE — identique v4.2
// ============================================================
function demanderLienMagique(data) {
  try {
    // Sans limite, on pouvait noyer la boîte d'un adhérent sous les liens
    // et épuiser le quota d'envoi Gmail du script — ce qui aurait coupé
    // TOUS les emails du site (confirmations comprises).
    if (!rateLimitOk('lien_' + data.email)) {
      return { success: false, error: 'TROP_DE_DEMANDES',
               message: 'Trop de demandes. Réessayez dans une heure.' };
    }
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const rows = ss.getSheetByName('Clients').getDataRange().getValues();
    let prenom = '', found = false;
    for (let i = 1; i < rows.length; i++) {
      if (rows[i][4] && rows[i][4].toString().toLowerCase() === data.email.toLowerCase()) {
        found = true; prenom = rows[i][2]; break;
      }
    }
    if (!found) return { success: false, error: 'EMAIL_INCONNU', message: 'Aucun compte trouvé.' };
    const token = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,
      data.email + Date.now() + Math.random())
      .map(function(b) { return ('0' + (b & 0xFF).toString(16)).slice(-2); }).join('');
    const now = new Date();
    const exp = new Date(now.getTime() + CONFIG.TOKEN_EXPIRY_MIN * 60000);
    // Seule l'empreinte du jeton est écrite : une copie du classeur ne permet
    // plus de rejouer un lien magique en cours de validité.
    ss.getSheetByName('Tokens').appendRow([hashSha256(token), data.email.toLowerCase(), now.toISOString(), exp.toISOString(), false]);
    const lien = CONFIG.URL_MON_COMPTE + '?token=' + token;
    envoyerEmailSafe(data.email, '🔑 Votre lien de connexion — Génie Montauban',
      'Bonjour ' + prenom + ',\n\nVoici votre lien de connexion (valable 1h) :\n' + lien +
      '\n\nSi vous n\'avez pas fait cette demande, ignorez cet email.\n\n' + CONFIG.NOM_LIEU);
    return { success: true, message: 'Lien envoyé.' };
  } catch (err) {
    logErreur('demanderLienMagique', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// VALIDER TOKEN — identique v4.2
// ============================================================
function validerToken(params) {
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Tokens');
    const rows = sheet.getDataRange().getValues();
    const now = new Date();
    const empreinte = hashSha256(String(params.token || ''));
    for (let i = 1; i < rows.length; i++) {
      if (params.token && comparaisonConstante(rows[i][0], empreinte)) {
        if (rows[i][4] === true) return { success: false, error: 'TOKEN_UTILISE' };
        if (new Date(rows[i][3]) < now) return { success: false, error: 'TOKEN_EXPIRE' };
        sheet.getRange(i + 1, 5).setValue(true);
        const email = rows[i][1];
        const profil = getProfilParEmail(email, ss);
        if (!profil) return { success: false, error: 'CLIENT_INCONNU' };
        majDerniereConnexion(email, ss);
        // Le lien magique est à usage unique : il ouvre une session dont
        // le jeton accompagnera ensuite chaque lecture de données.
        return { success: true, email: email, profil: profil,
                 clientToken: creerSessionClient(email) };
      }
    }
    return { success: false, error: 'TOKEN_INVALIDE' };
  } catch (err) {
    logErreur('validerToken', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// PROFIL CLIENT — identique v4.2
// ============================================================
function getProfil(data) {
  try {
    const refus = requireClient(data);
    if (refus) return refus;
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const profil = getProfilParEmail(data.email, ss);
    if (!profil) return { success: false, error: 'CLIENT_INCONNU' };
    return { success: true, profil: profil };
  } catch (err) {
    logErreur('getProfil', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// PROFIL TARIFAIRE — decide par le serveur, jamais par le client
// ============================================================
// Un adherent est "a jour" si la feuille Adhesions porte pour son email
// une ligne CONFIRME dont l'echeance n'est pas depassee. Peu importe le
// canal de paiement : HelloAsso, virement, cheque ou especes convergent
// tous vers cette feuille, validee dans l'admin.
//
// Les profils "locataire" et "asso" ne s'auto-declarent pas : ils sont
// poses a la main dans la feuille Clients (colonne profilTarifaire), car
// ils supposent un bail signe ou un justificatif associatif.

function estAdherentAJour(email, ss) {
  if (!email) return false;
  const sheet = ss.getSheetByName('Adhesions');
  if (!sheet || sheet.getLastRow() < 2) return false;
  const mail = String(email).toLowerCase().trim();
  const rows = sheet.getDataRange().getValues();
  const now  = new Date();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][8] || '').toLowerCase().trim() !== mail) continue;
    if (String(rows[i][1]) !== 'CONFIRME') continue;
    // colonne 13 (index 12) : echeance ; a defaut, date de demande + 12 mois
    var ech = rows[i][12];
    if (!ech) {
      var d = new Date(rows[i][2]);
      if (isNaN(d.getTime())) continue;
      d.setFullYear(d.getFullYear() + 1);
      ech = d;
    } else {
      ech = new Date(ech);
      if (isNaN(ech.getTime())) continue;
    }
    if (ech >= now) return true;
  }
  return false;
}

// Profil facturable retenu par le serveur. Le navigateur n'a pas voix.
function profilServeur(email, ss) {
  if (CONFIG.ASSOS_GRATUITES.indexOf(String(email || '').toLowerCase().trim()) !== -1) return 'asso';
  const c = getProfilParEmail(email, ss);
  const declare = c ? String(c.profilTarifaire || '').toLowerCase().trim() : '';
  // Seuls locataire et asso peuvent avoir ete poses a la main par l'admin.
  if (declare === 'locataire' || declare === 'asso') return declare;
  if (estAdherentAJour(email, ss)) return 'adherent';
  return 'plein';
}

function getProfilParEmail(email, ss) {
  const rows = ss.getSheetByName('Clients').getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][4] && rows[i][4].toString().toLowerCase() === email.toLowerCase()) {
      return { id: rows[i][0], prenom: rows[i][2], nom: rows[i][3], email: rows[i][4],
               tel: rows[i][5], type: rows[i][6], structure: rows[i][7],
               profilTarifaire: rows[i][8], statut: rows[i][9], nbReservations: rows[i][14] };
    }
  }
  return null;
}

function majDerniereConnexion(email, ss) {
  const rows = ss.getSheetByName('Clients').getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][4] && rows[i][4].toString().toLowerCase() === email.toLowerCase()) {
      ss.getSheetByName('Clients').getRange(i + 1, 16).setValue(new Date().toISOString());
      return;
    }
  }
}

// ============================================================
// RÉSERVATION (formulaire public) — identique v4.2
// ============================================================
// Convertit une heure en minutes depuis minuit. Robuste : Google Sheets
// peut renvoyer soit une chaîne "10:00", soit un objet Date (heure), soit
// une fraction de journée. Retourne `defaut` si illisible.
function hMin(v, defaut) {
  if (v instanceof Date) return v.getHours() * 60 + v.getMinutes();
  if (typeof v === 'number' && v > 0 && v < 1) return Math.round(v * 1440); // fraction de jour
  var m = String(v == null ? '' : v).match(/(\d{1,2}):(\d{2})/);
  return m ? (+m[1]) * 60 + (+m[2]) : defaut;
}

// Normalise une date en 'yyyy-MM-dd'. Robuste : Sheets convertit souvent
// la chaîne ISO écrite en cellule Date à la relecture.
function dateISO(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return String(v || '').split('T')[0].trim();
}

// Nombre de places occupées au plus fort du créneau [debMin, finMin[ sur le même
// espace et la même date (Sheets + Google Calendar — ajout du 15/09)
function compterChevauchements(rows, cle, dateStr, debMin, finMin, emailExclu) {
  return listerChevauchements(rows, cle, dateStr, debMin, finMin, { email: emailExclu }).places;
}

// Maximum de personnes présentes EN MÊME TEMPS : deux réservations qui se
// suivent (matin puis après-midi) n'occupent pas deux places à la fois.
function picOccupation(plages, debMin) {
  var pic = 0;
  plages.forEach(function(p) {
    var t = Math.max(p.d, debMin);
    var n = plages.reduce(function(s, q) { return q.d <= t && t < q.f ? s + q.n : s; }, 0);
    if (n > pic) pic = n;
  });
  return pic;
}

// Plage [début, fin[ d'une réservation, en minutes depuis minuit. Une location
// à la demi-journée / journée / semaine saisie SANS heures occupe toute la
// journée (avant le 16/11/2026 elle ne bloquait que 8h-9h, d'où des doublons).
function plageLigne(typeDuree, heureDebut, heureFin) {
  var d = hMin(heureDebut, -1), f = hMin(heureFin, -1);
  if (d >= 0 && f > d) return [d, f];
  var t = String(typeDuree || 'heure');
  if (t !== 'heure') return [0, 1440];
  if (d < 0) d = 8 * 60;
  return [d, d + 60];
}

// Période couverte par une réservation, dates ISO incluses. Un forfait
// « semaine » occupe 7 jours à partir de sa date, un forfait « mois » court
// jusqu'à la veille du même jour le mois suivant (31/01 → 28/02). Avant le
// 04/12/2026, ces forfaits ne bloquaient que leur premier jour.
function periodeResa(typeDuree, dateStr) {
  var d = dateISO(dateStr);
  var t = String(typeDuree || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || (t !== 'semaine' && t !== 'mois')) return [d, d];
  var y = +d.slice(0, 4), m = +d.slice(5, 7) - 1, j = +d.slice(8, 10), fin;
  if (t === 'semaine') fin = new Date(y, m, j + 6, 12);
  else {
    var dernier = new Date(y, m + 2, 0, 12).getDate();      // dernier jour du mois suivant
    fin = j <= dernier ? new Date(y, m + 1, j - 1, 12) : new Date(y, m + 1, dernier, 12);
  }
  return [d, Utilities.formatDate(fin, 'Europe/Paris', 'yyyy-MM-dd')];
}

// Liste des dates ISO d'une période [début, fin] (au plus 62 jours).
function joursPeriode(periode) {
  var out = [], d = periode[0];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return out;
  var x = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10), 12);
  for (var k = 0; k < 62; k++) {
    var iso = Utilities.formatDate(x, 'Europe/Paris', 'yyyy-MM-dd');
    if (iso > periode[1]) break;
    out.push(iso);
    x = new Date(x.getFullYear(), x.getMonth(), x.getDate() + 1, 12);
  }
  return out;
}

// Contrôle sur toute la période d'une demande (un jour, une semaine ou un
// mois) : renvoie les conflits du jour le plus chargé, avec .places et .jour.
function chevauchementsPeriode(rows, cle, typeDuree, dateStr, debMin, finMin, exclu) {
  var pire = []; pire.places = 0; pire.jour = dateISO(dateStr);
  joursPeriode(periodeResa(typeDuree, dateStr)).forEach(function(jour) {
    var p = listerChevauchements(rows, cle, jour, debMin, finMin, exclu);
    if (p.places > pire.places) { pire = p; pire.jour = jour; }
  });
  return pire;
}


// SEUL contrôle de conflit, partagé par le site et par l'admin.
//   exclu = { email, id } : lignes à ne pas compter (le client lui-même sur le
//   site, la réservation en cours de modification dans l'admin).
function listerChevauchements(rows, cle, dateStr, debMin, finMin, exclu) {
  var pris = [];
  var plages = [];
  exclu = exclu || {};

  // ── 1. Compter les réservations Sheets (statut actif) ──
  for (var i = 1; i < rows.length; i++) {
    var statut = String(rows[i][18] || '');
    if (statut === 'ANNULE' || statut === 'cancelled') continue;
    var per = periodeResa(rows[i][11], rows[i][10]);
    if (dateStr < per[0] || dateStr > per[1]) continue;
    if (cleEspaceRow(rows[i]) !== cle) continue;
    if (exclu.email && String(rows[i][3] || '').toLowerCase() === exclu.email) continue;
    if (exclu.id && String(rows[i][0]) === String(exclu.id)) continue;
    var pl = plageLigne(rows[i][11], rows[i][13], rows[i][14]);
    var d = pl[0], f = pl[1];
    if (debMin < f && finMin > d) {
      plages.push({ d: d, f: f, n: Math.max(1, parseInt(rows[i][19], 10) || 1) });
      pris.push(String((rows[i][1] || '') + ' ' + (rows[i][2] || rows[i][3] || '')).trim() +
        ' (' + rows[i][0] + ', ' + pad(Math.floor(d / 60)) + ':' + pad(d % 60) + '→' +
        pad(Math.floor(f / 60) % 24) + ':' + pad(f % 60) + ')');
    }
  }

  // ── 2. Ajouter les événements Google Calendar "orphelins" ──
  // (créés directement dans Calendar, sans passer par une réservation Sheets :
  // ex. un événement interne posé à la main sur la même salle/créneau).
  // Best-effort : si Calendar est indisponible, on ne bloque pas la réservation.
  try {
    var cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
    if (cal) {
      var dateObj = new Date(dateStr + 'T00:00:00');
      var dateObjEnd = new Date(dateStr + 'T23:59:59');
      var calEvents = cal.getEvents(dateObj, dateObjEnd);

      calEvents.forEach(function(ev) {
        var desc = ev.getDescription() || '';
        var hasResaId = /Référence\s*:\s*([A-Z]{2,3}-[A-Z0-9]+)/.test(desc);
        if (hasResaId) return; // déjà compté côté Sheets, on ne double-compte pas

        var titre = (ev.getTitle() || '').toLowerCase();
        if (titre.indexOf(cle) === -1) return; // événement sans lien avec cet espace

        var evStart = ev.getStartTime();
        var evEnd = ev.getEndTime();
        var evDebMin = evStart.getHours() * 60 + evStart.getMinutes();
        var evFinMin = evEnd.getHours() * 60 + evEnd.getMinutes();

        if (ev.isAllDayEvent && ev.isAllDayEvent()) { evDebMin = 0; evFinMin = 1440; }
        if (debMin < evFinMin && finMin > evDebMin) {
          plages.push({ d: evDebMin, f: evFinMin, n: 1 });
          pris.push('agenda : « ' + ev.getTitle() + ' »');
        }
      });
    }
  } catch (eCalCheck) {
    Logger.log('⚠️ Vérification Calendar échouée (ignorée) : ' + eCalCheck.message);
  }

  pris.places = picOccupation(plages, debMin);
  return pris;
}

// Contrôle de conflit pour l'ADMIN (ajout, modification, confirmation).
// Avant le 16/11/2026 l'admin écrivait sans rien vérifier : c'est ainsi
// qu'une salle pouvait être louée deux fois sur le même créneau.
// Renvoie null si le créneau est libre, sinon la réponse d'erreur.
// `resa.forcer` (case « enregistrer quand même » de l'admin) lève le blocage.
function refusSiCreneauPris(rows, resa) {
  if (!resa || resa.forcer || resa.statut === 'cancelled') return null;
  var cle = cleEspace(resa.espace) || cleEspace(resa.nomEspace);
  var dateStr = dateISO(resa.date);
  if (!cle || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  var p = plageLigne(resa.typeDuree, resa.heureDebut, resa.heureFin);
  var pris = chevauchementsPeriode(rows, cle, resa.typeDuree, dateStr, p[0], p[1], { id: resa.id });
  // Salle (capacité 1) : occupée dès qu'il y a une réservation. Espace partagé :
  // on additionne les personnes, celles de la demande comprises.
  var capacite = infoEspace(cle).capacite;
  var demandes = capacite > 1 ? Math.max(1, parseInt(resa.participants, 10) || 1) : 1;
  if (!pris.places || pris.places + demandes <= capacite) return null;
  return { success: false, code: 'CRENEAU_OCCUPE', conflits: pris,
           error: 'Créneau déjà pris — ' + (resa.nomEspace || resa.espace) + ' le ' +
                  formaterDate(pris.jour || dateStr) + ' : ' + pris.slice(0, 3).join(' ; ') };
}

function creerReservation(data) {
  if (!data.espace || !data.date || !data.heureDebut || !data.prenom || !data.nom || !data.email)
    return { success: false, error: 'CHAMPS_MANQUANTS' };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'EMAIL_INVALIDE' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.date))
    return { success: false, error: 'DATE_INVALIDE' };
  if (data.date < new Date().toISOString().split('T')[0])
    return { success: false, error: 'DATE_PASSEE', message: 'La date est déjà passée.' };
  if (!/^\d{1,2}:\d{2}$/.test(data.heureDebut))
    return { success: false, error: 'HEURE_INVALIDE' };
  if (!data.duree || isNaN(parseFloat(data.duree)) || parseFloat(data.duree) <= 0)
    return { success: false, error: 'DUREE_INVALIDE' };
  var refusWE = refusSiWeekend(data.espace, data.date);
  if (refusWE) return refusWE;
  if (!rateLimitOk(data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de demandes. Réessayez dans une heure ou appelez le ' + CONFIG.TEL + '.' };

  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (e) {
    return { success: false, error: 'SERVEUR_OCCUPE', message: 'Serveur occupé, merci de réessayer.' };
  }
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    let sheet = ss.getSheetByName('Reservations');
    if (!sheet) {
      sheet = ss.insertSheet('Reservations');
      sheet.appendRow(['id','prenom','nom','email','tel','orga','espace','nomEspace',
        'usage','profil','date','typeDuree','nbHeures','heureDebut','heureFin',
        'montant','montantBase','options','statut','participants','objet',
        'createdAt','updatedAt','calendarEventId',
        'checkoutIntentId','paymentUrl','paymentState','paymentReceiptUrl']);
    }
    const rows   = sheet.getDataRange().getValues();
    const email  = String(data.email).toLowerCase();
    const cle    = cleEspace(data.espace);
    // Forfait semaine / mois (coworking) : la place est occupée toute la
    // période, aux heures d'ouverture (8 h - 19 h), et non quelques heures.
    const typeResa = (cle && infoEspace(cle) && infoEspace(cle).type === 'nomade' && parseFloat(data.duree) > 8)
      ? (parseFloat(data.duree) <= 40 ? 'semaine' : 'mois') : 'heure';
    if (typeResa !== 'heure') data.heureDebut = '08:00';
    const hFin   = typeResa !== 'heure' ? '19:00' : heuresFin(data.heureDebut, data.duree);
    // Le nom d'espace est ré-affiché tel quel dans « Mon compte » : on le
    // nettoie avant tout enregistrement (audit sécurité 11/2026).
    data.espace    = nettoyerEspace(data.espace, cle);
    data.nomEspace = nettoyerEspace(data.nomEspace, data.espace);
    data.typeEspace = nettoyerEspace(data.typeEspace, 'reunion');
    const debMin = hMin(data.heureDebut, 8 * 60);
    const finMin = hMin(hFin, debMin + 60);

    // Idempotence : resoumission identique → renvoyer l'existante
    for (let i = 1; i < rows.length; i++) {
      const statut = String(rows[i][18] || '');
      if (statut === 'ANNULE' || statut === 'cancelled') continue;
      if (String(rows[i][3] || '').toLowerCase() === email &&
          dateISO(rows[i][10]) === data.date &&
          hMin(rows[i][13], -1) === debMin &&
          cleEspaceRow(rows[i]) === cle) {
        return { success: true, id: String(rows[i][0]), dejaEnregistree: true,
                 message: 'Cette réservation était déjà enregistrée.' };
      }
    }

    // Anti double-réservation : capacité de l'espace sur le créneau
    if (cle) {
      const capacite = infoEspace(cle).capacite;
      const demandes = capacite > 1 ? Math.max(1, parseInt(data.participants, 10) || 1) : 1;
      if (chevauchementsPeriode(rows, cle, typeResa, data.date, debMin, finMin, { email: email }).places + demandes > capacite) {
        return { success: false, error: 'CRENEAU_OCCUPE',
                 message: 'Ce créneau vient d\'être réservé. Choisissez un autre horaire ou appelez le ' + CONFIG.TEL + '.' };
      }
    }

    // Prix recalculé côté serveur (hors options badge/adhésion).
    // Le profil vient de la base, pas du navigateur : sinon il suffirait
    // d'annoncer "locataire" pour obtenir -50 %.
    const nbH = parseFloat(data.duree);
    const profilFacture  = profilServeur(email, ss);
    const tarifNegocie   = tarifHoraireNegocie(email, cleEspace(data.espace), data.date, ss);
    const montantServeur = calculerMontantServeur(data.espace, nbH, profilFacture, tarifNegocie);
    const montantClient  = parseFloat(data.montantEstime) || 0;
    // Options facturées côté client : badge 5 €/mois, adhésion 50 €
    let montantOptions = 0;
    const opts = String(data.options || '');
    if (opts.indexOf('Badge') !== -1)    montantOptions += 5;
    if (opts.indexOf('Adhésion') !== -1) montantOptions += 50;
    const montantAttendu = montantServeur === null ? null : montantServeur + montantOptions;
    const ecart = montantAttendu === null ? 0 : Math.abs(montantClient - montantAttendu);

    // Espace inconnu du bareme : on ne peut pas facturer un montant sur
    // parole. On refuse plutot que d'encaisser un prix non verifie.
    if (montantServeur === null) {
      return { success: false, error: 'ESPACE_INCONNU',
               message: cle === 'rousseau'
                 ? 'À l\'heure, à la demi-journée ou à la journée, le coworking se réserve sur L\'Escale du Génie : https://genie-montauban.fr/coworking-nomade.html'
                 : 'Cet espace ne peut pas être réservé en ligne. Écrivez-nous.' };
    }

    const id  = 'RES-' + Date.now();
    const now = new Date().toISOString();
    sheet.appendRow([id, sanit(data.prenom), sanit(data.nom), sanit(email), sanit(data.tel),
      sanit(data.structure), sanit(data.espace), sanit(data.nomEspace || data.espace),
      sanit(data.typeEspace || 'reunion'), profilFacture,
      data.date, typeResa, nbH,
      data.heureDebut, hFin,
      montantServeur === null ? montantClient : montantServeur,
      montantServeur === null ? montantClient : montantServeur,
      sanit(data.options), 'EN_ATTENTE', parseInt(data.participants) || 1,
      sanit((data.usage ? '[' + data.usage + (data.statutClient ? ' · ' + data.statutClient : '') + '] ' : '') + (data.message || '')), now, now, '']);
    const ligne          = sheet.getLastRow();
    sheet.getRange(ligne, 29).setValue('Site web'); // source (recommandation memoire Issam Chahlal, sept. 2026)
    const montantFacture = montantServeur === null ? montantClient : montantServeur;
    try {
      const cRows = ss.getSheetByName('Clients').getDataRange().getValues();
      for (let i = 1; i < cRows.length; i++) {
        if (cRows[i][4] && cRows[i][4].toString().toLowerCase() === email) {
          ss.getSheetByName('Clients').getRange(i + 1, 15).setValue((parseInt(cRows[i][14]) || 0) + 1);
          break;
        }
      }
    } catch(e) {}
    // Aiguillage (apps-script-aiguillage.gs) : première venue, événement,
    // vente, formation, jauge, horaires → validation de l'équipe AVANT tout
    // paiement. Sinon, on continue vers le paiement immédiat.
    // Assurance RC : professionnels seulement, jamais bloquant.
    if (typeof traiterAssurancePro === 'function') traiterAssurancePro(data, email, ss, id);
    var motifs = [];
    if (typeof motifsValidation === 'function') {
      try { motifs = motifsValidation(data, email, ss, rows, cle, debMin, finMin); }
      catch (eA) { logErreur('creerReservation/aiguillage', eA); }
    }
    if (motifs.length) {
      const evIdV = ajouterAuCalendrier(data.espace, data.date, data.heureDebut, hFin,
        data.prenom + ' ' + data.nom, id, data.email, false);
      if (evIdV) sheet.getRange(ligne, 24).setValue(evIdV);
      traiterDemandeAValider(sheet, ligne, data, motifs, montantFacture, id, hFin);
      return { success: true, id: id, aValider: true, motifs: motifs, montant: montantFacture };
    }
    const corps = 'Bonjour ' + data.prenom + ',\n\nVotre demande de réservation est enregistrée.\n\n'
      + '📋 Référence : ' + id + '\n📍 Espace : ' + data.espace + '\n'
      + '📅 Date : ' + formaterDate(data.date) + '\n'
      + '⏰ Horaire : ' + data.heureDebut + ' → ' + hFin + '\n'
      + '💰 Montant : ' + (montantAttendu !== null ? montantAttendu : (data.montantEstime || '?')) + ' €\n\n'
      + 'Le créneau vous est retenu ' + DELAI_PAIEMENT_MIN + ' minutes, le temps de régler en ligne.\n'
      + 'Dès le paiement reçu, vous recevez automatiquement la confirmation, la facture\n'
      + 'et la convention de mise à disposition. Sans paiement, le créneau est libéré.\n📞 ' + CONFIG.TEL
      + '\n\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE;
    // Gratuit : confirmé tout de suite (voir plus bas), pas de mail d'attente.
    if (montantFacture > 0)
      envoyerEmailSafe(data.email, '⏳ Créneau retenu, paiement attendu — ' + data.espace + ' le ' + formaterDate(data.date), corps);
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '🔔 Réservation ' + id + ' — ' + data.espace + ' — ' + data.prenom + ' ' + data.nom,
      'ID : ' + id + '\nEspace : ' + data.espace + '\nDate : ' + data.date +
      ' ' + data.heureDebut + '→' + hFin + '\nClient : ' + data.prenom + ' ' + data.nom +
      '\nEmail : ' + data.email + '\nMontant client : ' + (data.montantEstime || '?') + ' €' +
      (montantAttendu !== null ? '\nMontant grille : ' + montantAttendu + ' €' : '') +
      (ecart > 0.5 ? '\n⚠️ ÉCART DE PRIX : vérifier avant confirmation !' : '') +
      '\n\n👉 Confirmer dans l\'admin : ' + CONFIG.URL_SITE + '/admin.html');
    const evId = ajouterAuCalendrier(data.espace, data.date, data.heureDebut, hFin,
      data.prenom + ' ' + data.nom, id, data.email, montantFacture === 0);
    if (evId) sheet.getRange(ligne, 24).setValue(evId);
    // Créneau gratuit (association du quartier…) : rien à encaisser, donc
    // rien à attendre. Confirmé d'office, convention envoyée dans la foulée.
    if (montantFacture === 0) {
      sheet.getRange(ligne, 19).setValue('CONFIRME');
      try { envoyerDocumentsReservation(sheet, ligne, {}); }
      catch (eDoc) { logErreur('creerReservation/documents', eDoc); }
    }
    // Paiement immediat : le creneau est tenu par la ligne EN_ATTENTE
    // (la detection de conflit la compte deja), et le client part payer
    // dans la foulee. libererCreneauxExpires() le rendra si rien n'arrive.
    var paiementUrl = null;
    if (montantFacture > 0) {
      var co = haCheckout({ id: id, type: 'reservation', montant: montantFacture,
        libelle: (data.typeEspace || data.espace) + ' — ' + data.date +
                 (data.heureDebut ? ' ' + data.heureDebut : ''),
        prenom: data.prenom, nom: data.nom, email: email });
      if (co && co.url) {
        paiementUrl = co.url;
        sheet.getRange(ligne, 25).setValue(co.id);
        sheet.getRange(ligne, 26).setValue(co.url);
        sheet.getRange(ligne, 27).setValue('EN_ATTENTE_PAIEMENT');
      }
    }
    if (montantFacture > 0 && !paiementUrl) {
      envoyerEmailSafe(CONFIG.EMAIL_ADMIN, '⚠️ Lien HelloAsso non créé — ' + id,
        'La réservation ' + id + ' (' + montantFacture + ' €) est enregistrée, mais le lien de ' +
        'paiement HelloAsso n\'a pas pu être créé (voir l\'onglet Logs).\n' +
        'Le client peut réessayer depuis la page ; sinon, encaisser autrement.');
    }
    return { success: true, id: id, paiementUrl: paiementUrl, montant: montantFacture,
             confirmee: montantFacture === 0,
             paiementIndisponible: montantFacture > 0 && !paiementUrl };
  } catch (err) {
    logErreur('creerReservation', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  } finally {
    lock.releaseLock();
  }
}

// ============================================================
// L'ESCALE DU GÉNIE — réservation d'un créneau AVANT paiement Stripe
// ============================================================
// Le site (coworking-nomade.html) appelle RESERVER_ESCALE avec la formule,
// la date et l'heure choisies. On vérifie les horaires et les places libres
// (Sheets + Google Agenda), on pose le créneau (EN_ATTENTE + événement ⏳),
// puis le site envoie le client payer chez Stripe avec client_reference_id=<id>.
// stripeWebhook() repère ensuite cette ligne, la passe en CONFIRME et envoie
// au client la date, l'heure et les codes. Sans paiement, le créneau est
// libéré par libererCreneauxExpires().
const ESCALE_PLACES = 6; // = TARIFS.rousseau.capacite (open space L'Escale)
const ESCALE_PRIX_HEURE = 4, ESCALE_PRIX_DEMI = 9, ESCALE_PRIX_JOUR = 15;

// Horaires d'ouverture (minutes depuis minuit) ; null = fermé
function escaleHoraires(dateStr) {
  var j = new Date(dateStr + 'T12:00:00').getDay();   // 0 = dimanche
  if (j === 0) return null;
  if (j === 6) return { ouv: 9 * 60, fer: 17 * 60 };
  return { ouv: 8 * 60, fer: 19 * 60 };
}

// Session Stripe Checkout au MONTANT EXACT (non modifiable par le client).
// Nécessite la propriété de script STRIPE_SECRET_KEY (clé restreinte : écriture
// « Checkout Sessions » seulement). Sans clé ou en cas d'erreur → null : le site
// retombe sur le Payment Link, et le webhook bloque tout paiement insuffisant.
function escaleSessionStripe(ref, email, nom, montantEur) {
  try {
    var key = PropertiesService.getScriptProperties().getProperty('STRIPE_SECRET_KEY');
    if (!key) return null;
    var resp = UrlFetchApp.fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'post', muteHttpExceptions: true,
      headers: { Authorization: 'Bearer ' + key },
      payload: {
        mode: 'payment',
        client_reference_id: ref,
        customer_email: email,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': 'eur',
        'line_items[0][price_data][unit_amount]': String(Math.round(montantEur * 100)),
        'line_items[0][price_data][product_data][name]': nom,
        success_url: CONFIG.URL_SITE + '/coworking-nomade.html?paiement=ok',
        cancel_url: CONFIG.URL_SITE + '/coworking-nomade.html'
      }
    });
    if (resp.getResponseCode() !== 200) { logErreur('escaleSessionStripe', new Error('HTTP ' + resp.getResponseCode() + ' ' + resp.getContentText().slice(0, 200))); return null; }
    return JSON.parse(resp.getContentText()).url || null;
  } catch (e) { logErreur('escaleSessionStripe', e); return null; }
}

function creerReservationEscale(data) {
  var formule = String(data.formule || '');
  if (['heure', 'demi', 'journee'].indexOf(formule) === -1)
    return { success: false, error: 'FORMULE_INVALIDE' };
  if (!data.date || !/^\d{4}-\d{2}-\d{2}$/.test(data.date))
    return { success: false, error: 'DATE_INVALIDE' };
  if (!data.prenom || !data.nom || !data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'CHAMPS_MANQUANTS', message: 'Prénom, nom et e-mail valides sont nécessaires.' };
  var aujourdhui = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  if (data.date < aujourdhui)
    return { success: false, error: 'DATE_PASSEE', message: 'La date est déjà passée.' };
  var h = escaleHoraires(data.date);
  if (!h) return { success: false, error: 'FERME', message: 'L\'espace est fermé le dimanche.' };
  if (!rateLimitOk(data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de demandes. Appelez le ' + CONFIG.TEL + '.' };

  // Durée, début et prix, recalculés côté serveur
  var debMin, nbH, montant;
  if (formule === 'journee') {
    debMin = h.ouv; nbH = (h.fer - h.ouv) / 60; montant = ESCALE_PRIX_JOUR;
  } else {
    if (!/^\d{1,2}:\d{2}$/.test(String(data.heureDebut || '')))
      return { success: false, error: 'HEURE_INVALIDE', message: 'Choisissez une heure d\'arrivée.' };
    debMin = hMin(data.heureDebut, -1);
    nbH = formule === 'demi' ? 4 : Math.round(parseFloat(data.nbHeures));
    if (!(nbH >= 1 && nbH <= 8)) return { success: false, error: 'DUREE_INVALIDE' };
    montant = formule === 'demi' ? ESCALE_PRIX_DEMI : ESCALE_PRIX_HEURE * nbH;
    if (debMin < h.ouv || debMin + nbH * 60 > h.fer)
      return { success: false, error: 'HORS_HORAIRES',
               message: 'Ce créneau dépasse les horaires d\'ouverture (' + pad(Math.floor(h.ouv / 60)) + 'h–' + pad(Math.floor(h.fer / 60)) + 'h).' };
  }
  var finMin = debMin + nbH * 60;
  var hDeb = pad(Math.floor(debMin / 60)) + ':' + pad(debMin % 60);
  var hFin = pad(Math.floor(finMin / 60)) + ':' + pad(finMin % 60);
  if (data.date === aujourdhui) {
    var maint = Utilities.formatDate(new Date(), 'Europe/Paris', 'HH:mm');
    if (formule !== 'journee' && hMin(hDeb, 0) < hMin(maint, 0))
      return { success: false, error: 'HEURE_PASSEE', message: 'Cette heure est déjà passée.' };
  }

  var lock = LockService.getScriptLock();
  try { lock.waitLock(20000); }
  catch (e) { return { success: false, error: 'SERVEUR_OCCUPE', message: 'Serveur occupé, merci de réessayer.' }; }
  try {
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName('Reservations');
    if (!sheet) return { success: false, error: 'ERREUR_SERVEUR', message: 'Onglet Reservations introuvable' };
    var rows  = sheet.getDataRange().getValues();
    var email = String(data.email).toLowerCase();

    if (compterChevauchements(rows, 'rousseau', data.date, debMin, finMin, email) >= ESCALE_PLACES)
      return { success: false, error: 'CRENEAU_OCCUPE',
               message: 'Il n\'y a plus de place sur ce créneau. Choisissez un autre horaire ou appelez le ' + CONFIG.TEL + '.' };

    var libelle = formule === 'journee' ? 'Journée' : formule === 'demi' ? 'Demi-journée' : 'À l\'heure (' + nbH + ' h)';
    var id  = 'ESC-' + Date.now();
    var now = new Date().toISOString();
    sheet.appendRow([id, sanit(data.prenom), sanit(data.nom), sanit(email), sanit(data.tel), '',
      'rousseau', 'Jean-Jacques Rousseau', 'nomade', 'escale',
      data.date, 'heure', nbH, hDeb, hFin, montant, montant,
      'L\'Escale — ' + libelle, 'EN_ATTENTE', 1,
      'L\'Escale du Génie — créneau en attente de paiement Stripe', now, now, '',
      '', '', 'EN_ATTENTE_PAIEMENT', '']);
    var ligne = sheet.getLastRow();
    sheet.getRange(ligne, 29).setValue('Site web (Escale)');
    var evId = ajouterAuCalendrier('L\'Escale (Rousseau)', data.date, hDeb, hFin,
      data.prenom + ' ' + data.nom, id, email, false);
    if (evId) sheet.getRange(ligne, 24).setValue(evId);
    // Nouveau coworker : pièce d'identité à l'équipe, ou demandée après paiement.
    if (typeof escalePieceIdentite === 'function') escalePieceIdentite(data, email, ss, rows, id);
    return { success: true, id: id, date: data.date, heureDebut: hDeb, heureFin: hFin,
             nbHeures: nbH, montant: montant,
             paiementUrl: escaleSessionStripe(id, email, 'L\'Escale du Génie — ' + libelle + ' le ' + data.date + ' ' + hDeb + '→' + hFin, montant) };
  } catch (err) {
    logErreur('creerReservationEscale', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  } finally {
    lock.releaseLock();
  }
}

// ============================================================
// RÉSERVATIONS CLIENT
// ============================================================
function getReservationsClient(data) {
  try {
    const refus = requireClient(data);
    if (refus) return refus;
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const rows = ss.getSheetByName('Reservations').getDataRange().getValues();
    const list = [];
    for (let i = 1; i < rows.length; i++) {
      // Nouveau schéma : email en col 3
      if (rows[i][3] && rows[i][3].toString().toLowerCase() === data.email.toLowerCase()) {
        list.push({ id: rows[i][0], statut: rows[i][18], espace: rows[i][6],
                    date: rows[i][10], heureDebut: rows[i][13], heureFin: rows[i][14],
                    nbHeures: rows[i][12], montant: rows[i][15] });
      }
    }
    return { success: true, reservations: list.reverse() };
  } catch (err) {
    logErreur('getReservationsClient', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// DISPONIBILITÉS
// ============================================================
// Toutes les occupations (hors annulées), par espace puis par date ISO :
// { gouges: { '2026-12-04': ['09:00', '09:30', …] } }. Mis en cache.
function indexOccupations_() {
  return enCache_('occup', function() {
    const rows = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID)
      .getSheetByName('Reservations').getDataRange().getValues();
    const occup = {};
    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      // statut col18, espace col6, date col10, typeDuree col11, hdebut col13, hfin col14
      const statut = String(row[18] || '');
      if (statut === 'ANNULE' || statut === 'cancelled') continue;
      // Clé normalisée ('Olympe de Gouges', 'olympe' → 'gouges') : c'est la
      // clé qu'attend reservation.html, et la même que compterChevauchements.
      const esp = cleEspaceRow(row) || String(row[6] || '');
      const dat = dateISO(row[10]);  // robuste (cellule Date ou texte)
      if (!dat) continue;
      if (!occup[esp]) occup[esp] = {};
      const plage = plageLigne(row[11], row[13], row[14]);   // même règle que le contrôle de conflit
      // Espace partagé (L'Escale, 6 places) : un créneau par personne, la page
      // compte les places. Salle : un seul suffit à la rendre indisponible.
      const info = infoEspace(esp);
      const n = info && info.capacite > 1 ? Math.max(1, parseInt(row[19], 10) || 1) : 1;
      // Forfait semaine / mois : tous les jours de la période sont occupés.
      joursPeriode(periodeResa(row[11], dat)).forEach(function(jour) {
        if (!occup[esp][jour]) occup[esp][jour] = [];
        for (let cur = plage[0]; cur < plage[1]; cur += 30) {
          const lib = pad(Math.floor(cur / 60)) + ':' + pad(cur % 60);
          for (let k = 0; k < n; k++) occup[esp][jour].push(lib);
        }
      });
    }
    return { success: true, occupations: occup };
  });
}

function getDisponibilites(params) {
  try {
    const espace = params.espace || '';
    const dateDebut = params.dateDebut || '';
    const dateFin = params.dateFin || dateDebut;
    const tout = indexOccupations_().occupations || {};
    const occup = {};
    Object.keys(tout).forEach(function(esp) {
      if (espace && esp !== espace) return;
      Object.keys(tout[esp]).forEach(function(dat) {
        if (dat < dateDebut || dat > dateFin) return;
        if (!occup[esp]) occup[esp] = {};
        occup[esp][dat] = tout[esp][dat];
      });
    });
    return { success: true, occupations: occup };
  } catch (err) {
    logErreur('getDisponibilites', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

function getReservations(params) { return getDisponibilites(params); }

// ============================================================
// AVIS PUBLICS — remplace la lecture directe du classeur (/gviz/tq)
// ============================================================
// La page d'accueil lisait l'onglet Avis_Qualite en direct, ce qui obligeait
// à partager le classeur en « lecture pour tous » : toutes les feuilles
// (Clients, Reservations, Adhesions, Tokens, Config) devenaient alors
// publiques. Cet endpoint ne renvoie que les témoignages approuvés, réduits
// aux champs affichés : ni email, ni horodatage, ni remarques internes.
function getAvis() {
  try {
    var cache = CacheService.getScriptCache();
    var enCache = cache.get('avis_publics');
    if (enCache) return JSON.parse(enCache);

    // Avis Google (synchroniserAvisGoogle, chaque nuit) en priorité ; sinon
    // repli sur les témoignages approuvés de l'onglet Avis_Qualite.
    var google = PropertiesService.getScriptProperties().getProperty('AVIS_GOOGLE_JSON');
    if (google) {
      var listeGoogle = JSON.parse(google);
      if (listeGoogle.length) {
        var repGoogle = { success: true, source: 'google', avis: listeGoogle };
        cache.put('avis_publics', JSON.stringify(repGoogle), 300);
        return repGoogle;
      }
    }

    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName('Avis_Qualite');
    if (!sheet) return { success: true, avis: [] };
    var rows = sheet.getDataRange().getValues();
    // Colonnes repérées par leur TITRE : le formulaire Google a déjà inséré
    // une colonne « Email Address » en B, ce qui décalait tout et vidait les
    // avis (constaté le 29/09/2026). Repli sur l'ancien ordre si un titre
    // manque : Horodatage, Note, Services, Ce qui a plu, À améliorer
    // (INTERNE), Recommande, Prénom, Consentement, Approuvé.
    var titres = (rows[0] || []).map(function(t) {
      return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    });
    var col = function(motCle, defaut) {
      for (var k = 0; k < titres.length; k++) if (titres[k].indexOf(motCle) !== -1) return k;
      return defaut;
    };
    var cNote = col('note', 1), cServ = col('service', 2), cTexte = col('satisf', 3),
        cReco = col('recommand', 5), cPrenom = col('prenom', 6),
        cConsent = col('consentement', 7), cOk = col('approuv', 8);
    var avis = [];
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i];
      if (String(r[cOk] || '').toLowerCase().trim() !== 'oui') continue;
      if (!String(r[cConsent] || '').trim()) continue;   // pas de consentement, pas de publication
      var note = parseInt(r[cNote], 10) || 0;
      if (note < 4) continue;
      // Un seul mot : si l'auteur a saisi « Prénom Nom », le nom ne sort pas.
      var prenom = String(r[cPrenom] || '').trim().split(/\s+/)[0] || 'Anonyme';
      prenom = prenom.charAt(0).toUpperCase() + prenom.slice(1);
      avis.push({
        prenom:     prenom,
        note:       note,
        services:   String(r[cServ] || '').trim(),
        temoignage: String(r[cTexte] || '').trim(),
        recommande: String(r[cReco] || '').trim()
      });
    }
    var reponse = { success: true, avis: avis };
    cache.put('avis_publics', JSON.stringify(reponse), 300);   // 5 min
    return reponse;
  } catch (err) {
    logErreur('getAvis', err);
    return { success: false, error: 'ERREUR_SERVEUR' };
  }
}

// ============================================================
// AVIS GOOGLE — API Google Business Profile (accès accordé le 03/12/2026,
// projet Cloud 1039300190388, quota 300 req/min)
// ============================================================
// Prérequis (une fois) :
//  1. Paramètres du projet Apps Script → Projet Google Cloud → n° 1039300190388.
//  2. Dans ce projet Cloud, APIs activées : My Business Account Management,
//     My Business Business Information, Google My Business API (avis, v4).
//  3. appsscript.json : ajouter "https://www.googleapis.com/auth/business.manage"
//     à oauthScopes (avec les scopes déjà utilisés).
//  4. Lancer installerAvisGoogle() une fois depuis l'éditeur (autorisation).
// Ne publie que les avis 4-5 étoiles avec un texte, prénom seul. Les avis
// sont publics sur Google : aucune donnée privée n'est exposée.
var GBP_NOTES = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

function installerAvisGoogle() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'synchroniserAvisGoogle') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('synchroniserAvisGoogle').timeBased().everyDays(1).atHour(6).create();
  synchroniserAvisGoogle();
  Logger.log('OK — avis Google relus chaque jour vers 6h.');
}

function gbpGet_(url) {
  var r = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) {
    throw new Error('API Business Profile ' + r.getResponseCode() + ' : ' + r.getContentText().slice(0, 300));
  }
  return JSON.parse(r.getContentText());
}

// Trouve « accounts/X/locations/Y » une fois, puis le garde en propriété.
function gbpEmplacement_() {
  var props = PropertiesService.getScriptProperties();
  var connu = props.getProperty('GBP_LOCATION');
  if (connu) return connu;
  var comptes = gbpGet_('https://mybusinessaccountmanagement.googleapis.com/v1/accounts').accounts || [];
  for (var i = 0; i < comptes.length; i++) {
    var lieux = gbpGet_('https://mybusinessbusinessinformation.googleapis.com/v1/' + comptes[i].name +
                        '/locations?readMask=name,title&pageSize=100').locations || [];
    for (var j = 0; j < lieux.length; j++) {
      if (/g[ée]nie/i.test(lieux[j].title || '')) {
        var chemin = comptes[i].name + '/' + lieux[j].name;   // accounts/X/locations/Y
        props.setProperty('GBP_LOCATION', chemin);
        Logger.log('Fiche trouvée : ' + lieux[j].title + ' → ' + chemin);
        return chemin;
      }
    }
  }
  throw new Error('Aucune fiche « Génie » trouvée pour ce compte Google.');
}

// Google ajoute « (Translated by Google) … » ou « (Original) » : on garde l'original.
function texteAvisOriginal_(t) {
  t = String(t || '');
  var o = t.indexOf('(Original)');
  if (o !== -1) return t.slice(o + 10).trim();
  return t.split(/\n\n\((Translated by Google|Traduit par Google)\)/)[0].trim();
}

function synchroniserAvisGoogle() {
  try {
    var data = gbpGet_('https://mybusiness.googleapis.com/v4/' + gbpEmplacement_() +
                       '/reviews?pageSize=50&orderBy=updateTime%20desc');
    var avis = (data.reviews || []).map(function(r) {
      var nom = String((r.reviewer && r.reviewer.displayName) || '').trim().split(/\s+/)[0] || 'Anonyme';
      return {
        prenom: nom.charAt(0).toUpperCase() + nom.slice(1),
        note: GBP_NOTES[r.starRating] || 0,
        services: 'Avis Google',
        temoignage: texteAvisOriginal_(r.comment),
        date: r.createTime || ''
      };
    }).filter(function(a) { return a.note >= 4 && a.temoignage.length > 12; });
    // Du plus ancien au plus récent : l'accueil affiche les 3 derniers.
    avis.sort(function(a, b) { return a.date < b.date ? -1 : 1; });
    avis = avis.slice(-10).map(function(a) {
      if (a.temoignage.length > 600) a.temoignage = a.temoignage.slice(0, 597) + '…';
      delete a.date;
      return a;
    });
    PropertiesService.getScriptProperties().setProperty('AVIS_GOOGLE_JSON', JSON.stringify(avis));
    CacheService.getScriptCache().remove('avis_publics');
    Logger.log('Avis Google : ' + avis.length + ' avis publiables (sur ' + (data.reviews || []).length + ').');
  } catch (err) {
    logErreur('synchroniserAvisGoogle', err);   // on garde les derniers avis connus
  }
}

// ============================================================
// ADHÉSION — identique v4.2
// ============================================================
function creerAdhesion(data) {
  if (!data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'EMAIL_INVALIDE' };
  if (!rateLimitOk('adh_' + data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure.' };
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    let sheet = ss.getSheetByName('Adhesions');
    if (!sheet) {
      sheet = ss.insertSheet('Adhesions');
      sheet.appendRow(['ID','Statut','Date','Type','Montant','Paiement','Prénom','Nom','Email','Tél','Adresse','Notes','Echeance','paymentUrl','paymentState']);
    }
    const id = 'ADH-' + Date.now();
    sheet.appendRow([id, 'EN_ATTENTE', new Date().toISOString(),
      sanit(data.typeAdhesion), sanit(data.montant), sanit(data.modePaiement),
      sanit(data.prenom), sanit(data.nom), sanit(data.email), sanit(data.tel), sanit(data.adresse), '']);
    envoyerEmailSafe(data.email, '✅ Demande d\'adhésion reçue — ' + CONFIG.NOM_LIEU,
      'Bonjour ' + data.prenom + ',\n\nNous avons bien reçu votre demande d\'adhésion.\n\n' +
      'Type : ' + data.typeAdhesion + '\nMontant : ' + data.montant + ' €\n' +
      'Mode : ' + (data.modePaiement || 'À préciser') + '\nRéférence : ' + id +
      '\n\nL\'équipe vous contacte sous 48h.\n\n' +
      CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE + ' · ' + CONFIG.TEL);
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '🆕 Adhésion — ' + data.typeAdhesion + ' — ' + data.prenom + ' ' + data.nom,
      'ID : ' + id + '\nType : ' + data.typeAdhesion + '\nMontant : ' + data.montant +
      ' €\nNom : ' + data.prenom + ' ' + data.nom + '\nEmail : ' + data.email +
      '\n\n👉 Traiter dans l\'admin : ' + CONFIG.URL_SITE + '/admin.html');
    // Meme parcours de paiement que les reservations : tout remonte dans
    // le meme tableau de bord HelloAsso.
    var paiementUrl = null;
    var mt = parseFloat(String(data.montant).replace(',', '.')) || 0;
    if (mt > 0) {
      var co = haCheckout({ id: id, type: 'adhesion', montant: mt,
        libelle: 'Adhésion ' + CONFIG.NOM_LIEU + ' — ' + sanit(data.typeAdhesion),
        prenom: data.prenom, nom: data.nom, email: data.email });
      if (co && co.url) {
        paiementUrl = co.url;
        sheet.getRange(sheet.getLastRow(), 14).setValue(co.url);
        sheet.getRange(sheet.getLastRow(), 15).setValue('EN_ATTENTE_PAIEMENT');
      }
    }
    return { success: true, id: id, paiementUrl: paiementUrl, paiementIndisponible: mt > 0 && !paiementUrl };
  } catch (err) {
    logErreur('creerAdhesion', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// CONTACT — identique v4.2
// ============================================================
// Refonte 2026 : chaque formulaire du site (bureau privé, salle-devis,
// accompagnement, quartier, activité association, contact) passe par
// CONTACT avec un objet « [Type] Nom — résumé ». En plus du mail, on garde
// une ligne dans l'onglet « Demandes » : une vue unique de ce qui arrive et
// de ce qui a été traité (colonne Statut à tenir à la main). Best-effort :
// un échec d'écriture ne bloque jamais l'envoi du mail.
function journaliserDemande(data) {
  try {
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sh = ss.getSheetByName('Demandes');
    if (!sh) {
      sh = ss.insertSheet('Demandes');
      sh.appendRow(['Date', 'Type', 'Nom', 'Email', 'Objet', 'Message', 'Statut', 'Suivi']);
      sh.setFrozenRows(1);
    }
    var m = String(data.sujet || '').match(/^\[([^\]]+)\]/);
    sh.appendRow([new Date(), m ? m[1] : 'Contact',
      sanit((data.prenom || '') + ' ' + (data.nom || '')), sanit(data.email),
      sanit(data.sujet), sanit(String(data.message || '').slice(0, 5000)), 'NOUVEAU', '']);
  } catch (e) { logErreur('journaliserDemande', e); }
}

function traiterContact(data) {
  if (!data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'EMAIL_INVALIDE' };
  if (!rateLimitOk('contact_' + data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de messages. Réessayez dans une heure.' };
  try {
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '💬 Contact site — ' + (data.sujet || '(sans sujet)'),
      'De : ' + (data.prenom || '') + ' ' + (data.nom || '') + ' <' + data.email + '>\n' +
      'Sujet : ' + (data.sujet || '') + '\n\n' + data.message,
      { replyTo: data.email });
    journaliserDemande(data);
    return { success: true };
  } catch (err) {
    logErreur('traiterContact', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// INSCRIPTION ACADÉMIE — P1-3 mémo conformité 23/09/2026
// Formulaire inscription-academie.html. Volontairement calqué sur
// traiterContact() : pas d'écriture dans le Sheet des réservations pour ne
// prendre aucun risque sur son schéma existant (24 colonnes, voir plus
// bas) ; MUSIVA reste responsable du traitement, l'admin Génie sert de
// relais (locaux, planning). Si un suivi structuré en Sheet est souhaité
// plus tard, prévoir un nouvel onglet dédié "Inscriptions_Academie".
// ============================================================
function traiterInscriptionAcademie(data) {
  if (!data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'EMAIL_INVALIDE', message: 'Format email invalide.' };
  if (!data.prenom || !data.nom || !data.module)
    return { success: false, error: 'CHAMPS_MANQUANTS', message: 'Prénom, nom et module sont obligatoires.' };
  if (!data.cgv)
    return { success: false, error: 'CGV_NON_ACCEPTEES', message: 'L\'acceptation des CGV formation est obligatoire.' };
  if (!rateLimitOk('inscription_academie_' + data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure.' };
  try {
    const positionnement = Array.isArray(data.positionnement)
      ? data.positionnement.map(function(r, i) { return (i + 1) + '. ' + sanit(r); }).join('\n')
      : '';
    const corpsAdmin =
      'Module : ' + sanit(data.module) + ' — ' + sanit(data.moduleTitre || '') + '\n' +
      'Nom : ' + sanit(data.prenom) + ' ' + sanit(data.nom) + '\n' +
      'Email : ' + data.email + '\nTéléphone : ' + sanit(data.telephone) + '\n' +
      'Structure : ' + sanit(data.structure) + '\nStatut : ' + sanit(data.statut) + '\n' +
      'Besoin d\'adaptation (référent handicap) : ' + sanit(data.adaptation || 'aucun signalé') + '\n\n' +
      'Réponses de positionnement :\n' + (positionnement || '(aucune)') + '\n\n' +
      'CGV formation acceptées : oui · Consentement RGPD : ' + (data.consentement ? 'oui' : 'non');
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '🎓 Académie — inscription ' + sanit(data.module) + ' — ' + sanit(data.prenom) + ' ' + sanit(data.nom),
      corpsAdmin, { replyTo: data.email });
    envoyerEmailSafe(data.email,
      '🎓 Votre inscription à l\'Académie — ' + sanit(data.moduleTitre || data.module),
      'Bonjour ' + data.prenom + ',\n\nNous avons bien reçu votre inscription au module ' +
      sanit(data.moduleTitre || data.module) + '.\n\n' +
      'La formation est dispensée par MUSIVA, organisme de formation certifié Qualiopi. ' +
      'Nous confirmons votre place sous 24h ouvrées par retour d\'email.\n\n' +
      CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE + ' · ' + CONFIG.TEL);
    return { success: true, message: 'Inscription envoyée.' };
  } catch (err) {
    logErreur('traiterInscriptionAcademie', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// PROPOSITION FORMATEUR — Académie
// Remplace l'ancien formulaire Formspree (contact@genie-montauban.fr),
// dont l'URL au format email est obsolète : Formspree exige désormais un
// identifiant de formulaire (/f/xxxxxxx), et le test du 23/09/2026 a
// confirmé une erreur 400 côté Formspree — aucune proposition n'arrivait.
// Calquée sur traiterContact()/traiterInscriptionAcademie() : un email
// à l'admin, un accusé de réception au formateur, aucune écriture Sheet.
// ============================================================
function traiterPropositionFormateur(data) {
  if (!data.email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email))
    return { success: false, error: 'EMAIL_INVALIDE', message: 'Format email invalide.' };
  if (!data.prenom || !data.nom || !data.titre || !data.description)
    return { success: false, error: 'CHAMPS_MANQUANTS', message: 'Prénom, nom, titre et description du module sont obligatoires.' };
  if (!rateLimitOk('proposition_formateur_' + data.email))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure.' };
  try {
    const formats = Array.isArray(data.format) ? data.format.join(', ') : sanit(data.format);
    const corpsAdmin =
      'De : ' + sanit(data.prenom) + ' ' + sanit(data.nom) + ' <' + data.email + '>\n' +
      'Téléphone : ' + sanit(data.telephone) + '\nStructure : ' + sanit(data.organisation) + '\n' +
      'Statut : ' + sanit(data.statut) + '\nSIRET : ' + sanit(data.siret) +
      '\nN° déclaration d\'activité : ' + sanit(data.numDeclaration) +
      '\nCV/portfolio : ' + sanit(data.cv) + '\n\n' +
      'Module : ' + sanit(data.titre) + '\nDomaine : ' + sanit(data.domaine) +
      '\nPublic cible : ' + sanit(data.public) + '\nNiveau : ' + sanit(data.niveau) + '\n' +
      'Description :\n' + sanit(data.description) + '\n\n' +
      'Durée souhaitée : ' + sanit(data.duree) + '\nParticipants : ' + sanit(data.participants) +
      '\nFormat : ' + formats + '\nDates souhaitées : ' + sanit(data.dates) +
      '\nMatériel : ' + sanit(data.materiel) + '\n\n' +
      'Charte des intervenants prise de connaissance : ' + (data.charteIntervenants ? 'oui' : 'non') +
      '\nCommentaires :\n' + sanit(data.commentaires || '(aucun)');
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '🧠 Académie — proposition de module : ' + sanit(data.titre) + ' (' + sanit(data.prenom) + ' ' + sanit(data.nom) + ')',
      corpsAdmin, { replyTo: data.email });
    envoyerEmailSafe(data.email,
      '🧠 Votre proposition de module — ' + sanit(data.titre),
      'Bonjour ' + data.prenom + ',\n\nNous avons bien reçu votre proposition de module « ' +
      sanit(data.titre) + ' » pour l\'Académie des Compétences et de la Connaissance.\n\n' +
      'Nous revenons vers vous sous 5 jours ouvrés pour co-construire la session avec vous.\n\n' +
      CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE + ' · ' + CONFIG.TEL);
    return { success: true, message: 'Proposition envoyée.' };
  } catch (err) {
    logErreur('traiterPropositionFormateur', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// ADMIN — GET ALL
// CORRECTION v4.3 : schéma Sheet réel (24 colonnes)
// id(0) prenom(1) nom(2) email(3) tel(4) orga(5)
// espace(6) nomEspace(7) usage(8) profil(9) date(10) typeDuree(11)
// nbHeures(12) heureDebut(13) heureFin(14) montant(15) montantBase(16)
// options(17) statut(18) participants(19) objet(20)
// createdAt(21) updatedAt(22) calendarEventId(23)
// ============================================================
// ============================================================
// HELLOASSO — Checkout (paiement en ligne des reservations)
// ============================================================
// Flux retenu : la demande est enregistree EN_ATTENTE, un lien de paiement
// est cree aussitot et le client y est redirige (creneau tenu 30 min, cf.
// libererCreneauxExpires). Le webhook HelloAsso marque ensuite la
// reservation comme payee. Si le lien n'a pas pu etre cree (HelloAsso
// injoignable, limite de frequence), le client peut le redemander depuis
// la page : action RELANCER_PAIEMENT.
//
// Les identifiants viennent des Proprietes du script, jamais du depot :
//   HELLOASSO_CLIENT_ID / HELLOASSO_CLIENT_SECRET
// Sans eux, tout degrade proprement : la reservation est confirmee comme
// avant, simplement sans lien de paiement.

function haCreds() {
  const p = PropertiesService.getScriptProperties();
  return {
    id:     p.getProperty('HELLOASSO_CLIENT_ID'),
    secret: p.getProperty('HELLOASSO_CLIENT_SECRET')
  };
}

function haConfigure() {
  const c = haCreds();
  return !!(c.id && c.secret);
}

// HelloAsso est derriere Cloudflare, qui renvoie parfois 429 « error code:
// 1015 » aux adresses partagees de Google (constate le 31/08/2026) : le
// lien de paiement n'etait alors pas cree et le client n'etait jamais
// redirige. On retente donc brievement les 429 et 5xx avant d'abandonner.
function haFetch(url, opts) {
  opts.muteHttpExceptions = true;
  var attentes = [1500, 4000];
  for (var k = 0; ; k++) {
    var r = UrlFetchApp.fetch(url, opts);
    var c = r.getResponseCode();
    if ((c !== 429 && c < 500) || k >= attentes.length) return r;
    Utilities.sleep(attentes[k]);
  }
}

// Token OAuth2 client_credentials, mis en cache (il expire en ~30 min).
function haToken() {
  const cache  = CacheService.getScriptCache();
  const cached = cache.get('ha_token');
  if (cached) return cached;

  const c = haCreds();
  if (!c.id || !c.secret) return null;

  const r = haFetch('https://api.helloasso.com/oauth2/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: { client_id: c.id, client_secret: c.secret, grant_type: 'client_credentials' }
  });
  if (r.getResponseCode() !== 200) {
    logErreur('haToken', new Error('HTTP ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 300)));
    return null;
  }
  const j = JSON.parse(r.getContentText());
  // marge de 2 min avant l'expiration reelle
  cache.put('ha_token', j.access_token, Math.max(60, (j.expires_in || 1800) - 120));
  return j.access_token;
}

// DIAGNOSTIC — a lancer a la main depuis l'editeur (menu de fonctions →
// testerHelloAsso → Executer). Ne cree AUCUN paiement : demande un jeton,
// puis lit la fiche de l'association. Un seul essai par appel (sans
// nouvel essai automatique) pour voir l'etat reel de HelloAsso. Le resultat
// est ecrit dans l'onglet Logs (contexte « testerHelloAsso ») ; aucun
// secret ni jeton n'y figure.
function testerHelloAsso() {
  var lignes = [];
  var c = haCreds();
  lignes.push('identifiants : ' + (c.id ? 'ID présent' : 'ID ABSENT') + ', ' +
              (c.secret ? 'secret présent' : 'secret ABSENT'));
  var verdict;
  if (!c.id || !c.secret) {
    verdict = 'ECHEC — identifiants manquants (Paramètres du projet → Propriétés du script)';
  } else {
    var r = UrlFetchApp.fetch('https://api.helloasso.com/oauth2/token', {
      method: 'post', contentType: 'application/x-www-form-urlencoded',
      payload: { client_id: c.id, client_secret: c.secret, grant_type: 'client_credentials' },
      muteHttpExceptions: true });
    var code = r.getResponseCode();
    lignes.push('jeton : HTTP ' + code);
    if (code === 429) {
      verdict = 'BLOQUE — Cloudflare refuse l\'adresse de Google (429 / 1015). Réessayer plus tard ; si cela dure, contacter HelloAsso.';
      lignes.push('réponse : ' + r.getContentText().slice(0, 120));
    } else if (code !== 200) {
      verdict = 'ECHEC — jeton refusé (HTTP ' + code + ') : vérifier HELLOASSO_CLIENT_ID / SECRET.';
      lignes.push('réponse : ' + r.getContentText().slice(0, 200));
    } else {
      var jeton = JSON.parse(r.getContentText()).access_token;
      var o = UrlFetchApp.fetch('https://api.helloasso.com/v5/organizations/' + CONFIG.HELLOASSO_SLUG, {
        headers: { Authorization: 'Bearer ' + jeton }, muteHttpExceptions: true });
      lignes.push('association « ' + CONFIG.HELLOASSO_SLUG + ' » : HTTP ' + o.getResponseCode());
      verdict = o.getResponseCode() === 200
        ? 'OK — HelloAsso répond, les paiements en ligne peuvent être créés.'
        : 'ECHEC — jeton obtenu mais association inaccessible (HTTP ' + o.getResponseCode() + ') : vérifier le slug et le statut de l\'association.';
    }
  }
  var resultat = verdict + ' | ' + lignes.join(' ; ');
  Logger.log(resultat);
  logErreur('testerHelloAsso', new Error(resultat));
  return resultat;
}

// Bloc « payeur » : HelloAsso refuse un nom ou un prenom de moins de 2
// caracteres (400 « Votre nom est trop court »). On n'envoie donc chaque
// champ que s'il est valable ; sans nom (avecNoms=false), seul l'e-mail part.
function haPayer(resa, avecNoms) {
  const propre = function (v) { return String(v || '').replace(/\s+/g, ' ').trim().slice(0, 255); };
  const payer = { email: propre(resa.email) };
  if (avecNoms) {
    if (propre(resa.prenom).length >= 2) payer.firstName = propre(resa.prenom);
    if (propre(resa.nom).length >= 2)    payer.lastName  = propre(resa.nom);
  }
  return payer;
}

// Cree une intention de paiement. Retourne { url, id } ou null.
// Sert aux reservations comme aux adhesions : un seul tableau de bord
// HelloAsso, un seul webhook, un seul rapprochement.
//   o = { id, type:'reservation'|'adhesion', libelle, montant, prenom, nom, email }
function haCheckout(o) {
  if (!haConfigure()) return null;
  const cents = Math.round(Number(o.montant) * 100);
  if (!cents || cents <= 0) return null;   // gratuit : aucun paiement

  const token = haToken();
  if (!token) return null;

  const libelle = String(o.libelle || o.id).slice(0, 250);
  const resa = o;
  const page = o.type === 'adhesion' ? '/adherer.html' : '/reservation.html';

  const body = {
    totalAmount:      cents,
    initialAmount:    cents,
    itemName:         libelle,
    backUrl:          CONFIG.URL_SITE + page,
    errorUrl:         CONFIG.URL_SITE + page + '?paiement=erreur',
    returnUrl:        CONFIG.URL_SITE + page + '?paiement=ok',
    containsDonation: false,
    payer: haPayer(resa, true),
    metadata: { resaId: String(o.id), type: String(o.type || 'reservation') }
  };

  const urlCheckout = 'https://api.helloasso.com/v5/organizations/' + CONFIG.HELLOASSO_SLUG + '/checkout-intents';
  const envoyer = function () {
    return haFetch(urlCheckout, { method: 'post', contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + token }, payload: JSON.stringify(body) });
  };
  let r = envoyer();
  if (r.getResponseCode() === 400) {
    // Souvent un nom ou un prenom refuse par HelloAsso (« trop court »,
    // caracteres inattendus) : le paiement ne doit pas en dependre. On
    // retente avec la seule adresse e-mail ; le client saisit son identite
    // sur la page HelloAsso.
    logErreur('haCheckout', new Error('HTTP 400 ' + r.getContentText().slice(0, 300) + ' — nouvel essai sans nom'));
    body.payer = haPayer(resa, false);
    r = envoyer();
  }

  const code = r.getResponseCode();
  if (code === 401) CacheService.getScriptCache().remove('ha_token');
  if (code !== 200 && code !== 201) {
    // 409 = association non verifiee cote HelloAsso
    logErreur('haCheckout', new Error('HTTP ' + code + ' ' + r.getContentText().slice(0, 400)));
    return null;
  }
  const j = JSON.parse(r.getContentText());
  return { url: j.redirectUrl, id: j.id };
}

// Recree un lien de paiement pour une reservation deja enregistree :
// premier lien non cree (HelloAsso indisponible), paiement abandonne ou
// lien expire. Le montant vient du tableur, jamais du navigateur, et
// l'email doit correspondre a celui de la reservation.
//   data = { id, email }
function relancerPaiement(data) {
  const id    = String(data.id || '').trim();
  // Lien « Régler ma réservation » reçu par e-mail : il porte une clé signée
  // (cleLienPaiement) à la place de l'adresse, qui n'a pas à figurer dans une URL.
  const parLien = !!data.cle && comparaisonConstante(String(data.cle), cleLienPaiement(id));
  const email = String(data.email || '').trim().toLowerCase();
  if (!id || (!email && !parLien)) return { success: false, error: 'CHAMPS_MANQUANTS', message: 'Référence et email requis.' };
  if (!rateLimitOk('relance_' + (email || id)))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure ou appelez le ' + CONFIG.TEL + '.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    if (/^ADH-/.test(id)) return relancerPaiementAdhesion(id, email);
    const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Reservations');
    const rows  = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) !== id) continue;
      if (!parLien && String(rows[i][3]).trim().toLowerCase() !== email) break;   // même réponse qu'un id inconnu
      if (String(rows[i][26]) === 'PAYE')
        return { success: false, error: 'DEJA_PAYE', message: 'Cette réservation est déjà réglée.' };
      // CONFIRME sans paiement = réservation validée par l'équipe, à régler.
      if (String(rows[i][18]) !== 'EN_ATTENTE' && String(rows[i][18]) !== 'CONFIRME')
        return { success: false, error: 'RESA_CLOSE',
                 message: 'Ce créneau n\'est plus réservé (délai de paiement dépassé). Merci de refaire une demande.' };
      const montant = parseFloat(rows[i][15]) || 0;
      if (montant <= 0) return { success: false, error: 'GRATUIT', message: 'Aucun paiement n\'est dû.' };
      const co = haCheckout({ id: id, type: 'reservation', montant: montant,
        libelle: (rows[i][8] || rows[i][6]) + ' — ' + formaterDateCourte(rows[i][10]),
        prenom: rows[i][1], nom: rows[i][2], email: email || String(rows[i][3]).trim().toLowerCase() });
      if (!co || !co.url)
        return { success: false, error: 'PAIEMENT_INDISPONIBLE',
                 message: 'Le paiement en ligne est momentanément indisponible. Réessayez dans quelques minutes ou appelez le ' + CONFIG.TEL + '.' };
      sheet.getRange(i + 1, 25).setValue(co.id);
      sheet.getRange(i + 1, 26).setValue(co.url);
      // Demande acceptée par l'équipe : l'échéance fixée à l'accord ne bouge pas.
      if (String(rows[i][26]) !== 'VALIDE_A_PAYER') {
        // Le délai de 30 min repart de maintenant (cf. libererCreneauxExpires).
        sheet.getRange(i + 1, 23).setValue(new Date().toISOString());
        sheet.getRange(i + 1, 27).setValue('EN_ATTENTE_PAIEMENT');
      }
      return { success: true, id: id, paiementUrl: co.url, montant: montant };
    }
    return { success: false, error: 'RESA_INCONNUE', message: 'Réservation introuvable pour cet email.' };
  } catch (err) {
    logErreur('relancerPaiement', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  } finally {
    lock.releaseLock();
  }
}

// Meme logique pour une adhesion (onglet Adhesions : email col I, montant
// col E, lien col N, etat du paiement col O). Pas de delai de liberation.
function relancerPaiementAdhesion(id, email) {
  const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Adhesions');
  const rows  = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]) !== id) continue;
    if (String(rows[i][8]).trim().toLowerCase() !== email) break;   // même réponse qu'un id inconnu
    if (String(rows[i][14]) === 'PAYE')
      return { success: false, error: 'DEJA_PAYE', message: 'Cette adhésion est déjà réglée.' };
    if (String(rows[i][1]) !== 'EN_ATTENTE')
      return { success: false, error: 'RESA_CLOSE', message: 'Cette demande n\'est plus en attente de paiement.' };
    const montant = parseFloat(String(rows[i][4]).replace(',', '.')) || 0;
    if (montant <= 0) return { success: false, error: 'GRATUIT', message: 'Aucun paiement n\'est dû.' };
    const co = haCheckout({ id: id, type: 'adhesion', montant: montant,
      libelle: 'Adhésion ' + CONFIG.NOM_LIEU + ' — ' + rows[i][3],
      prenom: rows[i][6], nom: rows[i][7], email: email });
    if (!co || !co.url)
      return { success: false, error: 'PAIEMENT_INDISPONIBLE',
               message: 'Le paiement en ligne est momentanément indisponible. Réessayez dans quelques minutes ou appelez le ' + CONFIG.TEL + '.' };
    sheet.getRange(i + 1, 14).setValue(co.url);
    sheet.getRange(i + 1, 15).setValue('EN_ATTENTE_PAIEMENT');
    return { success: true, id: id, paiementUrl: co.url, montant: montant };
  }
  return { success: false, error: 'RESA_INCONNUE', message: 'Demande introuvable pour cet email.' };
}

function formaterDateCourte(d) {
  if (d instanceof Date) return Utilities.formatDate(d, 'Europe/Paris', 'yyyy-MM-dd');
  return String(d || '');
}

// Notification HelloAsso : paiement autorise sur un checkout.
// Le lien avec la reservation passe par metadata.resaId, pose a la creation.
function haWebhook(data, params) {
  try {
    // ── Authentification de la notification ──────────────────────────
    // Le secret est stocké dans les propriétés du script et recopié à la
    // fin de l'URL de notification déclarée chez HelloAsso :
    //   https://script.google.com/…/exec?whsecret=LE_SECRET
    // Sans lui, l'endpoint est ouvert : marquer une réservation « payée »
    // ne coûterait qu'une requête.
    var attendu = PropertiesService.getScriptProperties().getProperty('HELLOASSO_WEBHOOK_SECRET');
    if (!attendu) {
      logErreur('haWebhook', new Error('HELLOASSO_WEBHOOK_SECRET absent : notification refusée'));
      return { success: false, error: 'WEBHOOK_NON_CONFIGURE' };
    }
    if (!params || !comparaisonConstante(String(params.whsecret || ''), attendu)) {
      logErreur('haWebhook', new Error('Notification refusée : secret absent ou incorrect'));
      return { success: false, error: 'NON_AUTORISE' };
    }

    if (!data || data.eventType !== 'Payment') return { success: true, ignore: 'eventType' };
    const d = data.data || {};
    if (d.state !== 'Authorized') return { success: true, ignore: 'state=' + d.state };

    const resaId = data.metadata && data.metadata.resaId;
    const metaType = (data.metadata && data.metadata.type) || '';

    // "C'est une adhésion" si : métadonnée explicite (paiement lancé par le
    // site), OU un article de type Membership, OU un formulaire HelloAsso de
    // type Membership. Sans ça, une adhésion prise DIRECTEMENT sur HelloAsso
    // (QR du bulletin, lien partagé) n'a pas de resaId et était ignorée —
    // l'adhérent n'apparaissait nulle part dans l'admin.
    const haItems = Array.isArray(d.items) ? d.items : [];
    const haOrder = d.order || {};
    const estAdhesion = metaType === 'adhesion'
      || haItems.some(function (it) { return String(it && it.type).toLowerCase() === 'membership'; })
      || String(haOrder.formType || '').toLowerCase() === 'membership';

    // Paiement de réservation sans resaId : rien à rapprocher.
    if (!resaId && !estAdhesion) return { success: true, ignore: 'sans resaId' };

    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const type = estAdhesion ? 'adhesion' : (metaType || 'reservation');

    // ── Adhesion : soit on confirme la ligne créée par le site (resaId),
    // soit on crée la ligne pour une adhésion prise directement sur HelloAsso.
    if (type === 'adhesion') {
      const aSheet = ss.getSheetByName('Adhesions');
      if (!aSheet) return { success: false, error: 'Onglet Adhesions introuvable' };
      const aRows = aSheet.getDataRange().getValues();
      var ech = new Date(); ech.setFullYear(ech.getFullYear() + 1);
      var echStr = ech.toISOString().split('T')[0];
      var montantEur = Number(d.amount || 0) / 100;
      var paymentId = String(d.id || (haOrder.id ? 'O' + haOrder.id : '') || Date.now());

      // 1) Adhésion déjà connue (le site l'a créée en attente) : on la confirme.
      if (resaId) {
        for (var iM = 1; iM < aRows.length; iM++) {
          if (String(aRows[iM][0]) !== String(resaId)) continue;
          aSheet.getRange(iM + 1, 2).setValue('CONFIRME');
          aSheet.getRange(iM + 1, 2).setBackground('#D4EDDA').setFontColor('#155724');
          aSheet.getRange(iM + 1, 13).setValue(echStr);
          aSheet.getRange(iM + 1, 15).setValue('PAYE');
          envoyerEmailSafe(CONFIG.EMAIL_ADMIN, '💳 Adhésion payée — ' + resaId,
            'Montant : ' + montantEur.toFixed(2) + ' EUR\n' +
            'Adhésion : ' + resaId + '\nValable jusqu au ' + echStr);
          return { success: true, ok: true };
        }
      }

      // 2) Idempotence : HelloAsso rejoue ses notifications.
      var idWebhook = 'HA-' + paymentId;
      for (var iD = 1; iD < aRows.length; iD++) {
        if (String(aRows[iD][0]) === idWebhook) return { success: true, ignore: 'deja enregistree' };
      }

      // 3) Adhésion prise directement sur HelloAsso : on la crée, réglée.
      var payer   = d.payer || {};
      var membre  = (haItems[0] && haItems[0].user) || {};
      var prenom  = String(payer.firstName || membre.firstName || '').trim();
      var nom     = String(payer.lastName  || membre.lastName  || '').trim();
      var emailP  = String(payer.email     || '').trim();
      var adresse = [payer.address, payer.zipCode, payer.city].filter(String).join(' ').trim();
      var libelle = String((haItems[0] && haItems[0].name) || haOrder.formName || 'Adhésion HelloAsso').trim();
      var dateStr = d.date ? String(d.date).split('T')[0] : new Date().toISOString().split('T')[0];
      aSheet.appendRow([idWebhook, 'CONFIRME', dateStr, libelle, montantEur, 'HelloAsso (carte)',
        prenom, nom, emailP, '', adresse,
        'Adhésion réglée sur HelloAsso — paiement ' + paymentId, echStr, '', 'PAYE']);
      aSheet.getRange(aSheet.getLastRow(), 2).setBackground('#D4EDDA').setFontColor('#155724');
      envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
        '🆕 Adhésion HelloAsso — ' + (prenom + ' ' + nom).trim(),
        'Nouvelle adhésion réglée directement sur HelloAsso :\n\n' +
        'Nom     : ' + prenom + ' ' + nom + '\n' +
        'Email   : ' + emailP + '\n' +
        'Montant : ' + montantEur.toFixed(2) + ' EUR\n' +
        'Type    : ' + libelle + '\n' +
        'Valable jusqu au : ' + echStr + '\n' +
        'Réf paiement HelloAsso : ' + paymentId + '\n\n' +
        'Elle apparait dans l\'admin, onglet Adhésions.');
      return { success: true, ok: true, cree: idWebhook };
    }

    const sheet = ss.getSheetByName('Reservations');
    if (!sheet) return { success: false, error: 'Onglet introuvable' };

    const rows = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === String(resaId)) {
        // Le montant encaissé doit couvrir le montant attendu (en centimes).
        // Un écart signale une manipulation du panier ou un bug de tarif :
        // on n'encaisse pas silencieusement, on alerte.
        var attenduCts = Math.round(Number(rows[i][15] || 0) * 100);
        var recuCts    = Math.round(Number(d.amount || 0));
        if (attenduCts > 0 && recuCts + 1 < attenduCts) {
          envoyerEmailSafe(CONFIG.EMAIL_ADMIN, '⚠️ Paiement insuffisant — ' + resaId,
            'Montant attendu : ' + (attenduCts / 100).toFixed(2) + ' EUR\n' +
            'Montant reçu    : ' + (recuCts / 100).toFixed(2) + ' EUR\n' +
            'Réservation     : ' + resaId + '\n\n' +
            'La réservation n\'a pas été confirmée automatiquement.');
          logErreur('haWebhook', new Error('Montant insuffisant sur ' + resaId +
            ' : ' + recuCts + ' < ' + attenduCts));
          return { success: true, ignore: 'montant insuffisant' };
        }
        // HelloAsso rejoue ses notifications : ne pas renvoyer les documents.
        if (String(rows[i][26]) === 'PAYE') return { success: true, ignore: 'deja traite' };
        sheet.getRange(i + 1, 27).setValue('PAYE');                    // paymentState
        sheet.getRange(i + 1, 28).setValue(d.paymentReceiptUrl || ''); // recu
        sheet.getRange(i + 1, 27).setBackground('#D4EDDA').setFontColor('#155724');
        // Le paiement vaut confirmation : le creneau est definitivement pris.
        sheet.getRange(i + 1, 19).setValue('CONFIRME');
        try {
          remplacerEvenementCalendrier(sheet, i + 1, rows[i][23], rows[i][7], rows[i][10], rows[i][13], rows[i][14],
            rows[i][1] + ' ' + rows[i][2], rows[i][0], rows[i][3], true);
        } catch (eCal) { logErreur('haWebhook/calendrier', eCal); }
        // Un seul e-mail au client : confirmation + facture acquittée +
        // convention + règlement intérieur. Le message simple ci-dessous ne
        // part que si la fabrication des documents échoue.
        var docsEnvoyes = false;
        try { docsEnvoyes = envoyerDocumentsReservation(sheet, i + 1, {}); }
        catch (eDoc) { logErreur('haWebhook/documents', eDoc); }
        if (!docsEnvoyes) envoyerEmailSafe(rows[i][3], '✅ Paiement reçu — ' + rows[i][7] + ' — ' + formaterDate(dateISO(rows[i][10])),
          'Bonjour ' + (rows[i][1] || rows[i][2]) + ',\n\nVotre paiement est bien reçu, '
          + 'votre réservation est confirmée.\n\n'
          + '• Espace    : ' + rows[i][7] + '\n'
          + '• Date      : ' + formaterDate(dateISO(rows[i][10])) + '\n'
          + '• Horaire   : ' + formaterHeure(rows[i][13]) + ' → ' + formaterHeure(rows[i][14]) + '\n'
          + '• Référence : ' + rows[i][0] + '\n'
          + (d.paymentReceiptUrl ? '• Reçu      : ' + d.paymentReceiptUrl + '\n' : '')
          + '\nConditions générales : ' + CONFIG.URL_SITE + '/cgv.html\n'
          + '\nÀ bientôt !\n' + CONFIG.NOM_LIEU);
        envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
          '💳 Paiement recu — ' + resaId,
          'Montant : ' + (Number(d.amount || 0) / 100).toFixed(2) + ' EUR\n' +
          'Reservation : ' + resaId + '\n' +
          'Recu : ' + (d.paymentReceiptUrl || '—'));
        return { success: true, ok: true };
      }
    }
    return { success: true, ignore: 'reservation introuvable : ' + resaId };
  } catch (err) {
    logErreur('haWebhook', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// DOCUMENTS AUTOMATIQUES — facture, convention, règlement intérieur
// ============================================================
// Un seul e-mail au client, avec en pièces jointes (PDF) :
//   • la facture, si la réservation est payante (acquittée ou « à régler ») ;
//   • la convention de mise à disposition, toujours ;
//   • le règlement intérieur (fabriqué depuis la page du site).
// Il part tout seul : paiement HelloAsso reçu, réservation gratuite validée,
// réservation confirmée depuis l'admin. Copie cachée à l'adresse du Génie :
// la boîte mail sert d'archive, rien à ranger à la main.
// Colonnes ajoutées à l'onglet Reservations : 30 = n° de facture,
// 31 = date d'envoi des documents. Le numéro est attribué UNE fois, dans
// une suite continue par année (compteur dans les Propriétés du script).

function echapper(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function euros(n) { return (Number(n) || 0).toFixed(2).replace('.', ',') + ' €'; }

// Clé du lien « Régler ma réservation » : dérivée d'un secret du script, donc
// impossible à fabriquer pour la réservation de quelqu'un d'autre.
function cleLienPaiement(id) {
  var secret = PropertiesService.getScriptProperties().getProperty('HELLOASSO_WEBHOOK_SECRET');
  if (!secret || !id) return '';
  return hashSha256('payer|' + id + '|' + secret).slice(0, 32);
}

function lienPaiement(id) {
  var k = cleLienPaiement(id);
  return k ? CONFIG.URL_SITE + '/reservation.html?payer=' + encodeURIComponent(id) + '&k=' + k : '';
}

function resaDepuisLigne(row) {
  var p = plageLigne(row[11], row[13], row[14]);
  return {
    id: String(row[0] || ''), prenom: String(row[1] || ''), nom: String(row[2] || ''),
    email: String(row[3] || '').trim(), orga: String(row[5] || ''),
    espace: String(row[7] || row[6] || ''), date: dateISO(row[10]),
    hDeb: formaterHeure(row[13]), hFin: formaterHeure(row[14]),
    journeeEntiere: p[0] === 0 && p[1] === 1440,
    nbHeures: row[12], montant: Number(row[15]) || 0, options: String(row[17] || ''),
    participants: row[19] || '', objet: String(row[20] || ''),
    payState: String(row[26] || ''), recu: String(row[27] || ''),
    numeroFacture: String(row[29] || '')
  };
}

function horaireLisible(r) {
  return r.journeeEntiere ? 'journée' : (r.hDeb + ' → ' + r.hFin);
}

function assurerColonnesDocs(sheet) {
  var max = sheet.getMaxColumns();
  if (max < 31) sheet.insertColumnsAfter(max, 31 - max);
  var tetes = sheet.getRange(1, 30, 1, 2).getValues()[0];
  if (!tetes[0]) sheet.getRange(1, 30).setValue('numeroFacture');
  if (!tetes[1]) sheet.getRange(1, 31).setValue('documentsEnvoyesLe');
}

// Numéro de facture de la ligne : relu s'il existe, sinon attribué sous verrou.
function numeroFacture(sheet, ligne) {
  var deja = String(sheet.getRange(ligne, 30).getValue() || '');
  if (deja) return deja;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    deja = String(sheet.getRange(ligne, 30).getValue() || '');
    if (deja) return deja;
    var props = PropertiesService.getScriptProperties();
    var an = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy');
    var n = (parseInt(props.getProperty('FACTURE_SEQ_' + an), 10) || 0) + 1;
    props.setProperty('FACTURE_SEQ_' + an, String(n));
    var numero = CONFIG.FACTURE_PREFIXE + an + '-' + ('000' + n).slice(-4);
    sheet.getRange(ligne, 30).setValue(numero);
    return numero;
  } finally { lock.releaseLock(); }
}

function gabaritDocument(titre, reference, corps) {
  return '<html><head><meta charset="utf-8"><style>'
    + 'body{font-family:Arial,Helvetica,sans-serif;font-size:10.5pt;color:#1c1410;margin:26px}'
    + 'h1{font-size:19pt;margin:0}h2{font-size:11pt;color:#c4622d;margin:14px 0 3px}'
    + 'p{margin:4px 0;line-height:1.45}.gris{color:#8c7b6b;font-size:9pt}'
    + 'table{width:100%;border-collapse:collapse;margin:12px 0}'
    + 'td,th{padding:7px 9px;border-bottom:1px solid #e8dfd4;text-align:left;vertical-align:top}'
    + 'th{background:#fdf7ef;font-size:8.5pt;text-transform:uppercase;color:#8c7b6b}'
    + '.d{text-align:right;white-space:nowrap}.tot td{font-weight:bold;font-size:12.5pt;border-top:2px solid #c4622d}'
    + '.sansb td{border:0;padding:0 0 10px}.pied{margin-top:22px;padding-top:8px;border-top:1px solid #ddd5c8;font-size:8pt;color:#8c7b6b;text-align:center}'
    + '</style></head><body>'
    + '<table class="sansb"><tr><td><h1>Génie <span style="color:#c4622d">Montauban</span></h1>'
    + '<div class="gris">Tiers-lieu associatif</div></td>'
    + '<td class="d"><strong style="font-size:14pt">' + echapper(titre) + '</strong><br>'
    + '<span class="gris">' + echapper(reference) + '</span></td></tr></table>'
    + corps
    + '<div class="pied">' + echapper(CONFIG.RAISON_SOCIALE) + ' — ' + echapper(CONFIG.ADRESSE)
    + (CONFIG.SIRET ? ' — SIRET ' + echapper(CONFIG.SIRET) : '')
    + (CONFIG.RNA ? ' — RNA ' + echapper(CONFIG.RNA) : '')
    + '<br>' + echapper(CONFIG.EMAIL_CONTACT) + ' — ' + echapper(CONFIG.TEL) + ' — ' + echapper(CONFIG.URL_SITE.replace('https://', ''))
    + '</div></body></html>';
}

function blocParties(r) {
  var client = (r.orga ? '<strong>' + echapper(r.orga) + '</strong><br>' : '')
    + echapper((r.prenom + ' ' + r.nom).trim()) + '<br>' + echapper(r.email);
  return '<table class="sansb"><tr><td style="width:50%"><span class="gris">ÉMETTEUR</span><br><strong>'
    + echapper(CONFIG.RAISON_SOCIALE) + '</strong><br>' + echapper(CONFIG.ADRESSE)
    + (CONFIG.SIRET ? '<br>SIRET ' + echapper(CONFIG.SIRET) : '')
    + '</td><td><span class="gris">CLIENT</span><br>' + client + '</td></tr></table>';
}

function factureHtml(r, numero, paye) {
  var aujourdhui = formaterDate(Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd'));
  var designation = 'Mise à disposition de l\'espace « ' + echapper(r.espace) + ' »<br>'
    + '<span class="gris">Le ' + echapper(formaterDate(r.date)) + ', ' + echapper(horaireLisible(r))
    + (r.options ? ' — options : ' + echapper(r.options) : '')
    + ' — réservation ' + echapper(r.id) + '</span>';
  var reglement = paye
    ? '<p><strong>Facture acquittée</strong>' + (r.recu ? ' — réglée en ligne par carte bancaire (HelloAsso)' : '') + '.</p>'
    : '<p><strong>À régler à réception</strong>, en ligne (lien dans l\'e-mail), par virement ou sur place.</p>'
      + '<p class="gris">Clients professionnels : tout retard de paiement entraîne des pénalités au taux de '
      + 'trois fois le taux d\'intérêt légal et une indemnité forfaitaire de recouvrement de 40 €.</p>';
  return gabaritDocument('FACTURE', 'N° ' + numero + ' — ' + aujourdhui,
    blocParties(r)
    + '<table><tr><th>Désignation</th><th class="d">Montant</th></tr>'
    + '<tr><td>' + designation + '</td><td class="d">' + euros(r.montant) + '</td></tr>'
    + '<tr class="tot"><td>Total net à payer</td><td class="d">' + euros(r.montant) + '</td></tr></table>'
    + '<p class="gris">' + echapper(CONFIG.MENTION_TVA) + '</p>' + reglement);
}

function conventionHtml(r) {
  var aujourdhui = formaterDate(Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd'));
  var utilisateur = (r.orga ? echapper(r.orga) + ', représenté(e) par ' : '')
    + echapper((r.prenom + ' ' + r.nom).trim());
  var art = function (titre, texte) { return '<h2>' + titre + '</h2><p>' + texte + '</p>'; };
  return gabaritDocument('CONVENTION', 'Mise à disposition — ' + r.id,
    '<p><strong>Entre</strong> ' + echapper(CONFIG.RAISON_SOCIALE) + ', ' + echapper(CONFIG.ADRESSE)
    + (CONFIG.REPRESENTANT ? ', représentée par ' + echapper(CONFIG.REPRESENTANT) : '')
    + ', ci-après « Génie »,</p>'
    + '<p><strong>et</strong> ' + utilisateur + ' (' + echapper(r.email) + '), ci-après « l\'Utilisateur ».</p>'
    + art('Article 1 — Objet',
        'Génie met à la disposition de l\'Utilisateur l\'espace désigné ci-dessous, à titre ponctuel '
        + 'et précaire. La présente convention ne constitue pas un bail.')
    + '<table><tr><th>Espace</th><th>Date</th><th>Horaire</th><th>Participants</th><th class="d">Participation</th></tr>'
    + '<tr><td>' + echapper(r.espace) + '</td><td>' + echapper(formaterDate(r.date)) + '</td><td>'
    + echapper(horaireLisible(r)) + '</td><td>' + echapper(r.participants || '—') + '</td><td class="d">'
    + (r.montant > 0 ? euros(r.montant) : 'Gratuit') + '</td></tr></table>'
    + (r.objet ? '<p class="gris">Objet déclaré : ' + echapper(r.objet) + '</p>' : '')
    + art('Article 2 — Usage des lieux',
        'L\'Utilisateur occupe l\'espace pour l\'objet déclaré, dans la limite de sa capacité d\'accueil '
        + 'et des horaires réservés (installation et rangement compris). Il ne peut ni le céder ni le sous-louer.')
    + art('Article 3 — État des lieux et matériel',
        'L\'espace est remis propre et en état de fonctionnement. L\'Utilisateur le restitue rangé et dans '
        + 'le même état, signale sans délai tout dysfonctionnement et répond des dégradations causées par '
        + 'lui-même ou ses invités, facturées au coût de remise en état.')
    + art('Article 4 — Responsabilité et assurance',
        'L\'Utilisateur est responsable des personnes qu\'il accueille et déclare être couvert par une '
        + 'assurance responsabilité civile. Génie n\'est pas responsable des pertes ou vols d\'effets personnels.')
    + art('Article 5 — Sécurité et règlement intérieur',
        'L\'Utilisateur respecte et fait respecter les consignes de sécurité, les règles d\'accès et le '
        + 'règlement intérieur de Génie, joint à l\'envoi et consultable sur '
        + echapper(CONFIG.URL_SITE) + '/reglement-interieur-genie.html.')
    + art('Article 6 — Conditions financières et annulation',
        (r.montant > 0
          ? 'La participation indiquée ci-dessus fait l\'objet d\'une facture. '
          : 'La mise à disposition est consentie à titre gratuit. ')
        + 'Annulation plus de 7 jours avant : remboursement intégral ; entre 3 et 7 jours : 50 % ; '
        + 'moins de 72 heures : aucun remboursement, sauf force majeure justifiée. Les conditions générales '
        + 'de vente (' + echapper(CONFIG.URL_SITE) + '/cgv.html) complètent la présente convention.')
    + art('Article 7 — Acceptation',
        'La validation de la réservation, son règlement ou, à défaut, l\'entrée dans les lieux vaut '
        + 'acceptation sans réserve de la présente convention, des conditions générales de vente et du '
        + 'règlement intérieur.')
    + '<p style="margin-top:14px">Établie à Montauban le ' + aujourdhui + ', par voie électronique — réservation '
    + echapper(r.id) + '.</p>');
}

function pdfDepuisHtml(html, nom) {
  return Utilities.newBlob(html, 'text/html', nom + '.html').getAs('application/pdf').setName(nom + '.pdf');
}

// Règlement intérieur en PDF, fabriqué depuis la page du site (une seule
// source à tenir à jour). null si la page est illisible : l'e-mail donne
// alors simplement le lien.
function reglementInterieurPdf() {
  try {
    var rep = UrlFetchApp.fetch(CONFIG.URL_SITE + '/reglement-interieur-genie.html', { muteHttpExceptions: true });
    if (rep.getResponseCode() !== 200) return null;
    var page = rep.getContentText('UTF-8');
    var a = page.indexOf('<!-- /g:header -->'), b = page.indexOf('<!-- g:footer -->');
    if (a === -1 || b <= a) return null;
    var contenu = page.slice(a + 18, b)
      .replace(/<(script|style|svg|nav|button)[\s\S]*?<\/\1>/gi, '')
      .replace(/<img[^>]*>/gi, '');
    if (contenu.replace(/<[^>]+>/g, '').trim().length < 200) return null;
    return pdfDepuisHtml(gabaritDocument('RÈGLEMENT INTÉRIEUR', 'Génie Montauban', contenu),
      'Reglement-interieur-Genie');
  } catch (e) { logErreur('reglementInterieurPdf', e); return null; }
}

// Fabrique les documents de la ligne et les envoie au client. true si parti.
//   opts.modifiee : la réservation était déjà confirmée (changement de créneau).
function envoyerDocumentsReservation(sheet, ligne, opts) {
  opts = opts || {};
  assurerColonnesDocs(sheet);
  var brute = sheet.getRange(ligne, 1, 1, 31).getValues()[0];
  var r = resaDepuisLigne(brute);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(r.email)) return false;
  var paye = r.payState === 'PAYE';
  var pieces = [], liste = [];
  if (r.montant > 0) {
    var numero = numeroFacture(sheet, ligne);
    pieces.push(pdfDepuisHtml(factureHtml(r, numero, paye), 'Facture-' + numero));
    liste.push('la facture ' + numero + (paye ? ' (acquittée)' : ''));
  }
  pieces.push(pdfDepuisHtml(conventionHtml(r), 'Convention-' + r.id));
  liste.push('la convention de mise à disposition');
  var ri = reglementInterieurPdf();
  if (ri) { pieces.push(ri); liste.push('le règlement intérieur'); }

  var aRegler = r.montant > 0 && !paye;
  var lien = aRegler ? lienPaiement(r.id) : '';
  // Code porte personnel (apps-script-switchbot.gs) pour toute réservation
  // CONFIRMÉE. Le site ne confirme qu'au paiement ; une réservation confirmée
  // sans paiement l'a été par l'équipe (téléphone, virement, locataire…).
  var acces = '';
  if (String(brute[18]) === 'CONFIRME' && typeof sbTexteAcces === 'function') {
    try { acces = sbTexteAcces(brute); } catch (eSb) { logErreur('envoyerDocuments/switchbot', eSb); }
  }
  var accroche = opts.modifiee ? 'Votre réservation a été modifiée. Voici le créneau à jour.'
    : paye ? 'Votre paiement est bien reçu : votre réservation est confirmée.'
    : 'Votre réservation est confirmée.';
  var corps = 'Bonjour ' + (r.prenom || r.nom) + ',\n\n' + accroche + '\n\n'
    + '• Espace    : ' + r.espace + '\n'
    + '• Date      : ' + formaterDate(r.date) + '\n'
    + '• Horaire   : ' + horaireLisible(r) + '\n'
    + '• Référence : ' + r.id + '\n'
    + '• Montant   : ' + (r.montant > 0 ? euros(r.montant) + (paye ? ' (réglé)' : ' (à régler)') : 'gratuit') + '\n'
    + (aRegler ? (lien
        ? '\n💳 Régler en ligne (paiement sécurisé HelloAsso, sans frais) :\n' + lien + '\n'
        : '\nRèglement sur place ou par virement — nous revenons vers vous.\n') : '')
    + acces
    + '\nEn pièces jointes : ' + liste.join(', ') + '.\n'
    + (ri ? '' : 'Règlement intérieur : ' + CONFIG.URL_SITE + '/reglement-interieur-genie.html\n')
    + 'Conditions générales : ' + CONFIG.URL_SITE + '/cgv.html\n'
    + (paye && r.recu ? 'Reçu HelloAsso : ' + r.recu + '\n' : '')
    + '\nUne question ? ' + CONFIG.TEL + ' · ' + CONFIG.EMAIL_CONTACT
    + '\n\nÀ bientôt !\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE;
  var sujet = (opts.modifiee ? '✏️ Réservation modifiée — ' : '✅ Réservation confirmée — ')
    + r.espace + ' — ' + formaterDate(r.date);
  var parti = envoyerEmailSafe(r.email, sujet, corps,
    { attachments: pieces, bcc: CONFIG.EMAIL_ADMIN, name: CONFIG.NOM_LIEU });
  if (parti) sheet.getRange(ligne, 31).setValue(new Date().toISOString());
  return parti;
}

// Admin — bouton « Documents » : (r)envoie facture + convention au client.
// Renvoie au client UNIQUEMENT ses codes d'accès (ni facture ni lien de paiement).
// Réservations confirmées et pas encore terminées. Le code personnel existant
// est réutilisé : le renvoi n'en crée pas un second.
function adminRenvoyerCodes(data, qui) {
  try {
    const rows = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Reservations').getDataRange().getValues();
    const row = rows.slice(1).filter(function(r) { return String(r[0]) === String(data.id); })[0];
    if (!row) return { success: false, error: 'ID non trouvé : ' + data.id };
    if (String(row[18]) !== 'CONFIRME') return { success: false, error: 'La réservation doit être confirmée.' };
    const email = String(row[3] || '').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { success: false, error: 'Adresse e-mail du client absente ou invalide.' };
    const fen = sbFenetre(row);
    if (!fen || fen[1].getTime() < Date.now()) return { success: false, error: 'Ce créneau est terminé.' };

    var acces = '';
    if (sbActif()) acces = sbTexteAcces(row);
    else {
      const p = PropertiesService.getScriptProperties();
      const rue = p.getProperty('ESCALE_CODE_PORTE_RUE'), inte = p.getProperty('ESCALE_CODE_PORTE_INT');
      if (rue && inte) acces = '\n🔑 ACCÈS :\n   – Porte de rue     : ' + rue + '\n   – Porte intérieure : ' + inte + '\n';
    }
    if (!acces) return { success: false, error: 'Code indisponible (boîtier SwitchBot hors ligne ?). Rien n\'a été envoyé.' };

    const date = formaterDate(dateISO(row[10]));
    const envoye = envoyerEmailSafe(email, '🔑 Vos codes d\'accès au Génie — ' + date,
      'Bonjour ' + (row[1] || row[2] || '') + ',\n\nVoici à nouveau vos accès pour votre réservation du ' + date
      + ' (' + row[7] + ').\n' + acces + '\nUne question : ' + CONFIG.TEL + '\n\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE,
      { name: CONFIG.NOM_LIEU });
    if (!envoye) return { success: false, error: 'E-mail non parti. Réessayez plus tard.' };
    journaliser(qui, 'Codes renvoyés', data.id, email);
    return { success: true, ok: true };
  } catch (err) {
    logErreur('adminRenvoyerCodes', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

function adminEnvoyerDocuments(data) {
  try {
    const sheet = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Reservations');
    const ids = sheet.getRange(1, 1, sheet.getLastRow(), 1).getValues();
    for (let i = 1; i < ids.length; i++) {
      if (String(ids[i][0]) !== String(data.id)) continue;
      return envoyerDocumentsReservation(sheet, i + 1, {})
        ? { success: true, ok: true }
        : { success: false, error: 'Envoi impossible : adresse e-mail du client absente ou invalide.' };
    }
    return { success: false, error: 'ID non trouvé : ' + data.id };
  } catch (err) {
    logErreur('adminEnvoyerDocuments', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// CRENEAUX IMPAYES — liberation automatique
// ============================================================
// Une reservation EN_ATTENTE bloque le creneau (la detection de conflit
// la compte). Sans expiration, un panier abandonne gelerait le planning.
// A declencher toutes les 10 min : voir installerDeclencheurs().
const DELAI_PAIEMENT_MIN = 30;
// Demande acceptée par l'équipe (accord avant paiement) : délai pour régler.
const DELAI_ACCORD_H = 48;

// Échéance de paiement d'une demande acceptée : 48 h après l'accord
// (updatedAt, col 23), ramenée au matin du jour réservé si c'est plus tôt,
// mais jamais moins de 2 h après l'accord.
function echeanceAccord(row) {
  var t0 = new Date(row[22]).getTime() || new Date(row[21]).getTime() || Date.now();
  var fin = t0 + DELAI_ACCORD_H * 3600000;
  var jour = new Date(dateISO(row[10]) + 'T00:00:00').getTime();
  if (jour && jour < fin) fin = jour;
  return Math.max(fin, t0 + 2 * 3600000);
}

// Accord de l'équipe sur une demande payante : la réservation reste
// EN_ATTENTE (créneau tenu, agenda ⏳), état VALIDE_A_PAYER, et le client
// reçoit le lien « Régler ma réservation » avec l'échéance. Pas de code
// porte ni de convention à ce stade : ils partent au paiement (haWebhook).
function accepterAvantPaiement(sheet, ligne, email) {
  var now = new Date().toISOString();
  sheet.getRange(ligne, 19).setValue('EN_ATTENTE').setBackground('#FFF3CD').setFontColor('#856404');
  sheet.getRange(ligne, 23).setValue(now);
  sheet.getRange(ligne, 27).setValue('VALIDE_A_PAYER');
  SpreadsheetApp.flush();
  var r = sheet.getRange(ligne, 1, 1, 27).getValues()[0];
  var ech = new Date(echeanceAccord(r));
  var echTxt = Utilities.formatDate(ech, Session.getScriptTimeZone(), "dd/MM/yyyy 'à' HH'h'mm");
  if (!email) return;
  var lien = lienPaiement(r[0]);
  envoyerEmailSafe(email,
    'Demande acceptée, paiement à effectuer avant le ' + echTxt + ' — ' + (r[7] || r[6]),
    'Bonjour ' + (r[1] || r[2]) + ',\n\nBonne nouvelle : votre demande de réservation est acceptée.\n\n'
    + '• Espace    : ' + (r[7] || r[6]) + '\n'
    + '• Date      : ' + formaterDate(dateISO(r[10])) + '\n'
    + '• Horaire   : ' + formaterHeure(r[13]) + ' → ' + formaterHeure(r[14]) + '\n'
    + '• Référence : ' + r[0] + '\n'
    + '• Montant   : ' + euros(r[15]) + '\n\n'
    + 'Pour la confirmer, merci de régler avant le ' + echTxt + '.\n'
    + (lien ? '💳 Régler en ligne (HelloAsso, sans frais) :\n' + lien + '\n\n'
            : 'Le lien de paiement en ligne n\'a pas pu être généré : appelez-nous au ' + CONFIG.TEL + '.\n\n')
    + 'Dès le paiement reçu, vous recevez automatiquement la confirmation, la facture, '
    + 'la convention de mise à disposition et votre code d\'accès.\n'
    + 'Sans règlement à cette date, le créneau sera remis à disposition.\n\n'
    + 'Une question ? ' + CONFIG.TEL + '\n\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE,
    { name: CONFIG.NOM_LIEU, replyTo: CONFIG.EMAIL_CONTACT });
}

function libererCreneauxExpires() {
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Reservations');
    if (!sheet || sheet.getLastRow() < 2) return { success: true, liberes: 0 };

    const rows  = sheet.getDataRange().getValues();
    const limite = Date.now() - DELAI_PAIEMENT_MIN * 60 * 1000;
    let n = 0;

    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][18]) !== 'EN_ATTENTE') continue;
      const etat = String(rows[i][26]);
      if (etat === 'VALIDE_A_PAYER') {
        // Demande acceptée : libérée à son échéance (voir echeanceAccord).
        if (Date.now() < echeanceAccord(rows[i])) continue;
      } else {
        if (etat !== 'EN_ATTENTE_PAIEMENT') continue;  // jamais parti en paiement
        // Le délai court depuis la création, ou depuis la dernière relance
        // du paiement (updatedAt) si elle est plus récente.
        const t0 = Math.max(new Date(rows[i][21]).getTime() || 0, new Date(rows[i][22]).getTime() || 0);
        if (!t0 || t0 > limite) continue;
      }

      sheet.getRange(i + 1, 19).setValue('ANNULE');
      sheet.getRange(i + 1, 19).setBackground('#F8D7DA').setFontColor('#721C24');
      sheet.getRange(i + 1, 27).setValue('EXPIRE');
      // Sans ça, l'événement « ⏳ » restait dans l'agenda alors que le
      // créneau était libre : on croyait la salle prise.
      if (rows[i][23]) {
        try {
          const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
          const ev  = cal && cal.getEventById(String(rows[i][23]));
          if (ev) ev.deleteEvent();
          sheet.getRange(i + 1, 24).setValue('');
        } catch (eCal) { Logger.log('Suppression événement expiré impossible : ' + eCal.message); }
      }
      if (rows[i][3]) envoyerEmailSafe(rows[i][3],
        'Créneau libéré — ' + (rows[i][7] || rows[i][6]) + ' le ' + formaterDate(dateISO(rows[i][10])),
        'Bonjour ' + (rows[i][1] || '') + ',\n\nNous n\'avons pas reçu le paiement de votre réservation '
        + rows[i][0] + ' : le créneau a été libéré.\n\nIl suffit de refaire une demande sur '
        + CONFIG.URL_SITE + '/reservation.html\nUne question ? ' + CONFIG.TEL + '\n\n' + CONFIG.NOM_LIEU);
      n++;
    }
    if (n) {
      donneesModifiees();
      logErreur('libererCreneauxExpires', new Error(n + ' creneau(x) libere(s)'));
    }
    return { success: true, liberes: n };
  } catch (err) {
    logErreur('libererCreneauxExpires', err);
    return { success: false, error: err.message };
  }
}

// A lancer UNE FOIS depuis l'editeur Apps Script pour poser le declencheur.
function installerDeclencheurs() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'libererCreneauxExpires') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('libererCreneauxExpires').timeBased().everyMinutes(10).create();
  return 'Declencheur installe : liberation des creneaux impayes toutes les 10 min.';
}

// params.fresh = '1' (bouton « Actualiser ») : relit le classeur sans cache.
function adminGetAll(params) {
  if (params && params.fresh) donneesModifiees();
  return enCache_('getAll', adminGetAllSansCache_);
}

function adminGetAllSansCache_() {
  try {
    const ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    let resSheet = ss.getSheetByName('Reservations');
    if (!resSheet) {
      resSheet = ss.insertSheet('Reservations');
      resSheet.appendRow(['id','prenom','nom','email','tel','orga','espace','nomEspace',
        'usage','profil','date','typeDuree','nbHeures','heureDebut','heureFin',
        'montant','montantBase','options','statut','participants','objet',
        'createdAt','updatedAt','calendarEventId',
        'checkoutIntentId','paymentUrl','paymentState','paymentReceiptUrl']);
    }
    const resRows = resSheet.getDataRange().getValues();

    // Mapping statut dans les deux sens (compatibilité ancien + nouveau)
    const statutMap = {
      'EN_ATTENTE':'pending', 'CONFIRME':'confirmed',
      'ANNULE':'cancelled',   'TERMINE':'completed',
      'pending':'pending',    'confirmed':'confirmed',
      'cancelled':'cancelled','completed':'completed',
      'brouillon':'pending'
    };

    const reservations = resRows.slice(1).map(function(r) {
      // Schéma de Reservations (24 col et plus). L'ancien schéma à 19 colonnes
      // (statut en col 1) n'est plus utilisé : 0 ligne sur 184 au 04/12/2026.
      var id, prenom, nom, email, tel, orga, espace, nomEspace, usage, profil,
          date, typeDuree, nbH, heureDebut, heureFin, montant, options,
          statut, participants, objet, createdAt, calEventId,
          paiement, paiementUrl;

      // Lecture des colonnes
      id          = String(r[0]);
      prenom      = String(r[1]  || '');
      nom         = String(r[2]  || '');
      email       = String(r[3]  || '');
      tel         = String(r[4]  || '');
      orga        = String(r[5]  || '');
      espace      = String(r[6]  || '');
      nomEspace   = String(r[7]  || r[6] || '');
      usage       = String(r[8]  || 'reunion');
      profil      = String(r[9]  || 'locataire');
      date        = dateISO(r[10]);
      typeDuree   = String(r[11] || 'heure');
      nbH         = parseFloat(r[12]) || 1;
      heureDebut  = formaterHeure(r[13]);
      heureFin    = formaterHeure(r[14]);
      montant     = String(r[15] || 0);
      options     = String(r[17] || '');
      statut      = statutMap[String(r[18])] || 'pending';
      participants= String(r[19] || 1);
      objet       = String(r[20] || '');
      createdAt   = String(r[21] || '');
      calEventId  = String(r[23] || '');
      paiement    = String(r[26] || '');
      paiementUrl = String(r[25] || '');

      // Normaliser typeDuree si c'est un chiffre
      if (!typeDuree || !isNaN(parseFloat(typeDuree))) {
        if      (nbH >= 7) typeDuree = 'journee';
        else if (nbH >= 3) typeDuree = 'demi';
        else               typeDuree = 'heure';
      }

      // Clé espace normalisée (dernier mot sans accents, pour correspondre aux
      // clés admin.html : 'Antoine Bourdelle' -> 'bourdelle').
      // col6 (espace) porte le nom réel de la salle et prime. col7 (nomEspace)
      // a longtemps reçu le TYPE ('salle'/'nomade') au lieu du nom : on ne s'en
      // sert qu'en secours, et jamais si c'est un simple mot de type — sinon
      // toutes les réservations publiques s'affichaient « salle ».
      var _srcEspace = String(espace || '').trim();
      if (!_srcEspace || /^(salle|nomade|reunion|bureau)$/i.test(_srcEspace)) {
        var _altEspace = String(nomEspace || '').trim();
        if (_altEspace && !/^(salle|nomade|reunion|bureau)$/i.test(_altEspace))
          _srcEspace = _altEspace;
      }
      const espaceKey = _srcEspace
        .normalize('NFD').replace(/[̀-ͯ]/g, '')
        .toLowerCase().trim().split(/\s+/).pop() || '';

      return {
        id, prenom, nom, email, tel, orga,
        espace     : espaceKey,
        nomEspace,
        usage, profil, date,
        typeDuree,
        nbHeures   : String(nbH),
        heureDebut, heureFin,
        montant,
        montantBase: montant,
        options,
        statut,
        participants,
        objet,
        createdAt,
        calEventId,
        paiement,
        paiementUrl
      };
    }).reverse();

    // ── Adhésions ─────────────────────────────────────────────────────
    // Onglet écrit par creerAdhesion() :
    // ID | Statut | Date | Type | Montant | Paiement | Prénom | Nom |
    // Email | Tél | Adresse | Notes
    // Sans cette lecture, les demandes d'adhésion arrivaient bien dans le
    // Sheet et par email, mais restaient invisibles dans l'admin.
    var adhesions = [];
    const adhSheet = ss.getSheetByName('Adhesions');
    if (adhSheet && adhSheet.getLastRow() > 1) {
      adhesions = adhSheet.getDataRange().getValues().slice(1)
        .filter(function(a) { return a[0]; })
        .map(function(a) {
          return {
            id           : String(a[0]),
            statut       : statutMap[String(a[1])] || 'pending',
            date         : String(a[2]  || ''),
            type         : String(a[3]  || ''),
            montant      : String(a[4]  || 0),
            modePaiement : String(a[5]  || ''),
            prenom       : String(a[6]  || ''),
            nom          : String(a[7]  || ''),
            email        : String(a[8]  || ''),
            tel          : String(a[9]  || ''),
            adresse      : String(a[10] || ''),
            notes        : String(a[11] || ''),
            echeance     : String(a[12] || '')
          };
        }).reverse();
    }

    const cfg = lireConfig(ss);
    // Page « Statistiques » de l'admin (une panne ici ne bloque pas l'admin)
    var stats = null;
    try { stats = statistiquesGenie_({ reservations: reservations, adhesions: adhesions }, lireVisitesSite_(ss)); }
    catch (eStats) { logErreur('statistiquesGenie_', eStats); }
    // L'URL du classeur n'est plus écrite en dur dans admin.html (page servie
    // publiquement) : elle ne descend qu'avec une session admin valide.
    return { success: true, reservations: reservations, adhesions: adhesions, config: cfg, stats: stats,
             sheetUrl: 'https://docs.google.com/spreadsheets/d/' + CONFIG.SPREADSHEET_ID + '/edit' };
  } catch (err) {
    logErreur('adminGetAll', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// ADMIN — ADD RESA
// CORRECTION v4.3 : bon ordre de colonnes + email notification
// ============================================================
function adminAddResa(resa, qui) {
  if (!resa) return { success: false, error: 'Données manquantes' };
  var refusWE = refusSiWeekend(resa.espace || resa.nomEspace, resa.date);
  if (refusWE && resa.statut !== 'cancelled') return { success: false, error: refusWE.message };
  var errPrix = controlerPrixAccueil(resa, resa.montantBase || resa.montant || 0, qui);
  if (errPrix) return errPrix;
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Reservations');
    if (!sheet) return { success: false, error: 'Onglet Reservations introuvable' };
    const statutMap = { pending:'EN_ATTENTE', confirmed:'CONFIRME', cancelled:'ANNULE', completed:'TERMINE' };
    const now = new Date().toISOString();

    // Verrou + contrôle de conflit : même garde-fou que le formulaire public.
    const lock = LockService.getScriptLock();
    try { lock.waitLock(20000); }
    catch (eLock) { return { success: false, error: 'Serveur occupé, merci de réessayer.' }; }
    let ligne;
    try {
    const refus = refusSiCreneauPris(sheet.getDataRange().getValues(), resa);
    if (refus) return refus;
    if (resa.forcer) journaliser(qui, 'Créneau forcé', resa.id, (resa.nomEspace||resa.espace||'') + ' ' + (resa.date||''));

    // Écriture dans le nouveau schéma (24 colonnes)
    sheet.appendRow([
      resa.id          || ('RSV-' + Date.now()),
      resa.prenom      || '',
      resa.nom         || '',
      resa.email       || '',
      resa.tel         || '',
      resa.orga        || '',
      resa.espace      || '',
      resa.nomEspace   || resa.espace || '',
      resa.usage       || 'reunion',
      resa.profil      || 'locataire',
      resa.date        || '',
      resa.typeDuree   || 'heure',
      resa.nbHeures    || '1',
      resa.heureDebut  || '',
      resa.heureFin    || '',
      resa.montant     || 0,
      resa.montantBase || resa.montant || 0,
      resa.options     || '',
      statutMap[resa.statut] || 'EN_ATTENTE',
      resa.participants || 1,
      resa.objet       || '',
      resa.createdAt   || now,
      now,
      ''  // calendarEventId
    ]);
    ligne = sheet.getLastRow();
    } finally { lock.releaseLock(); }

    journaliser(qui, 'Réservation créée', resa.id, (resa.nomEspace||resa.espace||'') + ' ' + (resa.date||'') + ' · ' + (resa.montant||0) + ' €' + (resa.motifPrix ? ' (' + resa.motifPrix + ')' : ''));

    // Email client + admin. Une réservation créée directement « confirmée »
    // reçoit à la place l'e-mail complet avec documents (plus bas).
    if (resa.email && !resa.sansEmail && resa.statut !== 'confirmed') {
      const dl = resa.typeDuree === 'heure'
        ? (resa.nbHeures + 'h (' + formaterHeure(resa.heureDebut) + '→' + formaterHeure(resa.heureFin) + ')')
        : ({demi:'½ journée',journee:'Journée',semaine:'Semaine',mois:'Mois'}[resa.typeDuree] || resa.typeDuree);
      const montantStr = (parseFloat(resa.montant)||0) === 0 ? 'Gratuit' : resa.montant + ' €';
      envoyerEmailSafe(resa.email,
        '⏳ Réservation reçue — ' + (resa.nomEspace||resa.espace) + ' — Génie Montauban',
        'Bonjour ' + (resa.prenom||resa.nom||'') + ',\n\n'
        + 'Votre demande a bien été enregistrée.\n\n'
        + '📋 Référence : ' + (resa.id||'') + '\n'
        + '📍 Espace    : ' + (resa.nomEspace||resa.espace||'') + '\n'
        + '📅 Date      : ' + formaterDate(dateISO(resa.date)) + '\n'
        + '⏰ Durée     : ' + dl + '\n'
        + '💰 Montant   : ' + montantStr + '\n'
        + (resa.options ? '➕ Options  : ' + resa.options + '\n' : '')
        + "\nL'équipe Génie vous confirme sous 24h ouvrées.\n"
        + '📞 ' + CONFIG.TEL + '\n\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE);
      envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
        '🔔 Réservation ' + (resa.id||'') + ' — ' + (resa.nomEspace||resa.espace||'') + ' — ' + (resa.prenom||'') + ' ' + (resa.nom||''),
        'Réf    : ' + (resa.id||'') + '\nEspace : ' + (resa.nomEspace||resa.espace||'')
        + '\nDate   : ' + formaterDate(dateISO(resa.date)) + ' ' + formaterHeure(resa.heureDebut) + '→' + formaterHeure(resa.heureFin)
        + '\nClient : ' + (resa.prenom||'') + ' ' + (resa.nom||'')
        + '\nEmail  : ' + (resa.email||'')
        + '\nMontant: ' + (resa.montant||0) + ' €'
        + (resa.orga  ? '\nOrg.   : ' + resa.orga  : '')
        + (resa.objet ? '\nObjet  : ' + resa.objet : '')
        + '\n\n👉 ' + CONFIG.URL_SITE + '/admin.html');
    }

    if (resa.statut === 'confirmed') {
      remplacerEvenementCalendrier(sheet, ligne, '',
        resa.nomEspace||resa.espace, resa.date, resa.heureDebut, resa.heureFin,
        (resa.prenom||'') + ' ' + (resa.nom||''), resa.id, resa.email, true);
      if (resa.email && !resa.sansEmail) {
        try { envoyerDocumentsReservation(sheet, ligne, {}); }
        catch (eDoc) { logErreur('adminAddResa/documents', eDoc); }
      }
    }

    return { success: true, ok: true, id: resa.id };
  } catch (err) {
    logErreur('adminAddResa', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// ADMIN — UPDATE RESA
// CORRECTION v4.3 : bon ordre de colonnes (24 colonnes)
// ============================================================
function adminUpdateResa(resa, qui) {
  if (!resa) return { success: false, error: 'Données manquantes' };
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Reservations');
    if (!sheet) return { success: false, error: 'Onglet Reservations introuvable' };
    const rows  = sheet.getDataRange().getValues();
    const statutMap = { pending:'EN_ATTENTE', confirmed:'CONFIRME', cancelled:'ANNULE', completed:'TERMINE' };
    const now   = new Date().toISOString();

    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === String(resa.id)) {
        let newStatut = statutMap[resa.statut] || 'EN_ATTENTE';
        // Accord avant paiement (déc. 2026) : « Confirmer » sur une demande
        // payante, ni réglée ni déjà acceptée, ne confirme PAS. Elle reste
        // EN_ATTENTE, le client reçoit le lien de paiement avec une échéance,
        // et c'est le paiement HelloAsso qui confirme (code porte, facture,
        // convention). Second clic sur « Confirmer » (état VALIDE_A_PAYER) =
        // réglé autrement (virement, chèque, espèces) : confirmation normale.
        const accordSeul = newStatut === 'CONFIRME' && String(rows[i][18]) === 'EN_ATTENTE'
          && (Number(resa.montant) || 0) > 0 && !/^(PAYE|VALIDE_A_PAYER)$/.test(String(rows[i][26]));
        if (accordSeul) newStatut = 'EN_ATTENTE';
        // Second « Confirmer » : l'admin doit dire que c'est réglé hors ligne.
        // La réservation passe alors à PAYE : plus de lien de paiement envoyé.
        const horsLigne = newStatut === 'CONFIRME' && String(rows[i][18]) === 'EN_ATTENTE'
          && (Number(resa.montant) || 0) > 0 && String(rows[i][26]) === 'VALIDE_A_PAYER';
        if (horsLigne && !resa.regleHorsLigne)
          return { success: false, error: 'Règlement à confirmer : cette demande attend encore son paiement en ligne.' };
        const errPrix = controlerPrixAccueil(resa, rows[i][15], qui);
        if (errPrix) return errPrix;
        if (newStatut !== 'ANNULE') {
          const refusWE = refusSiWeekend(resa.espace || resa.nomEspace, resa.date);
          if (refusWE) return { success: false, error: refusWE.message };
          const refus = refusSiCreneauPris(rows, resa);
          if (refus) return refus;
          if (resa.forcer) journaliser(qui, 'Créneau forcé', resa.id, (resa.nomEspace||resa.espace||'') + ' ' + (resa.date||''));
        }
        const avant = { montant: Number(rows[i][15]) || 0, date: rows[i][10], statut: String(rows[i][18]) };
        const pAvant = plageLigne(rows[i][11], rows[i][13], rows[i][14]);
        const pApres = plageLigne(resa.typeDuree, resa.heureDebut, resa.heureFin);
        const creneauChange = dateISO(avant.date) !== dateISO(resa.date)
          || pAvant[0] !== pApres[0] || pAvant[1] !== pApres[1]
          || cleEspaceRow(rows[i]) !== (cleEspace(resa.espace) || cleEspace(resa.nomEspace));
        sheet.getRange(i + 1, 1, 1, 24).setValues([[
          resa.id,
          resa.prenom      || '',
          resa.nom         || '',
          resa.email       || '',
          resa.tel         || '',
          resa.orga        || '',
          resa.espace      || '',
          resa.nomEspace   || resa.espace || '',
          resa.usage       || 'reunion',
          resa.profil      || 'locataire',
          resa.date        || '',
          resa.typeDuree   || 'heure',
          resa.nbHeures    || '1',
          resa.heureDebut  || '',
          resa.heureFin    || '',
          resa.montant     || 0,
          resa.montantBase || resa.montant || 0,
          resa.options     || '',
          newStatut,
          resa.participants || 1,
          resa.objet        || '',
          rows[i][21]       || now,  // createdAt inchangé
          now,                       // updatedAt
          rows[i][23]       || ''    // calendarEventId inchangé
        ]]);

        var det = [];
        if (avant.statut !== newStatut) det.push(avant.statut + ' → ' + newStatut);
        if (avant.montant !== (Number(resa.montant) || 0)) det.push('prix ' + avant.montant + ' € → ' + (Number(resa.montant) || 0) + ' €' + (resa.motifPrix ? ' (' + resa.motifPrix + ')' : ''));
        if (dateISO(avant.date) !== dateISO(resa.date)) det.push('date → ' + resa.date);
        if (horsLigne) {
          sheet.getRange(i + 1, 27).setValue('PAYE').setBackground('#D4EDDA').setFontColor('#155724');
          det.push('réglée hors ligne');
        }
        journaliser(qui, 'Réservation modifiée', resa.id, (det.join(' ; ') || 'autres champs') + (resa.sansEmail ? ' · client non prévenu' : ''));

        if (newStatut === 'ANNULE' && avant.statut !== 'ANNULE' && typeof sbAnnulerCodeResa === 'function') {
          try { sbAnnulerCodeResa(resa.id); } catch (eSb) { logErreur('adminUpdateResa/switchbot', eSb); }
        }
        if (newStatut === 'ANNULE' && avant.statut !== 'ANNULE' && rows[i][23]) {
          try {
            const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
            const ev  = cal && cal.getEventById(String(rows[i][23]));
            if (ev) ev.deleteEvent();
          } catch (eCal) { Logger.log('Suppression événement Calendar impossible : ' + eCal.message); }
        }

        if (accordSeul) {
          accepterAvantPaiement(sheet, i + 1, resa.sansEmail ? '' : resa.email);
          return { success: true, ok: true, accordSeul: true };
        }
        if (newStatut === 'CONFIRME') {
          remplacerEvenementCalendrier(sheet, i + 1, rows[i][23],
            resa.nomEspace||resa.espace, resa.date, resa.heureDebut, resa.heureFin,
            (resa.prenom||'') + ' ' + resa.nom, resa.id, resa.sansEmail ? '' : resa.email, true);
          // Le client n'est écrit que lorsque ça le concerne : passage à
          // « confirmé », ou changement de salle / date / horaire. Avant,
          // chaque enregistrement renvoyait « Réservation confirmée ».
          if (resa.email && !resa.sansEmail && (avant.statut !== 'CONFIRME' || creneauChange)) {
            let docs = false;
            try { docs = envoyerDocumentsReservation(sheet, i + 1, { modifiee: avant.statut === 'CONFIRME' }); }
            catch (eDoc) { logErreur('adminUpdateResa/documents', eDoc); }
            if (!docs) envoyerEmailSafe(resa.email,
              '✅ Réservation confirmée — ' + (resa.nomEspace||resa.espace) + ' — Génie Montauban',
              'Bonjour ' + (resa.prenom||resa.nom) + ',\n\nVotre réservation est confirmée !\n\n'
              + '• Espace    : ' + (resa.nomEspace||resa.espace) + '\n'
              + '• Date      : ' + formaterDate(dateISO(resa.date)) + '\n'
              + '• Horaire   : ' + formaterHeure(resa.heureDebut) + ' → ' + formaterHeure(resa.heureFin) + '\n'
              + '• Référence : ' + resa.id + '\n\nÀ bientôt !\n' + CONFIG.NOM_LIEU);
          }
        }
        return { success: true, ok: true };
      }
    }
    return { success: false, error: 'ID non trouvé : ' + resa.id };
  } catch (err) {
    logErreur('adminUpdateResa', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// ADMIN — DELETE RESA
// ============================================================
function adminDeleteResa(id) {
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Reservations');
    if (!sheet) return { success: false, error: 'Onglet Reservations introuvable' };
    const rows  = sheet.getDataRange().getValues();
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === String(id)) {
        // Nouveau schéma : statut en col 19 (index 18)
        sheet.getRange(i + 1, 19).setValue('ANNULE');
        if (typeof sbAnnulerCodeResa === 'function') {
          try { sbAnnulerCodeResa(id); } catch (eSb) { logErreur('adminDeleteResa/switchbot', eSb); }
        }
        // Supprimer l'événement Google Calendar lié (v5)
        try {
          const calEventId = String(rows[i][23] || '');
          if (calEventId) {
            const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
            const ev  = cal && cal.getEventById(calEventId);
            if (ev) ev.deleteEvent();
          }
        } catch(eCal) { Logger.log('Suppression événement Calendar impossible : ' + eCal.message); }
        return { success: true, ok: true };
      }
    }
    return { success: false, error: 'ID non trouvé' };
  } catch (err) {
    logErreur('adminDeleteResa', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// ADMIN — SAVE CONFIG — identique v4.2
// ============================================================
function adminSaveConfig(config) {
  if (!config) return { success: false, error: 'Config manquante' };
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Config');
    if (!sheet) return { success: false, error: 'Feuille Config absente' };
    const rows  = sheet.getDataRange().getValues();
    function setVal(key, val) {
      for (let i = 0; i < rows.length; i++) {
        if (rows[i][0] === key) { sheet.getRange(i + 1, 2).setValue(val); return; }
      }
      sheet.appendRow([key, val]);
    }
    if (config.email) setVal('EMAIL_CONTACT', config.email);
    if (config.tel)   setVal('TEL_CONTACT',   config.tel);
    return { success: true };
  } catch (err) {
    logErreur('adminSaveConfig', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// ADMIN — LOGIN — identique v4.2
// ============================================================
function adminLogin(data) {
  try {
    // Membre de l'équipe : prénom + code personnel
    if (data.code) return adminLoginEquipe(data);
    // Rate limiting anti force brute (5 essais/heure), avant toute lecture.
    if (echecsConnexion('adminlogin') >= 10)
      return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de tentatives. Réessayez dans une heure.' };
    const mdp   = String(data.password || '');
    const props = PropertiesService.getScriptProperties();
    const hash  = props.getProperty('ADMIN_PASSWORD_HASH');
    const sel   = props.getProperty('ADMIN_PASSWORD_SALT');

    if (hash && sel) {
      if (!comparaisonConstante(hashMotDePasseAdmin(mdp, sel), hash)) {
        noterEchecConnexion('adminlogin', 10);
        return { success: false };
      }
      // Session serveur : token aléatoire, jamais dérivé du mot de passe
      return { success: true, token: creerSessionAdmin('responsable', 'Responsable', ''), role: 'responsable', nom: 'Responsable', expireDansH: CONFIG.SESSION_ADMIN_H };
    }

    // ── Repli le temps de la bascule : ancien hash non salé, resté dans la
    // feuille Config. À la première connexion réussie, on le déplace dans les
    // Propriétés du script et on efface la ligne du classeur.
    const ss  = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const cfg = ss.getSheetByName('Config');
    if (!cfg) return { success: false, error: 'MDP_NON_INITIALISE',
      message: 'Exécuter definirMotDePasseAdmin() dans l\'éditeur Apps Script.' };
    const rows    = cfg.getDataRange().getValues();
    const hashRow = rows.find(function(r) { return r[0] === 'ADMIN_PASSWORD_HASH'; });
    if (!hashRow) return { success: false, error: 'MDP_NON_INITIALISE',
      message: 'Exécuter definirMotDePasseAdmin() dans l\'éditeur Apps Script.' };
    if (!comparaisonConstante(hashSha256(mdp), String(hashRow[1]))) return { success: false };
    rangerMotDePasseAdmin(mdp, ss);
    return { success: true, token: creerSessionAdmin('responsable', 'Responsable', ''), role: 'responsable', nom: 'Responsable', expireDansH: CONFIG.SESSION_ADMIN_H };
  } catch (err) {
    logErreur('adminLogin', err);
    return { success: false, error: 'ERREUR_SERVEUR' };
  }
}

// ============================================================
// ADMIN — UPDATE STATUS
// CORRECTION v4.3 : indices colonnes alignés nouveau schéma
// ============================================================
function adminUpdateStatus(data) {
  try {
    const ss        = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheetName = data.type === 'reservation' ? 'Reservations' : 'Adhesions';
    const sheet     = ss.getSheetByName(sheetName);
    if (!sheet) return { success: false, error: 'Onglet introuvable' };
    const rows      = sheet.getDataRange().getValues();
    const couleurs  = {
      'CONFIRME':   { bg: '#D4EDDA', fg: '#155724' },
      'EN_ATTENTE': { bg: '#FFF3CD', fg: '#856404' },
      'ANNULE':     { bg: '#F8D7DA', fg: '#721C24' },
      'TERMINE':    { bg: '#E2E3E5', fg: '#383D41' }
    };
    for (let i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === String(data.id)) {
        // Reservations nouveau schéma : statut col 19 (index 18)
        // Adhesions : statut col 2 (index 1) — inchangé
        const statCol = data.type === 'reservation' ? 19 : 2;
        sheet.getRange(i + 1, statCol).setValue(data.statut);

        // Adhesion validee : on pose l'echeance a 12 mois, ce qui rend le
        // tarif adherent effectif quel que soit le moyen de paiement.
        if (data.type !== 'reservation' && data.statut === 'CONFIRME') {
          var ech = new Date();
          ech.setFullYear(ech.getFullYear() + 1);
          sheet.getRange(i + 1, 13).setValue(ech.toISOString().split('T')[0]);
        }
        const c = couleurs[data.statut] || { bg: '#fff', fg: '#000' };
        sheet.getRange(i + 1, statCol).setBackground(c.bg).setFontColor(c.fg);

        if (data.statut === 'CONFIRME' && data.type === 'reservation') {
          // Lien de paiement HelloAsso genere au moment de la validation.
          var blocPaiement = '';
          var montantResa  = Number(rows[i][15]) || 0;
          if (montantResa > 0) {
            var co = haCheckout({
              id: rows[i][0], type: 'reservation', montant: montantResa,
              libelle: rows[i][7] + ' — ' + formaterDate(dateISO(rows[i][10])) +
                       (rows[i][13] ? ' ' + rows[i][13] : ''),
              prenom: rows[i][1], nom: rows[i][2], email: rows[i][3]
            });
            if (co && co.url) {
              sheet.getRange(i + 1, 25).setValue(co.id);
              sheet.getRange(i + 1, 26).setValue(co.url);
              sheet.getRange(i + 1, 27).setValue('EN_ATTENTE_PAIEMENT');
              blocPaiement =
                '\n💳 REGLER EN LIGNE (paiement securise HelloAsso, sans frais) :\n'
                + co.url + '\n'
                + '\nConditions generales de vente : ' + CONFIG.URL_SITE + '/cgv.html\n'
                + 'Reglement interieur : ' + CONFIG.URL_SITE + '/notre-histoire.html\n';
            } else {
              blocPaiement = '\nLe reglement se fait sur place ou par virement — nous vous recontactons.\n';
            }
          } else {
            blocPaiement = '\nCe creneau vous est offert : aucun reglement n est demande.\n';
          }
          // Nouveau schéma : email=col3, prenom=col1, nom=col2, espace=col7, date=col10, hdeb=col13, hfin=col14
          envoyerEmailSafe(rows[i][3],
            '✅ Réservation confirmée — ' + rows[i][7] + ' — ' + formaterDate(dateISO(rows[i][10])),
            'Bonjour ' + (rows[i][1]||rows[i][2]) + ',\n\nVotre réservation est confirmée !\n\n'
            + '• Espace    : ' + rows[i][7] + '\n'
            + '• Date      : ' + formaterDate(dateISO(rows[i][10])) + '\n'
            + '• Horaire   : ' + formaterHeure(rows[i][13]) + ' → ' + formaterHeure(rows[i][14]) + '\n'
            + '• Référence : ' + rows[i][0] + '\n\n'
            + blocPaiement
            + (data.messageAdmin || '') + '\n\nÀ bientôt !\n' + CONFIG.NOM_LIEU);
          remplacerEvenementCalendrier(sheet, i + 1, rows[i][23], rows[i][7], rows[i][10], rows[i][13], rows[i][14],
            rows[i][1] + ' ' + rows[i][2], rows[i][0], rows[i][3], true);
        }
        return { success: true, ok: true };
      }
    }
    return { success: false, error: 'ID non trouvé' };
  } catch (err) {
    logErreur('adminUpdateStatus', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

// ============================================================
// GOOGLE CALENDAR — GET EVENTS (ajouté v4.3)
// ============================================================
function getCalendarEvents(params) {
  try {
    const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
    if (!cal) return { success: false, error: 'Calendrier introuvable', events: [] };
    const start = new Date((params.start||'') + 'T00:00:00');
    const end   = new Date((params.end  ||'') + 'T23:59:59');
    const events = cal.getEvents(start, end).map(ev => ({
      calEventId : ev.getId(),
      title      : ev.getTitle(),
      start      : ev.getStartTime().toISOString(),
      end        : ev.getEndTime().toISOString(),
      resaId     : (ev.getDescription().match(/Référence : ([A-Z]{2,3}-[A-Z0-9]+)/) || [])[1] || null
    }));
    return { success: true, events: events };
  } catch(e) {
    return { success: false, error: e.message, events: [] };
  }
}

function syncFromCal(params) {
  const calData = getCalendarEvents(params);
  if (!calData.success) return calData;
  const ss       = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  const sheet    = ss.getSheetByName('Reservations');
  if (!sheet) return { success: false, error: 'Onglet Reservations introuvable' };
  const rows     = sheet.getDataRange().getValues();
  const existIds = rows.slice(1).map(r => String(r[0]));
  const now      = new Date().toISOString();
  const imported = [];
  // Noms des salles Génie — seuls les événements contenant un de ces mots sont importés
  const SALLES = ['bourdelle','freinet','gouges','aristote','rousseau','montessori','lavoisier',
                  'génie','genie','✅','⏳'];

  (calData.events || []).forEach(ev => {
    // ── Filtre : n'importer QUE les événements liés aux salles Génie ──
    const titre = (ev.title || '').toLowerCase();
    const estGenie = SALLES.some(s => titre.includes(s));
    if (!estGenie) return; // ignorer les RDV personnels

    if (ev.resaId && existIds.includes(ev.resaId)) return;
    const s  = new Date(ev.start);
    const id = 'CAL-' + s.getTime().toString(36).toUpperCase();
    if (existIds.includes(id)) return;
    const hd = pad(s.getHours()) + ':' + pad(s.getMinutes());
    const he = pad(new Date(ev.end).getHours()) + ':' + pad(new Date(ev.end).getMinutes());
    // Extraire la salle depuis le titre (format "✅ Bourdelle — Client")
    const salleMatch = ev.title.match(/✅\s*(\w+)|⏳\s*(\w+)/i);
    const salleKey   = salleMatch ? (salleMatch[1]||salleMatch[2]).toLowerCase() : '';
    sheet.appendRow([id,'','',ev.title,'','',salleKey,ev.title,'reunion','locataire',
      ev.start.split('T')[0],'heure','',hd,he,0,0,'','CONFIRME',1,
      'Importé depuis Calendar',now,now,ev.calEventId||'']);
    imported.push(id);
  });
  return { success: true, imported: imported };
}

// ============================================================
// GOOGLE AGENDA — identique v4.2 + nettoyage date
// ============================================================
function ajouterAuCalendrier(espace, date, heureDebut, heureFin, client, ref, email, confirme) {
  try {
    const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
    if (!cal) return '';
    // Nettoyer la date (peut contenir T00:00:00.000Z)
    const dateStr = String(date || '').split('T')[0];
    if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
    const hd = String(heureDebut || '09:00').substring(0,5);
    const hf = String(heureFin  || '10:00').substring(0,5);
    const debut = new Date(dateStr + 'T' + hd + ':00');
    const fin   = new Date(dateStr + 'T' + hf + ':00');
    if (isNaN(debut.getTime()) || isNaN(fin.getTime()) || fin <= debut) return '';
    const titre = (confirme ? '✅ ' : '⏳ ') + espace + ' — ' + client;
    const ev = cal.createEvent(titre, debut, fin, {
      description: 'Référence : ' + ref + '\nEmail : ' + email,
      location: CONFIG.ADRESSE
    });
    return ev ? ev.getId() : '';
  } catch (err) {
    Logger.log('Calendrier erreur : ' + err.message);
    return '';
  }
}

// Remplace l'événement Calendar d'une ligne Reservations : supprime
// l'ancien (col 24) s'il existe, crée le nouveau et mémorise son id.
// Sans ça, chaque modification/confirmation créait un doublon dans
// Calendar et la suppression admin laissait l'événement en place.
function remplacerEvenementCalendrier(sheet, ligne, ancienId, espace, date, heureDebut, heureFin, client, ref, email, confirme) {
  try {
    if (ancienId) {
      const cal = CalendarApp.getCalendarById(CONFIG.CALENDAR_ID);
      const ev  = cal && cal.getEventById(String(ancienId));
      if (ev) ev.deleteEvent();
    }
  } catch (e) { Logger.log('Suppression ancien événement Calendar impossible : ' + e.message); }
  const evId = ajouterAuCalendrier(espace, date, heureDebut, heureFin, client, ref, email, confirme);
  try { sheet.getRange(ligne, 24).setValue(evId || ''); }
  catch (e) { Logger.log('Écriture calendarEventId impossible : ' + e.message); }
  return evId;
}

// ============================================================
// VÉRIFIER NOUVEL AVIS — déplacé depuis "Projet sans titre"
// Trigger : toutes les heures ou toutes les 4h selon préférence
// ============================================================
function verifierNouvelAvis() {
  try {
    const ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    const sheet = ss.getSheetByName('Avis_Qualite');
    if (!sheet) {
      Logger.log('⚠️ Onglet Avis_Qualite introuvable — vérifier le nom exact dans le Sheet.');
      return;
    }
    const last = sheet.getLastRow();
    if (last < 2) return;

    const props      = PropertiesService.getScriptProperties();
    const derniereOK = parseInt(props.getProperty('derniere_ligne')) || 1;
    if (last <= derniereOK) return;

    const nbNouveaux = last - derniereOK;
    if (MailApp.getRemainingDailyQuota() < nbNouveaux) {
      Logger.log('⚠️ Quota insuffisant (' + MailApp.getRemainingDailyQuota() + ' restants pour ' + nbNouveaux + ' avis)');
      return;
    }

    const data = sheet.getRange(derniereOK + 1, 3, nbNouveaux, 6).getValues();
    for (var i = 0; i < data.length; i++) {
      var note     = parseInt(data[i][0]) || 0;
      var services = data[i][1] || 'Non précisé';
      var avis     = data[i][2] || '(vide)';
      var amelio   = data[i][3] || '(vide)';
      var reco     = data[i][4] || 'Non renseigné';
      var prenom   = data[i][5] || 'Anonyme';
      var etoiles  = '';
      for (var j = 1; j <= 5; j++) etoiles += (j <= note ? '★' : '☆');
      envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
        '⭐ Nouvel avis Génie — ' + note + '/5 de ' + prenom,
        'Bonjour Samir,\n\n'
        + 'Note       : ' + etoiles + ' (' + note + '/5)\n'
        + 'Prénom     : ' + prenom + '\n'
        + 'Service(s) : ' + services + '\n'
        + 'Recommande : ' + reco + '\n\n'
        + 'CE QUI A PLU :\n' + avis + '\n\n'
        + 'À AMÉLIORER :\n' + amelio + '\n\n'
        + (note >= 4 ? '✅ Éligible publication. Tape "oui" dans la colonne Approuvé.\n\n'
                     : '⚠️ Note < 4 — ne sera pas affiché.\n\n')
        + 'Sheets : https://docs.google.com/spreadsheets/d/' + CONFIG.SPREADSHEET_ID);
    }
    props.setProperty('derniere_ligne', last);
    Logger.log('verifierNouvelAvis : ' + nbNouveaux + ' avis traité(s).');
  } catch (err) {
    Logger.log('❌ ERREUR verifierNouvelAvis : ' + err.message + '\n' + (err.stack||''));
  }
}

// ============================================================
// QUESTIONNAIRE — le lendemain de chaque réservation confirmée
// ============================================================
// Une demande au maximum par personne tous les 90 jours. La trace des envois
// (empreinte courte de l'adresse + date) est dans les Propriétés du script.
// Installation : exécuter UNE FOIS installerQuestionnaire() dans l'éditeur.
// Essai sans envoi : simulerQuestionnaire().
const URL_QUESTIONNAIRE = 'https://g.page/r/CcmvPTVsp0TWEBM/review';
const QUESTIONNAIRE_DELAI_J = 90;

function installerQuestionnaire() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'envoyerQuestionnaires') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('envoyerQuestionnaires').timeBased().everyDays(1).atHour(10).create();
  Logger.log('OK — questionnaire envoyé chaque jour vers 10h aux réservations de la veille.');
}

function simulerQuestionnaire() { envoyerQuestionnaires({ simulation: true }); }

function envoyerQuestionnaires(opts) {
  const simulation = !!(opts && opts.simulation === true);
  const tz = 'Europe/Paris';
  const jour = function(d) { return Utilities.formatDate(d, tz, 'yyyy-MM-dd'); };
  const maintenant = Date.now();
  const hier = jour(new Date(maintenant - 86400000));
  const limite = jour(new Date(maintenant - QUESTIONNAIRE_DELAI_J * 86400000));
  const props = PropertiesService.getScriptProperties();
  var envoyes = {};
  try { envoyes = JSON.parse(props.getProperty('QUESTIONNAIRES_ENVOYES') || '{}'); } catch (e) {}
  Object.keys(envoyes).forEach(function(k) { if (envoyes[k] <= limite) delete envoyes[k]; });

  const rows = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Reservations').getDataRange().getValues();
  var n = 0;
  rows.slice(1).forEach(function(row) {
    try {
      const statut = String(row[18]);
      if (statut !== 'CONFIRME' && statut !== 'TERMINE') return;
      if (String(row[11]) === 'forfait') return;           // carnet : pas de date de venue
      const email = String(row[3] || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email === String(CONFIG.EMAIL_ADMIN).toLowerCase()) return;
      const fen = sbFenetre(row);                          // [début, fin] : on part de la FIN
      if (!fen || jour(fen[1]) !== hier) return;
      const cle = hashSha256(email).substring(0, 12);
      if (envoyes[cle]) return;
      if (simulation) { Logger.log('SIMULATION — recevrait le questionnaire : ' + email); envoyes[cle] = hier; n++; return; }
      const ok = envoyerEmailSafe(email, 'Comment s\'est passée votre venue au Génie ?',
        'Bonjour ' + (row[1] || row[2] || '') + ',\n\n'
        + 'Merci pour votre venue au Génie.\n\n'
        + 'Votre avis sur Google nous aide à faire connaître et à améliorer le lieu : deux minutes suffisent.\n'
        + URL_QUESTIONNAIRE + '\n\n'
        + 'Répondre est facultatif.\n\n'
        + 'À bientôt,\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.TEL,
        { name: CONFIG.NOM_LIEU });
      if (ok) {
        envoyes[cle] = jour(new Date(maintenant)); n++;
        props.setProperty('QUESTIONNAIRES_ENVOYES', JSON.stringify(envoyes));
      }
    } catch (e) { logErreur('envoyerQuestionnaires ' + row[0], e); }
  });
  if (!simulation) props.setProperty('QUESTIONNAIRES_ENVOYES', JSON.stringify(envoyes));
  Logger.log((simulation ? 'Simulation : ' : 'Questionnaires envoyés : ') + n);
}

// ============================================================
// HELPERS — identiques v4.2
// ============================================================
function pad(n) { return String(n).padStart(2, '0'); }

// Les heures viennent de Sheets comme des Date calees au 30/12/1899 : sans
// formatage, l email affichait "Sat Dec 30 1899 17:38:00 GMT+0009".
function formaterHeure(v) {
  var m = hMin(v, null);
  if (m === null || isNaN(m)) return String(v == null ? '' : v);
  return pad(Math.floor(m / 60)) + ':' + pad(m % 60);
}

function formaterDate(s) {
  if (!s) return '';
  const str = String(s).split('T')[0];
  const p   = str.split('-');
  if (p.length < 3) return str;
  const mois = ['janvier','février','mars','avril','mai','juin',
                 'juillet','août','septembre','octobre','novembre','décembre'];
  return parseInt(p[2]) + ' ' + (mois[parseInt(p[1]) - 1]||'') + ' ' + p[0];
}

function heuresFin(debut, duree) {
  const p = String(debut || '08:00').split(':');
  const total = (parseInt(p[0]) || 0) * 60 + (parseInt(p[1]) || 0) + Math.round(parseFloat(duree) * 60);
  return pad(Math.floor(total / 60) % 24) + ':' + pad(total % 60);
}

function lireConfig(ss) {
  try {
    const rows = ss.getSheetByName('Config').getDataRange().getValues();
    const cfg  = { email: CONFIG.EMAIL_ADMIN, tel: CONFIG.TEL };
    rows.forEach(function(r) {
      if (r[0] === 'EMAIL_CONTACT' || r[0] === 'email') cfg.email = r[1];
      if (r[0] === 'TEL_CONTACT'   || r[0] === 'tel')   cfg.tel   = r[1];
    });
    return cfg;
  } catch(e) {
    return { email: CONFIG.EMAIL_ADMIN, tel: CONFIG.TEL };
  }
}

// ============================================================
// MONITORING — identique v4.2
// ============================================================
function checkSante() {
  var lignes = [], alertes = [], now = new Date();
  try {
    var quota = MailApp.getRemainingDailyQuota();
    lignes.push('📧 Quota email restant : ' + quota + '/jour');
    if (quota < CONFIG.QUOTA_ALERTE_MIN) alertes.push('⚠️ QUOTA CRITIQUE : ' + quota + ' emails restants !');
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var resSheet = ss.getSheetByName('Reservations');
    if (resSheet) {
      var resRows = resSheet.getDataRange().getValues();
      var resBloquees = [];
      for (var i = 1; i < resRows.length; i++) {
        // Nouveau schéma : statut col18, createdAt col21, prenom col1, nom col2, id col0
        var statutResa = String(resRows[i][18]||resRows[i][1]||'');
        if (statutResa === 'EN_ATTENTE') {
          var createdAt = new Date(resRows[i][21]||resRows[i][2]||now);
          var h = (now - createdAt) / 3600000;
          if (h > CONFIG.RESA_ATTENTE_MAX_H) {
            var prenomR = String(resRows[i][1]||resRows[i][11]||'');
            var nomR    = String(resRows[i][2]||resRows[i][12]||'');
            resBloquees.push(resRows[i][0] + ' — ' + prenomR + ' ' + nomR + ' (' + Math.round(h) + 'h)');
          }
        }
      }
      lignes.push('📋 Réservations EN_ATTENTE > ' + CONFIG.RESA_ATTENTE_MAX_H + 'h : ' + resBloquees.length);
      if (resBloquees.length > 0)
        alertes.push('🔔 ' + resBloquees.length + ' réservation(s) sans réponse :\n  - ' + resBloquees.join('\n  - '));
    }
    var adhSheet = ss.getSheetByName('Adhesions');
    if (adhSheet) {
      var adhRows = adhSheet.getDataRange().getValues();
      var adhBloquees = [];
      for (var j = 1; j < adhRows.length; j++) {
        if (adhRows[j][1] === 'EN_ATTENTE') {
          var hAdh = (now - new Date(adhRows[j][2])) / 3600000;
          if (hAdh > CONFIG.ADH_ATTENTE_MAX_H)
            adhBloquees.push(adhRows[j][0] + ' — ' + adhRows[j][6] + ' ' + adhRows[j][7] + ' (' + Math.round(hAdh) + 'h)');
        }
      }
      lignes.push('🤝 Adhésions EN_ATTENTE > ' + CONFIG.ADH_ATTENTE_MAX_H + 'h : ' + adhBloquees.length);
      if (adhBloquees.length > 0)
        alertes.push('🔔 ' + adhBloquees.length + ' adhésion(s) sans réponse :\n  - ' + adhBloquees.join('\n  - '));
    }
    var sujet  = alertes.length > 0 ? '🚨 Génie — ' + alertes.length + ' alerte(s)' : '✅ Génie — Bilan quotidien OK';
    var corps  = '=== BILAN SANTÉ GÉNIE — ' + now.toLocaleDateString('fr-FR') + ' ===\n\n' + lignes.join('\n') + '\n\n';
    if (alertes.length > 0) corps += '=== ALERTES ===\n\n' + alertes.join('\n\n') + '\n\n👉 ' + CONFIG.URL_SITE + '/admin.html\n';
    else corps += '✅ Tout fonctionne normalement.\n';
    corps += '\n---\nGénie Montauban v4.3';
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN, sujet, corps);
  } catch (err) {
    Logger.log('❌ checkSante ERREUR : ' + err.message);
    try { MailApp.sendEmail(CONFIG.EMAIL_ADMIN, '❌ Génie — Erreur bilan santé', err.message); } catch(e2) {}
  }
  // Le lundi : rapport statistique de la semaine + récapitulatif mensuel
  if (now.getDay() === 1) {
    try { envoyerRapportHebdo(); } catch (eR) { logErreur('envoyerRapportHebdo', eR); }
  }
}

function nettoyerTokens() {
  try {
    var ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName('Tokens');
    if (!sheet) return;
    var rows  = sheet.getDataRange().getValues();
    var now   = new Date(), supprimees = 0;
    for (var i = rows.length - 1; i >= 1; i--) {
      if (new Date(rows[i][3]) < now || rows[i][4] === true) {
        sheet.deleteRow(i + 1); supprimees++;
      }
    }
    Logger.log('🧹 Tokens nettoyés : ' + supprimees);
  } catch (err) { logErreur('nettoyerTokens', err); }
}

function alerterResasBloquees() {
  try {
    var ss    = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName('Reservations');
    if (!sheet) return;
    var rows  = sheet.getDataRange().getValues();
    var now   = new Date(), bloquees = [];
    for (var i = 1; i < rows.length; i++) {
      var statut = String(rows[i][18]||rows[i][1]||'');
      if (statut === 'EN_ATTENTE') {
        var h = (now - new Date(rows[i][21]||rows[i][2]||now)) / 3600000;
        if (h > CONFIG.RESA_ATTENTE_MAX_H) {
          bloquees.push({ id: rows[i][0],
            client : String(rows[i][1]||rows[i][11]||'') + ' ' + String(rows[i][2]||rows[i][12]||''),
            espace : String(rows[i][7]||rows[i][3]||''),
            date   : formaterDate(dateISO(rows[i][10]||rows[i][6]||'')),
            heures : Math.round(h) });
        }
      }
    }
    if (bloquees.length === 0) return;
    var corps = '🔔 ' + bloquees.length + ' réservation(s) EN_ATTENTE depuis +' + CONFIG.RESA_ATTENTE_MAX_H + 'h :\n\n';
    bloquees.forEach(function(r) { corps += '• ' + r.id + ' — ' + r.client + ' — ' + r.espace + ' le ' + r.date + ' (' + r.heures + 'h)\n'; });
    corps += '\n👉 ' + CONFIG.URL_SITE + '/admin.html';
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN, '⏰ Génie — ' + bloquees.length + ' réservation(s) à confirmer', corps);
  } catch (err) { logErreur('alerterResasBloquees', err); }
}

function reinitMotDePasse() {
  var pwd = genererMotDePasseAdmin();
  rangerMotDePasseAdmin(pwd, SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID));
  ecrireSessions({});   // toute session admin ouverte est coupée
  Logger.log('🔑 Nouveau mot de passe admin envoyé par e-mail à ' + CONFIG.EMAIL_ADMIN
    + ' (absent de ce journal à dessein).');
  try {
    MailApp.sendEmail(CONFIG.EMAIL_ADMIN, 'Génie — Nouveau mot de passe admin',
      'Nouveau mot de passe de l\'interface admin :\n\n' + pwd
      + '\n\nÀ ranger dans un gestionnaire de mots de passe, puis supprimer cet e-mail.');
  } catch (e) { Logger.log('Envoi impossible — mot de passe : ' + pwd); }
  return pwd;
}

// ============================================================
// SUIVI QUALITÉ & SYNTHÈSE MENSUELLE (recommandations du mémoire
// Issam Chahlal, sept. 2026). Ajoutées directement dans l'éditeur
// Apps Script, rapatriées dans le repo le 18/09/2026.
// ============================================================

/**
 * Synthese mensuelle des indicateurs du tableau de bord (recommandation n1 du memoire
 * Issam Chahlal, sept. 2026 - revue mensuelle courte). Calcule les 6 indicateurs et les
 * envoie par e-mail. A installer via installerDeclencheurSyntheseMensuelle() (non lance automatiquement).
 */
function envoyerSyntheseMensuelle() {
  var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  var sheet = ss.getSheetByName('Reservations');
  if (!sheet) { Logger.log('Onglet Reservations introuvable'); return; }
  var data = sheet.getDataRange().getValues();
  var total = data.length - 1;
  var confirmees = 0, annulees = 0, dureeTotale = 0, montantTotal = 0, enAttente = 0;
  for (var i = 1; i < data.length; i++) {
    var row = data[i];
    var statut = row[18], nbHeures = row[12], montant = row[15], paymentState = row[26];
    if (statut === 'CONFIRME') confirmees++;
    if (statut === 'ANNULE') annulees++;
    if (statut !== 'ANNULE') {
      dureeTotale += Number(nbHeures) || 0;
      montantTotal += Number(montant) || 0;
    }
    if (paymentState === 'EN_ATTENTE_PAIEMENT') enAttente++;
  }
  var tauxAnnulation = total ? (annulees / total * 100).toFixed(1) : '0.0';
  var mois = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'MMMM yyyy');
  var corps = 'Synthese mensuelle Genie Montauban - ' + mois + '\n\n'
    + 'Nombre total de reservations : ' + total + '\n'
    + 'Confirmees : ' + confirmees + '\n'
    + 'Annulees : ' + annulees + ' (taux ' + tauxAnnulation + '%)\n'
    + 'Duree totale reservee : ' + dureeTotale + ' h\n'
    + 'Montant total suivi : ' + montantTotal.toFixed(2) + ' EUR\n'
    + 'Paiements en attente : ' + enAttente + '\n\n'
    + 'Detail par espace, source et statut de paiement : voir l onglet Tableau de bord du Google Sheet.';
  Logger.log(corps);
  try {
    var destinataire = Session.getEffectiveUser().getEmail();
    MailApp.sendEmail(destinataire, '[Genie] Synthese mensuelle - ' + mois, corps);
  } catch (e) {
    Logger.log('Envoi e-mail impossible : ' + e);
  }
  return corps;
}

/**
 * Installe le declencheur mensuel pour envoyerSyntheseMensuelle().
 * Modele sur installerDeclencheurs() qui pose deja un declencheur temporel
 * pour libererCreneauxExpires. A lancer manuellement une seule fois quand vous etes pret
 * (ne s'execute pas tout seul a l'ajout de cette fonction).
 */
function installerDeclencheurSyntheseMensuelle() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'envoyerSyntheseMensuelle') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('envoyerSyntheseMensuelle').timeBased().onMonthDay(1).atHour(8).create();
  Logger.log('Declencheur installe : envoyerSyntheseMensuelle() le 1er de chaque mois a 8h.');
}

// ============================================================
// SALON — page d'accueil (ex-index-salon.html), atteinte aussi par QR codes
// ------------------------------------------------------------
// Chaque QR porte ?qr=<public> (salon, bureaux, salles…). La page envoie :
//  - SALON_VISITE : une ligne anonyme par visite (ni IP, ni cookie, ni
//    identifiant : seulement la date, le QR scanné et le type d'appareil) ;
//  - SALON_RAPPEL : une demande « Être rappelé » (prénom, téléphone…).
// Trois onglets se créent tout seuls au premier usage :
//  Salon_Bilan (tableau de bord à formules), Salon_Rappels, Salon_Visites.
// On peut aussi les créer d'avance : lancer salonInitialiser() une fois.
// ============================================================
var SALON_PUBLICS = {
  salon:    'QR général (affiche)',
  bureaux:  'Bureaux et coworking',
  salles:   'Salles de réunion',
  academie: 'Académie (formations)',
  fabrique: 'Fabrique (porteurs de projet)',
  assos:    'Associations',
  quartier: 'Habitants, rendez-vous',
  partage:  'QR affiché sur la page (partage)',
  direct:   'Visite directe du site (sans QR)'
};
var SALON_MAX_VISITES_HEURE = 1500;  // plafond anti-abus, très au-dessus d'un salon
var SALON_MAX_RAPPELS_HEURE = 60;

function salonEstDate(x) { return Object.prototype.toString.call(x) === '[object Date]' && !isNaN(x); }

function salonSource(v) {
  v = String(v || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 20);
  if (!v) return 'direct';
  return SALON_PUBLICS.hasOwnProperty(v) ? v : 'direct';
}

function salonCompteurOk(nom, max) {
  try {
    var cache = CacheService.getScriptCache();
    var k = 'salon_' + nom + '_' + Math.floor(Date.now() / 3600000);
    var n = parseInt(cache.get(k) || '0', 10);
    if (n >= max) return false;
    cache.put(k, String(n + 1), 3700);
    return true;
  } catch (e) { return true; }
}

function salonFeuille(ss, nom, entetes, largeurs) {
  var sh = ss.getSheetByName(nom);
  if (sh) return sh;
  sh = ss.insertSheet(nom);
  sh.appendRow(entetes);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, entetes.length).setFontWeight('bold').setBackground('#1C2B3A').setFontColor('#FFFFFF');
  (largeurs || []).forEach(function (l, i) { if (l) sh.setColumnWidth(i + 1, l); });
  return sh;
}

function salonFeuilles(ss) {
  ss = ss || SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  var rappels = salonFeuille(ss, 'Salon_Rappels',
    ['Date', 'Statut', 'Prénom', 'Téléphone', 'Email', 'Intérêt', 'Quand rappeler', 'Message', 'QR scanné', 'Onglets consultés', 'Suivi (notes)'],
    [140, 110, 120, 130, 200, 170, 140, 280, 150, 200, 260]);
  var visites = salonFeuille(ss, 'Salon_Visites',
    ['Date', 'QR scanné', 'Onglet ouvert', 'Appareil'], [160, 120, 120, 110]);
  if (!ss.getSheetByName('Salon_Bilan')) salonCreerBilan(ss);
  return { rappels: rappels, visites: visites };
}

// Tableau de bord : uniquement des formules, il se met à jour tout seul.
function salonCreerBilan(ss) {
  var sh = ss.insertSheet('Salon_Bilan', 0);
  sh.getRange('A1').setValue('Bilan du salon — mis à jour automatiquement').setFontSize(16).setFontWeight('bold');
  sh.getRange('A2').setValue('Scans = ouvertures de la page (une par visiteur et par visite). Les demandes de rappel détaillées sont dans l\'onglet Salon_Rappels.').setFontColor('#57626D');
  var t = ['QR / public', 'Scans', 'Demandes de rappel', 'Taux de contact', 'Code'];
  sh.getRange(4, 1, 1, t.length).setValues([t]).setFontWeight('bold').setBackground('#1C2B3A').setFontColor('#FFFFFF');
  var cles = Object.keys(SALON_PUBLICS), r = 5;
  cles.forEach(function (k) {
    sh.getRange(r, 1).setValue(SALON_PUBLICS[k]);
    sh.getRange(r, 5).setValue(k).setFontColor('#9AA3AB');
    sh.getRange(r, 2).setFormula('=COUNTIF(Salon_Visites!B:B,E' + r + ')');
    sh.getRange(r, 3).setFormula('=COUNTIF(Salon_Rappels!I:I,E' + r + ')');
    sh.getRange(r, 4).setFormula('=IFERROR(C' + r + '/B' + r + ',0)');
    r++;
  });
  sh.getRange(r, 1).setValue('TOTAL').setFontWeight('bold');
  sh.getRange(r, 2).setFormula('=SUM(B5:B' + (r - 1) + ')').setFontWeight('bold');
  sh.getRange(r, 3).setFormula('=SUM(C5:C' + (r - 1) + ')').setFontWeight('bold');
  sh.getRange(r, 4).setFormula('=IFERROR(C' + r + '/B' + r + ',0)').setFontWeight('bold');
  sh.getRange(5, 4, r - 4, 1).setNumberFormat('0%');
  sh.getRange(r + 1, 1).setValue('Demandes encore à rappeler :').setFontWeight('bold');
  sh.getRange(r + 1, 3).setFormula('=COUNTIF(Salon_Rappels!B:B,"À RAPPELER")').setFontWeight('bold').setFontColor('#B4532F');
  sh.getRange('G4').setValue('Scans par jour').setFontWeight('bold');
  sh.getRange('G5').setFormula('=IFERROR(QUERY(Salon_Visites!A2:B,"select toDate(A), count(B) where A is not null group by toDate(A) order by toDate(A) desc label toDate(A) \'Jour\', count(B) \'Scans\'",0),"(pas encore de scan)")');
  sh.getRange('J4').setValue('Rappels par jour').setFontWeight('bold');
  sh.getRange('J5').setFormula('=IFERROR(QUERY(Salon_Rappels!A2:C,"select toDate(A), count(C) where A is not null group by toDate(A) order by toDate(A) desc label toDate(A) \'Jour\', count(C) \'Demandes\'",0),"(pas encore de demande)")');
  sh.getRange('G:G').setNumberFormat('dd/mm/yyyy'); sh.getRange('J:J').setNumberFormat('dd/mm/yyyy');
  sh.setColumnWidth(1, 260); sh.setColumnWidth(3, 150); sh.setColumnWidth(4, 120); sh.setColumnWidth(7, 110); sh.setColumnWidth(10, 110);
  return sh;
}

function salonVisite(data) {
  if (!salonCompteurOk('visites', SALON_MAX_VISITES_HEURE)) return { success: false, error: 'TROP_DE_REQUETES' };
  var onglet = String(data.onglet || '').toLowerCase().replace(/[^a-z-]/g, '').slice(0, 20);
  var appareil = data.appareil === 'mobile' ? 'mobile' : 'ordinateur';
  salonFeuilles().visites.appendRow([new Date(), salonSource(data.source), onglet, appareil]);
  return { success: true };
}

function salonRappel(data) {
  // Champ piège invisible : un robot le remplit, un humain non. On répond
  // « OK » sans rien enregistrer pour ne pas lui apprendre la parade.
  if (data.site) return { success: true };
  var prenom = String(data.prenom || '').trim();
  var tel = String(data.telephone || '').replace(/[^\d+]/g, '');
  var email = String(data.email || '').trim();
  if (!prenom) return { success: false, error: 'CHAMPS_MANQUANTS', message: 'Indiquez votre prénom.' };
  if (tel.replace(/\D/g, '').length < 9 && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return { success: false, error: 'CONTACT_MANQUANT', message: 'Indiquez un téléphone (ou un email) pour qu\'on puisse vous joindre.' };
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))
    return { success: false, error: 'EMAIL_INVALIDE', message: 'Format email invalide.' };
  if (!data.consentement) return { success: false, error: 'CONSENTEMENT', message: 'Merci de cocher la case d\'accord.' };
  if (!salonCompteurOk('rappels', SALON_MAX_RAPPELS_HEURE) || !rateLimitOk('salon_' + (tel || email)))
    return { success: false, error: 'TROP_DE_REQUETES', message: 'Trop de demandes. Réessayez dans une heure.' };

  var source = salonSource(data.source);
  var ligne = [new Date(), 'À RAPPELER', sanit(prenom.slice(0, 60)), sanit(tel.slice(0, 20)), sanit(email.slice(0, 120)),
    sanit(String(data.interet || '').slice(0, 80)), sanit(String(data.creneau || '').slice(0, 40)),
    sanit(String(data.message || '').slice(0, 1000)), source, sanit(String(data.onglets || '').slice(0, 200)), ''];
  var fRappels = salonFeuilles().rappels;
  fRappels.appendRow(ligne);
  salonPurger(fRappels);

  var telLisible = tel.replace(/^\+33/, '0').replace(/(\d{2})(?=\d)/g, '$1 ');
  envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
    '📞 Salon — à rappeler : ' + prenom + (data.interet ? ' (' + String(data.interet).slice(0, 60) + ')' : ''),
    'Nouvelle demande « Être rappelé » depuis la page salon.\n\n' +
    'Prénom : ' + prenom + '\n' +
    'Téléphone : ' + (tel ? telLisible + '   → appeler : tel:' + tel : '—') + '\n' +
    'Email : ' + (email || '—') + '\n' +
    'Intérêt : ' + (data.interet || '—') + '\n' +
    'Quand rappeler : ' + (data.creneau || 'indifférent') + '\n' +
    'Message : ' + (data.message || '—') + '\n\n' +
    'QR scanné : ' + SALON_PUBLICS[source] + '\n' +
    'Onglets consultés : ' + (data.onglets || '—') + '\n\n' +
    'Toutes les demandes : onglet « Salon_Rappels » du classeur. Passez le statut à « RAPPELÉ » une fois fait.',
    email ? { replyTo: email } : null);
  if (email) {
    envoyerEmailSafe(email, 'Génie Montauban — on vous rappelle très vite',
      'Bonjour ' + prenom + ',\n\nMerci pour votre passage ! Nous avons bien reçu votre demande' +
      (data.interet ? ' (' + data.interet + ')' : '') + ' et nous vous recontactons très vite' +
      (data.creneau ? ', de préférence ' + String(data.creneau).toLowerCase() : '') + '.\n\n' +
      'En attendant, tout le Génie est ici : ' + CONFIG.URL_SITE + '/\n\n' +
      'À bientôt au 12 rue du Génie,\nL\'équipe du Génie\n' + CONFIG.TEL);
  }
  return { success: true };
}

// Engagement de la page confidentialité : demandes effacées après 12 mois.
function salonPurger(sh) {
  try {
    var limite = new Date(); limite.setMonth(limite.getMonth() - 12);
    var v = sh.getDataRange().getValues();
    for (var i = v.length - 1; i >= 1; i--) {
      if (salonEstDate(v[i][0]) && v[i][0] < limite) sh.deleteRow(i + 1);
    }
  } catch (e) { logErreur('salonPurger', e); }
}

// À lancer une fois à la main (facultatif) : crée les 3 onglets d'avance.
function salonInitialiser() {
  salonFeuilles();
  Logger.log('Onglets Salon_Bilan, Salon_Rappels et Salon_Visites prêts.');
}

// « Visites du jour » par email (visites de la page d'accueil et demandes de rappel).
function envoyerBilanSalon() {
  var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  var f = salonFeuilles(ss);
  var debut = new Date(); debut.setHours(0, 0, 0, 0);
  var parSource = {}, nbV = 0;
  f.visites.getDataRange().getValues().slice(1).forEach(function (l) {
    if (salonEstDate(l[0]) && l[0] >= debut) { nbV++; parSource[l[1]] = (parSource[l[1]] || 0) + 1; }
  });
  var rappels = f.rappels.getDataRange().getValues().slice(1).filter(function (l) { return salonEstDate(l[0]) && l[0] >= debut; });
  if (!nbV && !rappels.length) return;
  var corps = 'Visites du jour sur le site du Génie\n\nVisites de la page d\'accueil : ' + nbV + '\n';
  Object.keys(parSource).forEach(function (k) { corps += '  · ' + (SALON_PUBLICS[k] || k) + ' : ' + parSource[k] + '\n'; });
  corps += '\nDemandes de rappel : ' + rappels.length + '\n';
  rappels.forEach(function (l) { corps += '  · ' + l[2] + ' — ' + (l[3] || l[4]) + ' — ' + (l[5] || '') + (l[6] ? ' (' + l[6] + ')' : '') + '\n'; });
  corps += '\nTableau complet : onglet « Salon_Bilan » du classeur.';
  envoyerEmailSafe(CONFIG.EMAIL_ADMIN, '📊 Génie — visites du jour (' + Utilities.formatDate(new Date(), 'Europe/Paris', 'dd/MM') + ')', corps);
}

// Facultatif : bilan par email chaque soir à 20 h (n'envoie rien les jours sans visite).
function installerBilanSalon() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'envoyerBilanSalon') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('envoyerBilanSalon').timeBased().everyDays(1).atHour(20).create();
  Logger.log('Visites du jour : email chaque soir à 20 h.');
}

// ============================================================
// STATISTIQUES — page « Statistiques » de l'admin + rapport du lundi
// ------------------------------------------------------------
// Un seul calcul (statistiquesGenie_) sert les deux : getAll l'envoie à
// l'admin, envoyerRapportHebdo() en fait un e-mail + un PDF.
// « Visites du site » = onglet Salon_Visites : une ligne anonyme par visite
// de la page d'accueil (une par session de navigateur), purgée après 12 mois.
// Le rapport part le lundi matin, depuis le déclencheur quotidien de
// checkSante (8 h) : pas de déclencheur supplémentaire à installer.
// ============================================================
var STATS_NB_MOIS = 12;
var STATS_MOIS_FR = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];

function statsCleMois_(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }

// 'YYYY-MM-DD…' ou Date → Date (midi pour une date seule), null sinon.
function statsDate_(v) {
  if (salonEstDate(v)) return v;
  var s = String(v || ''), m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(+m[1], +m[2] - 1, +m[3], 12);
  if (!s) return null;
  var d = new Date(s);
  return isNaN(d) ? null : d;
}

function statsMontant_(v) {
  if (typeof v === 'number') return v;
  var n = parseFloat(String(v || '').replace(/[^\d,.-]/g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
}

function lireVisitesSite_(ss) {
  var sh = ss.getSheetByName('Salon_Visites');
  return sh && sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 4).getValues() : [];
}

// donnees = { reservations, adhesions } au format de adminGetAll ;
// visites = lignes [date, source, onglet, appareil] de Salon_Visites.
function statistiquesGenie_(donnees, visites, maintenant) {
  var now = maintenant || new Date();
  var mois = [], idx = {};
  for (var i = STATS_NB_MOIS - 1; i >= 0; i--) {
    var dm = new Date(now.getFullYear(), now.getMonth() - i, 1), km = statsCleMois_(dm);
    idx[km] = mois.length;
    mois.push({ mois: km, libelle: STATS_MOIS_FR[dm.getMonth()] + ' ' + String(dm.getFullYear()).slice(2),
      locations: 0, salles: 0, coworking: 0, heures: 0, ca: 0, personnes: 0, annulations: 0,
      adhesions: 0, visites: 0, mobile: 0 });
  }
  var jour = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  var debutSem = new Date(jour.getFullYear(), jour.getMonth(), jour.getDate() - 7);
  var finAvenir = new Date(jour.getFullYear(), jour.getMonth(), jour.getDate() + 7);
  var semaine = { du: Utilities.formatDate(debutSem, 'Europe/Paris', 'yyyy-MM-dd'),
    au: Utilities.formatDate(new Date(jour.getTime() - 1), 'Europe/Paris', 'yyyy-MM-dd'),
    locations: 0, heures: 0, ca: 0, personnes: 0, demandes: 0, annulations: 0, adhesions: 0, visites: 0, aVenir: 0 };
  var parEspace = {}, sources = {}, vus = {};
  function moisDe(d) { var k = statsCleMois_(d); return idx.hasOwnProperty(k) ? mois[idx[k]] : null; }

  (donnees.reservations || []).forEach(function (r) {
    var cree = statsDate_(r.createdAt);
    if (cree && cree >= debutSem && cree < jour) semaine.demandes++;
    var d = statsDate_(r.date);
    if (!d) return;
    var m = moisDe(d), dansSem = d >= debutSem && d < jour;
    if (r.statut === 'cancelled') { if (m) m.annulations++; if (dansSem) semaine.annulations++; return; }
    if (r.statut !== 'confirmed' && r.statut !== 'completed') return;
    if (d >= jour && d < finAvenir) semaine.aVenir++;
    var cle = cleEspace(r.espace) || cleEspace(r.nomEspace) || (/salle/i.test(r.espace || r.nomEspace || '') ? 'salle' : 'autre');
    // Même dédoublonnage que le CA de l'admin (caSallesExercice)
    var dbl = r.id && /^CAL-/.test(r.id) ? r.id
      : [String(r.email || r.nom || '').toLowerCase().trim(), cle, String(r.date).slice(0, 10), r.heureDebut].join('|');
    if (vus[dbl]) return;
    vus[dbl] = 1;
    // L'adhésion prise avec la réservation n'est pas de la location
    var adh = String(r.options || '').match(/adh[ée]sion[^0-9€]*?(\d+(?:[.,]\d+)?)\s*€/i);
    var montant = Math.max(0, statsMontant_(r.montant) - (adh ? statsMontant_(adh[1]) : 0));
    var h = parseFloat(r.nbHeures) || 0, p = parseInt(r.participants, 10) || 0;
    var nomade = !!infoEspace(cle) && infoEspace(cle).type === 'nomade';
    if (m) {
      m.locations++; m[nomade ? 'coworking' : 'salles']++;
      m.heures += h; m.ca += montant; m.personnes += p;
      var e = parEspace[cle] || (parEspace[cle] = { locations: 0, heures: 0, ca: 0 });
      e.locations++; e.heures += h; e.ca += montant;
    }
    if (dansSem) { semaine.locations++; semaine.heures += h; semaine.ca += montant; semaine.personnes += p; }
  });

  (donnees.adhesions || []).forEach(function (a) {
    if (a.statut === 'cancelled') return;
    var d = statsDate_(a.date);
    if (!d) return;
    var m = moisDe(d);
    if (m) m.adhesions++;
    if (d >= debutSem && d < jour) semaine.adhesions++;
  });

  (visites || []).forEach(function (v) {
    var d = statsDate_(v[0]);
    if (!d) return;
    var m = moisDe(d);
    if (m) {
      m.visites++;
      if (v[3] === 'mobile') m.mobile++;
      var s = salonSource(v[1]);
      sources[s] = (sources[s] || 0) + 1;
    }
    if (d >= debutSem && d < jour) semaine.visites++;
  });

  function arrondir(o) { ['ca', 'heures'].forEach(function (k) { if (k in o) o[k] = Math.round(o[k] * 100) / 100; }); }
  mois.forEach(arrondir); arrondir(semaine);
  Object.keys(parEspace).forEach(function (k) { arrondir(parEspace[k]); });
  var nomsSources = {};
  Object.keys(sources).forEach(function (k) { nomsSources[k] = SALON_PUBLICS[k] || k; });
  return { genereLe: now.toISOString(), mois: mois, semaine: semaine, parEspace: parEspace,
    sources: sources, nomsSources: nomsSources };
}

// ── Rapport du lundi (HTML pour l'e-mail, même HTML converti en PDF) ──
// Formatage écrit à la main : toLocaleString n'est pas fiable côté Apps Script.
function statsEur_(n) {
  var c = Math.round((Number(n) || 0) * 100), ent = String(Math.floor(Math.abs(c) / 100)), dec = Math.abs(c) % 100;
  return (c < 0 ? '-' : '') + ent.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + (dec ? ',' + ('0' + dec).slice(-2) : '') + '\u00a0€';
}
function statsEsc_(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

// Barres horizontales en tableau : passe partout (Gmail ignore le SVG).
function statsBarresHtml_(titre, lignes, format, couleur) {
  var max = 0;
  lignes.forEach(function (l) { if (l[1] > max) max = l[1]; });
  var h = '<h3 style="font-size:15px;margin:22px 0 8px;color:#1C1410">' + statsEsc_(titre) + '</h3>'
    + '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:12px">';
  lignes.forEach(function (l) {
    var pct = max ? Math.max(1, Math.round(l[1] / max * 100)) : 0;
    h += '<tr><td style="width:70px;padding:3px 6px 3px 0;color:#8C7B6B;white-space:nowrap">' + statsEsc_(l[0]) + '</td>'
      + '<td style="padding:3px 0"><table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse"><tr>'
      + (pct ? '<td style="width:' + pct + '%;background:' + couleur + ';height:14px;font-size:1px">&nbsp;</td>' : '')
      + '<td style="padding-left:6px;white-space:nowrap;color:#1C1410">' + format(l[1]) + '</td></tr></table></td></tr>';
  });
  return h + '</table>';
}

function rapportStatsHtml_(st) {
  var s = st.semaine, M = st.mois, cur = M[M.length - 1], prec = M[M.length - 2], prec2 = M[M.length - 3];
  var fmtJ = function (iso) { return iso.slice(8, 10) + '/' + iso.slice(5, 7); };
  var tuile = function (lib, val) {
    return '<td style="width:25%;padding:10px;border:1px solid #DDD5C8;background:#FDFAF6;vertical-align:top">'
      + '<div style="font-size:10px;text-transform:uppercase;letter-spacing:1px;color:#8C7B6B">' + lib + '</div>'
      + '<div style="font-size:22px;font-weight:700;color:#C4622D;margin-top:4px">' + val + '</div></td>';
  };
  var html = '<div style="font-family:Arial,Helvetica,sans-serif;color:#1C1410;max-width:720px">'
    + '<h1 style="font-size:20px;margin:0 0 4px">Statistiques du Génie</h1>'
    + '<p style="margin:0 0 16px;color:#8C7B6B">Semaine du ' + fmtJ(s.du) + ' au ' + fmtJ(s.au) + ' · rapport du '
    + Utilities.formatDate(new Date(st.genereLe), 'Europe/Paris', 'dd/MM/yyyy') + '</p>'
    + '<h2 style="font-size:16px;margin:0 0 8px">Les 7 derniers jours</h2>'
    + '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse"><tr>'
    + tuile('Locations', s.locations) + tuile('Heures louées', s.heures) + tuile('Chiffre d\'affaires', statsEur_(s.ca)) + tuile('Personnes accueillies', s.personnes)
    + '</tr><tr>'
    + tuile('Visites du site', s.visites) + tuile('Nouvelles demandes', s.demandes) + tuile('Adhésions', s.adhesions) + tuile('Locations à venir (7 j)', s.aVenir)
    + '</tr></table>';

  // Deux mois complets comparés (avant-dernier → dernier), plus le mois en cours
  var lig = function (lib, k, f) {
    f = f || String;
    var a = prec2[k], b = prec[k], diff = a ? Math.round((b - a) / a * 100) : null;
    return '<tr><td style="padding:6px 8px;border-bottom:1px solid #EEE">' + lib + '</td>'
      + '<td style="padding:6px 8px;border-bottom:1px solid #EEE;text-align:right">' + f(a) + '</td>'
      + '<td style="padding:6px 8px;border-bottom:1px solid #EEE;text-align:right;font-weight:700">' + f(b) + '</td>'
      + '<td style="padding:6px 8px;border-bottom:1px solid #EEE;text-align:right;color:#8C7B6B">'
      + (diff === null ? '' : (diff > 0 ? '+' : '') + diff + ' %') + '</td>'
      + '<td style="padding:6px 8px;border-bottom:1px solid #EEE;text-align:right;color:#8C7B6B">' + f(cur[k]) + '</td></tr>';
  };
  html += '<h2 style="font-size:16px;margin:26px 0 8px">Récapitulatif mensuel</h2>'
    + '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px">'
    + '<tr style="background:#F7F2EA"><th style="padding:6px 8px;text-align:left"></th>'
    + '<th style="padding:6px 8px;text-align:right">' + prec2.libelle + '</th>'
    + '<th style="padding:6px 8px;text-align:right">' + prec.libelle + '</th>'
    + '<th style="padding:6px 8px;text-align:right">écart</th>'
    + '<th style="padding:6px 8px;text-align:right;color:#8C7B6B">' + cur.libelle + ' (en cours)</th></tr>'
    + lig('Locations (salles + coworking)', 'locations')
    + lig('dont salles', 'salles')
    + lig('Heures louées', 'heures')
    + lig('Chiffre d\'affaires', 'ca', statsEur_)
    + lig('Personnes accueillies', 'personnes')
    + lig('Annulations', 'annulations')
    + lig('Adhésions', 'adhesions')
    + lig('Visites du site', 'visites')
    + '</table>'
    + '<p style="font-size:11px;color:#8C7B6B;margin:6px 0 0">Écart entre les deux derniers mois complets. Le mois en cours compte aussi les locations confirmées à venir d\'ici la fin du mois.</p>';

  var serie = function (k) { return M.map(function (m) { return [m.libelle, m[k]]; }); };
  var ent = function (n) { return String(n); };
  html += '<h2 style="font-size:16px;margin:26px 0 0">Sur 12 mois</h2>'
    + statsBarresHtml_('Locations par mois', serie('locations'), ent, '#C4622D')
    + statsBarresHtml_('Chiffre d\'affaires par mois', serie('ca'), statsEur_, '#C8973A')
    + statsBarresHtml_('Personnes accueillies par mois', serie('personnes'), ent, '#4A6741')
    + statsBarresHtml_('Visites du site par mois', serie('visites'), ent, '#2C4A6E');

  var esp = Object.keys(st.parEspace).sort(function (a, b) { return st.parEspace[b].ca - st.parEspace[a].ca; });
  if (esp.length) {
    html += '<h3 style="font-size:15px;margin:22px 0 8px">Par espace (12 mois)</h3>'
      + '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px">'
      + '<tr style="background:#F7F2EA"><th style="padding:6px 8px;text-align:left">Espace</th><th style="padding:6px 8px;text-align:right">Locations</th><th style="padding:6px 8px;text-align:right">Heures</th><th style="padding:6px 8px;text-align:right">CA</th></tr>';
    esp.forEach(function (k) {
      var e = st.parEspace[k];
      html += '<tr><td style="padding:5px 8px;border-bottom:1px solid #EEE;text-transform:capitalize">' + statsEsc_(k) + '</td>'
        + '<td style="padding:5px 8px;border-bottom:1px solid #EEE;text-align:right">' + e.locations + '</td>'
        + '<td style="padding:5px 8px;border-bottom:1px solid #EEE;text-align:right">' + e.heures + '</td>'
        + '<td style="padding:5px 8px;border-bottom:1px solid #EEE;text-align:right">' + statsEur_(e.ca) + '</td></tr>';
    });
    html += '</table>';
  }
  html += '<p style="margin:26px 0 0;font-size:12px;color:#8C7B6B">Graphiques détaillés : '
    + '<a href="' + CONFIG.URL_SITE + '/admin.html" style="color:#C4622D">admin → Statistiques</a>. '
    + 'Locations = réservations confirmées (date de la location). Visites = ouvertures de la page d\'accueil, '
    + 'une par visiteur et par visite, sans cookie.</p></div>';
  return html;
}

function envoyerRapportHebdo() {
  var donnees = adminGetAllSansCache_();
  if (!donnees.success || !donnees.stats) throw new Error('Statistiques indisponibles : ' + (donnees.message || ''));
  var st = donnees.stats, s = st.semaine;
  var html = rapportStatsHtml_(st);
  var nom = 'Statistiques-Genie-' + Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
  var texte = 'Statistiques du Génie, 7 derniers jours : ' + s.locations + ' location(s), ' + s.heures + ' h, '
    + statsEur_(s.ca) + ', ' + s.personnes + ' personne(s) accueillie(s), ' + s.visites + ' visite(s) du site.\n'
    + 'Le détail et le récapitulatif mensuel sont dans le PDF joint.';
  return envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
    '📈 Génie — statistiques de la semaine (' + s.du.slice(8, 10) + '/' + s.du.slice(5, 7) + ' → ' + s.au.slice(8, 10) + '/' + s.au.slice(5, 7) + ')',
    texte, { htmlBody: html, attachments: [pdfDepuisHtml('<html><head><meta charset="utf-8"></head><body>' + html + '</body></html>', nom)] });
}

// ============================================================
// ALERTE HEBDOMADAIRE — CRÉNEAUX (04/12/2026)
// ============================================================
// Chaque lundi vers 7 h, e-mail à CONFIG.EMAIL_ADMIN si l'onglet Reservations
// contient :
//  1. une réservation active sur un espace loué à l'année ou plus loué
//     (ESPACES_PRIVES : Louise Michel, Lavoisier, Aristote), datée des 7
//     derniers jours ou à venir — en pratique une saisie manuelle par erreur ;
//  2. un créneau réservé deux fois dans les 90 prochains jours (salle prise
//     par deux réservations, ou plus de 6 personnes sur L'Escale), par exemple
//     après un « enregistrer quand même » dans l'admin.
// Aucun e-mail quand tout est en ordre. Installation : lancer une fois
// installerAlerteCreneaux() depuis l'éditeur.
function installerAlerteCreneaux() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'alerteHebdoCreneaux') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('alerteHebdoCreneaux').timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).create();
  var r = alerteHebdoCreneaux();
  Logger.log('OK — alerte créneaux chaque lundi vers 7 h. Contrôle immédiat : ' + JSON.stringify(r));
}

// Analyse pure (testable) : renvoie { prives: [...], conflits: [...] }.
function analyserCreneaux_(rows, aujourdhui, horizonJours) {
  var x = new Date(+aujourdhui.slice(0, 4), +aujourdhui.slice(5, 7) - 1, +aujourdhui.slice(8, 10), 12);
  var depuis = Utilities.formatDate(new Date(x.getFullYear(), x.getMonth(), x.getDate() - 7, 12), 'Europe/Paris', 'yyyy-MM-dd');
  var jusqua = Utilities.formatDate(new Date(x.getFullYear(), x.getMonth(), x.getDate() + horizonJours, 12), 'Europe/Paris', 'yyyy-MM-dd');
  var prives = [], parJour = {};
  for (var i = 1; i < rows.length; i++) {
    var r = rows[i], statut = String(r[18] || '');
    if (statut === 'ANNULE' || statut === 'cancelled') continue;
    var cle = cleEspaceRow(r);
    if (!cle) continue;
    var per = periodeResa(r[11], r[10]);
    if (!per[0] || per[1] < depuis) continue;
    var qui = String((r[1] || '') + ' ' + (r[2] || r[3] || '')).trim();
    var lib = qui + ' (' + r[0] + ', ' + per[0] + (per[1] !== per[0] ? ' → ' + per[1] : '') + ', ' + (r[13] || '') + '-' + (r[14] || '') + ')';
    if (ESPACES_PRIVES[cle]) prives.push((r[7] || r[6]) + ' : ' + lib);
    var pl = plageLigne(r[11], r[13], r[14]);
    joursPeriode(per).forEach(function(jour) {
      if (jour < aujourdhui || jour > jusqua) return;
      var k = cle + '|' + jour;
      (parJour[k] = parJour[k] || []).push({ d: pl[0], f: pl[1], n: Math.max(1, parseInt(r[19], 10) || 1), lib: lib });
    });
  }
  var conflits = [];
  Object.keys(parJour).sort().forEach(function(k) {
    var cle = k.split('|')[0], jour = k.split('|')[1];
    var cap = infoEspace(cle).capacite, plages = parJour[k];
    // Une salle : deux réservations qui se chevauchent suffisent.
    var pic = cap > 1 ? picOccupation(plages, 0)
      : plages.reduce(function(m, p) {
          return Math.max(m, plages.filter(function(q) { return q.d < p.f && p.d < q.f; }).length);
        }, 0);
    if (pic > cap) conflits.push(cle + ' le ' + jour + ' : ' + pic + (cap > 1 ? ' personnes pour ' + cap + ' places' : ' réservations sur le même créneau')
      + '\n      ' + plages.map(function(p) { return p.lib; }).join('\n      '));
  });
  return { prives: prives, conflits: conflits };
}

function alerteHebdoCreneaux() {
  try {
    var rows = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Reservations').getDataRange().getValues();
    var auj = Utilities.formatDate(new Date(), 'Europe/Paris', 'yyyy-MM-dd');
    var a = analyserCreneaux_(rows, auj, 90);
    if (!a.prives.length && !a.conflits.length) return { ok: true, prives: 0, conflits: 0 };
    var corps = 'Bonjour,\n\nLe contrôle hebdomadaire des réservations du Génie a trouvé :\n\n';
    if (a.prives.length) corps += '1. Réservations sur un espace loué à l\'année (à annuler ou corriger dans l\'admin) :\n   - '
      + a.prives.join('\n   - ') + '\n\n';
    if (a.conflits.length) corps += (a.prives.length ? '2' : '1') + '. Créneaux réservés deux fois (90 prochains jours) :\n   - '
      + a.conflits.join('\n   - ') + '\n\n';
    corps += 'Admin : https://genie-montauban.fr/admin.html\n\nMessage automatique envoyé chaque lundi, seulement quand il y a quelque chose à corriger.';
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN, 'Génie — contrôle des créneaux : ' + (a.prives.length + a.conflits.length) + ' point(s) à corriger', corps);
    return { ok: true, prives: a.prives.length, conflits: a.conflits.length };
  } catch (err) { logErreur('alerteHebdoCreneaux', err); return { ok: false, error: err.message }; }
}
