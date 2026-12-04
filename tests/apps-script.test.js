/* Exécute apps-script.gs dans un faux environnement Apps Script
   pour vérifier réellement les sessions client et le verrou du webhook. */
const fs = require('fs'), vm = require('vm'), crypto = require('crypto');

const props = {};
const cache = {};
const mails = [];
const journal = [];

const sandbox = {
  PropertiesService: {
    getScriptProperties: () => ({
      getProperty: k => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = String(v); },
      deleteProperty: k => { delete props[k]; },
    }),
  },
  CacheService: {
    getScriptCache: () => ({
      get: k => (k in cache ? cache[k] : null),
      put: (k, v) => { cache[k] = String(v); },
      putAll: o => { Object.keys(o).forEach(k => { cache[k] = String(o[k]); }); },
      getAll: ks => { const o = {}; ks.forEach(k => { if (k in cache) o[k] = cache[k]; }); return o; },
    }),
  },
  Utilities: {
    getUuid: () => crypto.randomUUID(),
    DigestAlgorithm: { SHA_256: 'SHA_256' },
    computeDigest: (_a, txt) => Array.from(crypto.createHash('sha256').update(String(txt)).digest()),
    sleep: () => {},
    newBlob: (d) => { const b = Buffer.isBuffer(d) ? d : Buffer.from(Array.isArray(d) ? d : String(d)); return { getBytes: () => b, getDataAsString: () => b.toString('utf8') }; },
    gzip: blob => ({ getBytes: () => require('zlib').gzipSync(blob.getBytes()) }),
    ungzip: blob => { const b = require('zlib').gunzipSync(blob.getBytes()); return { getDataAsString: () => b.toString('utf8') }; },
    base64Encode: b => Buffer.from(b).toString('base64'),
    base64Decode: s => Buffer.from(s, 'base64'),
    formatDate: (d, _tz, f) => f.replace('yyyy', d.getFullYear()).replace('MM', String(d.getMonth() + 1).padStart(2, '0')).replace('dd', String(d.getDate()).padStart(2, '0')),
  },
  MailApp: { sendEmail: (...a) => mails.push(a), getRemainingDailyQuota: () => 100 },
  Logger: { log: m => journal.push(String(m)) },
  Session: { getScriptTimeZone: () => 'Europe/Paris', getActiveUser: () => ({ getEmail: () => 'test@example.com' }) },
  SpreadsheetApp: { openById: () => { throw new Error('feuille non simulée'); } },
  CalendarApp: { getCalendarById: () => null },
  ContentService: {
    MimeType: { JSON: 'JSON' },
    createTextOutput: t => ({ setMimeType: () => t }),
  },
  UrlFetchApp: { fetch: () => ({ getResponseCode: () => 200, getContentText: () => '{}' }) },
  ScriptApp: { newTrigger: () => ({ timeBased: () => ({ everyHours: () => ({ create() {} }) }) }) },
  console,
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(require('path').join(__dirname, '..', 'apps-script.gs'), 'utf8'), sandbox);

let ko = 0;
const t = (nom, condition) => {
  console.log(`  ${condition ? 'OK  ' : 'ÉCHEC'}  ${nom}`);
  if (!condition) ko++;
};

console.log('\n--- Sessions client ---');
const jeton = sandbox.creerSessionClient('Marie@Exemple.FR');
t('un jeton est délivré', typeof jeton === 'string' && jeton.length > 20);
t("le jeton résout l'email (normalisé en minuscules)",
  sandbox.emailDeSession(jeton) === 'marie@exemple.fr');
t('un jeton inconnu ne résout rien', sandbox.emailDeSession('n-importe-quoi') === null);
t('un jeton absent ne résout rien', sandbox.emailDeSession(null) === null);

let d = { clientToken: jeton, email: 'victime@autre.fr' };
t('accès accordé avec un jeton valide', sandbox.requireClient(d) === null);
t("l'email demandé est écrasé par celui de la session (pas d'usurpation)",
  d.email === 'marie@exemple.fr');

d = { email: 'victime@autre.fr' };                       // sans jeton
let r = sandbox.requireClient(d);
t('accès refusé sans jeton', r && r.error === 'NON_AUTORISE');

const sessions = JSON.parse(props.CLIENT_SESSIONS);
sessions[jeton].exp = Date.now() - 1000;                 // expiration forcée
props.CLIENT_SESSIONS = JSON.stringify(sessions);
t('accès refusé avec un jeton expiré', sandbox.emailDeSession(jeton) === null);

const j2 = sandbox.creerSessionClient('paul@exemple.fr');
t('la session expirée est purgée à la création suivante',
  !(jeton in JSON.parse(props.CLIENT_SESSIONS)));
t('la nouvelle session est bien enregistrée', sandbox.emailDeSession(j2) === 'paul@exemple.fr');

console.log('\n--- Verrou du webhook de paiement ---');
const notif = { eventType: 'Payment', data: { state: 'Authorized', amount: 5000 },
                metadata: { resaId: 'RES-1', type: 'reservation' } };

delete props.HELLOASSO_WEBHOOK_SECRET;
r = sandbox.haWebhook(notif, { whsecret: 'peu importe' });
t('refusé tant que le secret n\'est pas configuré', r.error === 'WEBHOOK_NON_CONFIGURE');

props.HELLOASSO_WEBHOOK_SECRET = 'secret-attendu';
r = sandbox.haWebhook(notif, {});
t('refusé sans secret dans l\'URL', r.error === 'NON_AUTORISE');
r = sandbox.haWebhook(notif, { whsecret: 'mauvais' });
t('refusé avec un mauvais secret', r.error === 'NON_AUTORISE');
r = sandbox.haWebhook(notif, { whsecret: 'secret-attendu' });
t('accepté avec le bon secret (échoue ensuite sur la feuille, ce qui est attendu)',
  r.error !== 'NON_AUTORISE' && r.error !== 'WEBHOOK_NON_CONFIGURE');

console.log('\n--- Limitation du lien magique ---');
let refus = 0;
for (let i = 0; i < 12; i++) {
  const res = sandbox.demanderLienMagique({ email: 'spam@exemple.fr' });
  if (res && res.error === 'TROP_DE_DEMANDES') refus++;
}
t('les demandes répétées finissent par être refusées', refus > 0);

console.log('\n--- Mot de passe admin ---');
t('un hash salé diffère du SHA-256 nu du mot de passe',
  sandbox.hashMotDePasseAdmin('secret', 'sel') !== sandbox.hashSha256('secret'));
t('le même sel redonne le même hash',
  sandbox.hashMotDePasseAdmin('secret', 'sel') === sandbox.hashMotDePasseAdmin('secret', 'sel'));
t('deux sels différents donnent deux hashs différents',
  sandbox.hashMotDePasseAdmin('secret', 'sel-a') !== sandbox.hashMotDePasseAdmin('secret', 'sel-b'));
t('la comparaison constante distingue bien deux valeurs',
  sandbox.comparaisonConstante('abc', 'abc') && !sandbox.comparaisonConstante('abc', 'abd')
  && !sandbox.comparaisonConstante('abc', 'ab'));

const mdpTest = sandbox.genererMotDePasseAdmin();
t('le mot de passe généré fait 20 caractères', mdpTest.length === 20);
props.ADMIN_PASSWORD_SALT = 'sel-de-test';
props.ADMIN_PASSWORD_HASH = sandbox.hashMotDePasseAdmin(mdpTest, 'sel-de-test');
delete cache['rl_adminlogin'];
r = sandbox.adminLogin({ password: mdpTest });
t('connexion admin acceptée avec le bon mot de passe (sans toucher au classeur)',
  r.success === true && typeof r.token === 'string');
delete cache['rl_adminlogin'];
r = sandbox.adminLogin({ password: 'mauvais' });
t('connexion admin refusée avec un mauvais mot de passe', r.success === false);
t('le hash admin ne descend plus dans le classeur',
  !/getSheetByName\('Config'\)[\s\S]{0,400}ADMIN_PASSWORD_HASH',\s*hash/.test(
    fs.readFileSync(require('path').join(__dirname, '..', 'apps-script.gs'), 'utf8')));

for (let i = 0; i < 10; i++) sandbox.adminLogin({ password: 'x' });
r = sandbox.adminLogin({ password: mdpTest });
t('les tentatives répétées sont bloquées même avec le bon mot de passe',
  r.error === 'TROP_DE_REQUETES');

console.log('\n--- Avis publics (GET_AVIS) ---');
const lignesAvis = [
  ['Horodatage','Note','Services','Ce qui a plu','À améliorer','Recommande','Prénom','Consentement','Approuvé'],
  ['2026-01-01', 5, 'Coworking', 'Lieu chaleureux', 'RIEN-INTERNE', 'Oui', 'Marie Dupont', 'Oui', 'Oui'],
  ['2026-01-02', 5, 'Salle',     'Très bien',      'RIEN-INTERNE', 'Oui', 'Paul',         'Oui', 'Non'],
  ['2026-01-03', 2, 'Salle',     'Bof',            'RIEN-INTERNE', 'Non', 'Jean',         'Oui', 'Oui'],
];
const ancienSS = sandbox.SpreadsheetApp.openById;
sandbox.SpreadsheetApp.openById = () => ({
  getSheetByName: nom => nom === 'Avis_Qualite'
    ? { getDataRange: () => ({ getValues: () => lignesAvis }) } : null,
});
delete cache['avis_publics'];
const avis = sandbox.getAvis();
t('seul l\'avis approuvé et bien noté est renvoyé',
  avis.success === true && avis.avis.length === 1);
t('le nom de famille n\'est pas publié', avis.avis[0].prenom === 'Marie');
t('la colonne interne « à améliorer » n\'est jamais renvoyée',
  JSON.stringify(avis.avis).indexOf('RIEN-INTERNE') === -1);
t('aucun horodatage ni consentement dans la réponse',
  JSON.stringify(avis.avis).indexOf('2026-01-01') === -1);
// Format réel du formulaire (29/09/2026) : colonne « Email Address » en B.
const lignesFormulaire = [
  ['Timestamp', 'Email Address', 'Note Globale', 'Services utilisés', 'Ce qui vous a satisfait',
   'Ce que nous pourrions améliorer', 'Recommanderiez-vous le Génie ?', 'Prénom', "Consentement d'affichage", 'Approuvé'],
  ['2026-05-06', 'anais@example.org', 5, 'Coworking', 'Bureau propre', 'RIEN-INTERNE', 'Oui, sans hésiter', 'anais', "Je consens", 'Oui'],
  ['2026-05-06', 'x@example.org',     5, 'Salle',     'Bien',          'RIEN-INTERNE', 'Oui',               'Paul',  '',            'Oui'],
];
sandbox.SpreadsheetApp.openById = () => ({
  getSheetByName: nom => nom === 'Avis_Qualite'
    ? { getDataRange: () => ({ getValues: () => lignesFormulaire }) } : null,
});
delete cache['avis_publics'];
const avis2 = sandbox.getAvis();
t('les colonnes sont retrouvées par leur titre (colonne Email insérée)',
  avis2.success === true && avis2.avis.length === 1 && avis2.avis[0].note === 5 && avis2.avis[0].temoignage === 'Bureau propre');
t('sans consentement, l\'avis n\'est pas publié', avis2.avis.every(a => a.prenom !== 'Paul'));
t('l\'email de l\'auteur n\'est jamais renvoyé', JSON.stringify(avis2.avis).indexOf('@') === -1);
sandbox.SpreadsheetApp.openById = ancienSS;

console.log('\n--- Liens magiques ---');
t('le jeton est stocké haché, jamais en clair',
  /appendRow\(\[hashSha256\(token\)/.test(
    fs.readFileSync(require('path').join(__dirname, '..', 'apps-script.gs'), 'utf8')));

console.log('\n--- Le classeur n\'est plus lu depuis le navigateur ---');
const accueil = fs.readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
t('la page d\'accueil ne contient plus l\'identifiant du classeur',
  accueil.indexOf('1mf3D2YGnpWpzufGOaLLaomxAkuzp0AiJY7RzcbpIq2w') === -1);
t('la page d\'accueil ne construit plus d\'URL vers un classeur',
  accueil.indexOf('docs.google.com/spreadsheets') === -1);
t('docs.google.com est retiré de la CSP de la page d\'accueil',
  accueil.split('\n')[5].indexOf('docs.google.com') === -1);
const pageAdmin = fs.readFileSync(require('path').join(__dirname, '..', 'admin.html'), 'utf8');
t('admin.html ne contient plus l\'identifiant du classeur',
  pageAdmin.indexOf('1mf3D2YGnpWpzufGOaLLaomxAkuzp0AiJY7RzcbpIq2w') === -1);
t('le mot de passe admin ne part plus dans l\'URL en temps normal',
  /method: 'POST'/.test(pageAdmin));
const conf = fs.readFileSync(require('path').join(__dirname, '..', '.mcp.json'), 'utf8');
t('aucune clé API en clair dans .mcp.json', conf.indexOf('21st_sk_') === -1);

console.log('\n--- Identifiants de salles ---');
t('« olympe » (ancien identifiant) est reconnu comme la salle gouges', sandbox.cleEspace('olympe') === 'gouges');
t('« Olympe de Gouges » est reconnu comme la salle gouges', sandbox.cleEspace('Olympe de Gouges') === 'gouges');
t('« Antoine Bourdelle » reste reconnu', sandbox.cleEspace('Antoine Bourdelle') === 'bourdelle');
t('un espace inconnu reste inconnu', sandbox.cleEspace('salle imaginaire') === null);

console.log('\n--- Paiement HelloAsso ---');
const fetchOrig = sandbox.UrlFetchApp.fetch;
const reponses = (codes) => {
  let n = 0;
  sandbox.UrlFetchApp.fetch = () => { const c = codes[Math.min(n++, codes.length - 1)];
    return { getResponseCode: () => c, getContentText: () => '{}' }; };
  return () => n;
};
let appels = reponses([429, 200]);
t('un 429 Cloudflare est retenté puis réussit',
  sandbox.haFetch('https://x', {}).getResponseCode() === 200 && appels() === 2);
appels = reponses([429]);
t('les 429 répétés abandonnent après 3 essais',
  sandbox.haFetch('https://x', {}).getResponseCode() === 429 && appels() === 3);
appels = reponses([400]);
t('une erreur 400 n\'est pas retentée',
  sandbox.haFetch('https://x', {}).getResponseCode() === 400 && appels() === 1);
sandbox.UrlFetchApp.fetch = fetchOrig;
appels = reponses([429]);
let diag = sandbox.testerHelloAsso();
t('diagnostic : identifiants absents signalés', /identifiants manquants/.test(diag));
props.HELLOASSO_CLIENT_ID = 'id-test'; props.HELLOASSO_CLIENT_SECRET = 'secret-test';
diag = sandbox.testerHelloAsso();
t('diagnostic : blocage Cloudflare (429) signalé', /^BLOQUE/.test(diag) && appels() === 1);
t('diagnostic : aucun secret dans le résultat', !/secret-test|id-test/.test(diag));
delete props.HELLOASSO_CLIENT_ID; delete props.HELLOASSO_CLIENT_SECRET;
sandbox.UrlFetchApp.fetch = fetchOrig;
// haCheckout : un nom trop court ne doit pas empêcher le paiement
props.HELLOASSO_CLIENT_ID = 'i'; props.HELLOASSO_CLIENT_SECRET = 's';
let corps = [];
sandbox.UrlFetchApp.fetch = (url, o) => {
  const rep = (c, b) => ({ getResponseCode: () => c, getContentText: () => b });
  if (/oauth2/.test(url)) return rep(200, '{"access_token":"tk","expires_in":1800}');
  const body = JSON.parse(o.payload); corps.push(body.payer);
  return body.payer.lastName ? rep(400, '{"errors":[{"message":"Votre nom est trop court"}]}')
                             : rep(200, '{"redirectUrl":"https://ha/pay","id":42}');
};
const co = sandbox.haCheckout({ id: 'R1', montant: 30, libelle: 'x', prenom: 'BIL', nom: 'B', email: 'a@b.fr' });
t('nom d\'une lettre : le champ n\'est pas envoyé et le lien est créé', co && co.url === 'https://ha/pay' && corps.length === 1 && !corps[0].lastName && corps[0].firstName === 'BIL');
corps = [];
sandbox.haCheckout({ id: 'R2', montant: 30, libelle: 'x', prenom: 'Marie', nom: 'Dupont', email: 'a@b.fr' });
t('un nom valable est bien transmis', corps[0].lastName === 'Dupont');
sandbox.UrlFetchApp.fetch = fetchOrig; delete props.HELLOASSO_CLIENT_ID; delete props.HELLOASSO_CLIENT_SECRET;
t("relance d'adhésion refusée sans email", sandbox.relancerPaiement({ id: 'ADH-1' }).error === 'CHAMPS_MANQUANTS');

console.log('\n--- Dates et heures lisibles dans les e-mails ---');
// Les Date doivent venir du bac à sable (instanceof Date entre deux contextes)
const dSheets = vm.runInContext('new Date(2026, 9, 14)', sandbox), hSheets = vm.runInContext('new Date(1899, 11, 30, 11, 0)', sandbox);
t('une date Sheets devient AAAA-MM-JJ', sandbox.dateISO(dSheets) === '2026-10-14');
t('une heure Sheets devient HH:MM (plus de « 30 Dec 1899 »)', sandbox.formaterHeure(hSheets) === '11:00');
t('une heure texte reste inchangée', sandbox.formaterHeure('14:30') === '14:30');
t('relance de paiement refusée sans email',
  sandbox.relancerPaiement({ id: 'RSV-1' }).error === 'CHAMPS_MANQUANTS');

// ── Cache des lectures (admin + disponibilités) ──
console.log('\n--- Cache des lectures ---');
{
  let lectures = 0;
  const lignes = [new Array(28).fill('titre')];
  const ligne = (id, statut, esp, date, hd, hf) => {
    const r = new Array(28).fill('');
    r[0] = id; r[6] = esp; r[10] = date; r[11] = 'heure'; r[13] = hd; r[14] = hf; r[18] = statut;
    return r;
  };
  lignes.push(ligne('R1', 'CONFIRME', 'Antoine Bourdelle', '2026-12-04', '09:00', '10:00'));
  lignes.push(ligne('R0', 'ANNULE', 'Antoine Bourdelle', '2026-12-04', '11:00', '12:00'));
  sandbox.SpreadsheetApp.openById = () => ({ getSheetByName: () => ({
    getDataRange: () => ({ getValues: () => { lectures++; return lignes; } }) }) });
  const jour = d => Object.values(d.occupations)[0]['2026-12-04'];
  const d1 = sandbox.getDisponibilites({ dateDebut: '2026-12-04' });
  const d2 = sandbox.getDisponibilites({ dateDebut: '2026-12-04' });
  t('dispo : le 2e appel est servi par le cache', lectures === 1 && JSON.stringify(d1) === JSON.stringify(d2));
  t('dispo : 9h-10h occupé, l\'annulée ignorée', JSON.stringify(jour(d1)) === '["09:00","09:30"]');
  t('dispo : filtre de dates respecté',
    Object.keys(sandbox.getDisponibilites({ dateDebut: '2026-12-05' }).occupations).length === 0);
  lignes.push(ligne('R2', 'CONFIRME', 'Antoine Bourdelle', '2026-12-04', '14:00', '15:00'));
  sandbox.donneesModifiees();
  const d3 = sandbox.getDisponibilites({ dateDebut: '2026-12-04' });
  t('dispo : une écriture invalide le cache', lectures === 2 && jour(d3).length === 4);
  const avant = lectures;
  sandbox.doGet({ parameter: { payload: JSON.stringify({ action: 'GET_PROFIL' }) } });
  sandbox.getDisponibilites({ dateDebut: '2026-12-04' });
  t('dispo : une simple lecture ne vide pas le cache', lectures === avant);
  sandbox.doGet({ parameter: { payload: JSON.stringify({ action: 'RESERVER' }) } });
  sandbox.getDisponibilites({ dateDebut: '2026-12-04' });
  t('dispo : une réservation (même refusée) vide le cache', lectures === avant + 1);
  const gros = { success: true, x: crypto.randomBytes(200000).toString('hex') };
  sandbox.ecrireCache_('gros', gros);
  t('cache : objet de plus de 100 Ko découpé puis relu à l\'identique',
    JSON.stringify(sandbox.lireCache_('gros')) === JSON.stringify(gros) && Number(cache['gros']) > 1);
  sandbox.SpreadsheetApp.openById = ancienSS;
}


// ── Statistiques (page admin + rapport du lundi) ──
console.log('\n--- Statistiques ---');
{
  const now = new Date(2026, 11, 7, 8, 0);   // lundi 7 déc. 2026
  const R = [
    { id: 'A', statut: 'confirmed', espace: 'bourdelle', date: '2026-12-03', nbHeures: '2', montant: '90', participants: '8', createdAt: '2026-12-01T10:00:00', email: 'a@x.fr', heureDebut: '09:00' },
    { id: 'A2', statut: 'confirmed', espace: 'bourdelle', date: '2026-12-03', nbHeures: '2', montant: '90', participants: '8', createdAt: '', email: 'a@x.fr', heureDebut: '09:00' },
    { id: 'B', statut: 'confirmed', espace: 'rousseau', date: '2026-11-20', nbHeures: '4', montant: '15', participants: '1', options: '', email: 'b@x.fr' },
    { id: 'C', statut: 'confirmed', espace: 'freinet', date: '2026-11-21', nbHeures: '3', montant: '150', options: 'Adhésion Génie (50€/an)', participants: '5', email: 'c@x.fr' },
    { id: 'D', statut: 'cancelled', espace: 'freinet', date: '2026-12-02', nbHeures: '3', montant: '100', email: 'd@x.fr', createdAt: '2026-12-03T09:00:00' },
    { id: 'E', statut: 'pending', espace: 'freinet', date: '2026-12-02', nbHeures: '3', montant: '100', email: 'e@x.fr' },
    { id: 'F', statut: 'confirmed', espace: 'gouges', date: '2026-12-10', nbHeures: '1', montant: '30', participants: '2', email: 'f@x.fr' },
    { id: 'G', statut: 'confirmed', espace: 'gouges', date: '2025-01-10', nbHeures: '1', montant: '30', email: 'g@x.fr' },
  ];
  const A = [{ statut: 'confirmed', date: String(new Date(2026, 11, 2, 15)) }, { statut: 'cancelled', date: '2026-12-02' }];
  const V = [[new Date(2026, 11, 5, 10), 'bureaux', '', 'mobile'], [new Date(2026, 10, 2), '', '', 'ordinateur'], [new Date(2024, 0, 1), 'salon', '', 'mobile']];
  const st = sandbox.statistiquesGenie_({ reservations: R, adhesions: A }, V, now);
  const dec = st.mois[11], nov = st.mois[10];
  t('stats : 12 mois, le dernier est le mois en cours', st.mois.length === 12 && dec.mois === '2026-12' && st.mois[0].mois === '2026-01');
  t('stats : doublon strict compté une fois, annulée et en attente exclues', dec.locations === 2 && dec.annulations === 1);
  t('stats : CA sans l\'adhésion prise avec la réservation, salles / coworking', nov.ca === 115 && nov.salles === 1 && nov.coworking === 1);
  t('stats : heures et personnes accueillies', dec.heures === 3 && dec.personnes === 10);
  t('stats : semaine = 7 derniers jours (locations, demandes, visites, adhésions, à venir)',
    st.semaine.locations === 1 && st.semaine.demandes === 2 && st.semaine.visites === 1 && st.semaine.adhesions === 1 && st.semaine.aVenir === 1);
  t('stats : visites par mois et par source (au-delà de 12 mois ignorées)',
    dec.visites === 1 && dec.mobile === 1 && nov.visites === 1 && st.sources.direct === 1 && !st.sources.salon);
  t('stats : par espace', st.parEspace.bourdelle.locations === 1 && st.parEspace.gouges.locations === 1);
  const html = sandbox.rapportStatsHtml_(JSON.parse(JSON.stringify(st)));
  t('rapport : HTML avec semaine, récap mensuel et graphiques',
    /7 derniers jours/.test(html) && /capitulatif mensuel/.test(html) && /Visites du site par mois/.test(html) && !/undefined|NaN/.test(html));
}
// ── Grille serveur V2026-12 (04/12/2026) ──
{
  const M = (e, h, p, n) => sandbox.calculerMontantServeur(e, h, p, n || 0);
  t('grille : Bourdelle 1 h / demi / journée au plein tarif', M('Antoine Bourdelle', 1, 'plein') === 45 && M('Antoine Bourdelle', 4, 'plein') === 150 && M('Antoine Bourdelle', 8, 'plein') === 250);
  t('grille : Bourdelle adhérent et locataire', M('Antoine Bourdelle', 4, 'adherent') === 90 && M('Antoine Bourdelle', 8, 'locataire') === 120);
  t('grille : Freinet, Gouges (alias olympe), Montessori', M('Célestin Freinet', 1, 'plein') === 30 && M('olympe', 4, 'adherent') === 60 && M('Maria Montessori', 8, 'locataire') === 70);
  t('grille : association de Villebourbon gratuite en salle', M('Antoine Bourdelle', 8, 'asso') === 0);
  t('grille : Rousseau semaine / mois, plus de prix à la demi-journée', M('Jean-Jacques Rousseau', 40, 'plein') === 90 && M('Jean-Jacques Rousseau', 160, 'adherent') === 180 && M('Jean-Jacques Rousseau', 4, 'plein') === null);
  t('grille : pas de gratuité association sur le coworking', M('Jean-Jacques Rousseau', 40, 'asso') === 60);
  t('grille : Lavoisier et Aristote non réservables en ligne', M('Antoine Lavoisier', 2, 'plein') === null && M('Aristote', 4, 'adherent') === null);
  t('grille : Louise Michel loué à l\'année, plus réservable (même avec tarif négocié)', M('Louise Michel', 3, 'plein', 10) === null && M('Louise Michel', 2, 'locataire') === null);
  t('grille : tarif négocié jamais au-dessus de la grille', M('Antoine Bourdelle', 2, 'plein', 60) === 90);
  t('grille : espaces hors grille toujours reconnus (chevauchements)', sandbox.cleEspace('Antoine Lavoisier') === 'lavoisier' && sandbox.cleEspace('Bureau Aristote') === 'aristote' && sandbox.cleEspace('Louise Michel') === 'michel');
  t('grille : capacité via infoEspace', sandbox.infoEspace('rousseau').capacite === 6 && sandbox.infoEspace('lavoisier').capacite === 1 && sandbox.infoEspace('inconnu') === null);
}
// ── Créneaux : périodes, chevauchements, alerte (04/12/2026) ──
{
  const L = (id, espace, date, type, hd, hf, statut, n, email) =>
    [id, 'P', 'N' + id, email || (id + '@x.fr'), '', '', espace, espace, 'reunion', 'plein', date, type, 1, hd, hf, 0, 0, '', statut || 'CONFIRME', n || 1];
  const H = ['entete'];
  const P = (a, b) => JSON.stringify(sandbox.periodeResa(a, b));
  t('période : heure = un jour', P('heure', '2026-12-10') === '["2026-12-10","2026-12-10"]');
  t('période : semaine = 7 jours', P('semaine', '2026-12-28') === '["2026-12-28","2027-01-03"]');
  t('période : mois = jusqu\'à la veille du mois suivant', P('mois', '2026-12-10') === '["2026-12-10","2027-01-09"]' && P('mois', '2027-01-31') === '["2027-01-31","2027-02-28"]');
  const rows = [H, L('A', 'Antoine Bourdelle', '2026-12-10', 'heure', '09:00', '12:00')];
  const nb = (r, cle, d, a, b) => sandbox.listerChevauchements(r, cle, d, a, b, {}).places;
  t('salle : créneau chevauchant indisponible', nb(rows, 'bourdelle', '2026-12-10', 11 * 60, 13 * 60) === 1);
  t('salle : créneau qui suit reste libre', nb(rows, 'bourdelle', '2026-12-10', 12 * 60, 13 * 60) === 0);
  t('salle : réservation annulée ne bloque pas', nb([H, L('B', 'Antoine Bourdelle', '2026-12-10', 'heure', '09:00', '12:00', 'ANNULE')], 'bourdelle', '2026-12-10', 600, 660) === 0);
  const mois = [H, L('M', 'Maria Montessori', '2026-12-01', 'mois', '', '')];
  t('bureau au mois : toute la période est bloquée', nb(mois, 'montessori', '2026-12-18', 600, 660) === 1 && nb(mois, 'montessori', '2027-01-01', 600, 660) === 0);
  const refus = sandbox.refusSiCreneauPris(mois, { espace: 'Maria Montessori', date: '2026-12-22', typeDuree: 'heure', heureDebut: '10:00', heureFin: '11:00' });
  t('admin : refus d\'une heure pendant un mois loué', !!refus && refus.code === 'CRENEAU_OCCUPE');
  const refus2 = sandbox.refusSiCreneauPris([H, L('X', 'Maria Montessori', '2026-12-16', 'heure', '10:00', '11:00')], { espace: 'Maria Montessori', date: '2026-12-14', typeDuree: 'semaine' });
  t('admin : refus d\'une semaine qui recouvre une heure déjà louée', !!refus2 && /16/.test(refus2.error));
  t('admin : « enregistrer quand même » reste possible', sandbox.refusSiCreneauPris(mois, { espace: 'Maria Montessori', date: '2026-12-22', typeDuree: 'heure', heureDebut: '10:00', heureFin: '11:00', forcer: true }) === null);
  const esc = [H, L('S1', 'rousseau', '2026-12-01', 'mois', '08:00', '19:00'), L('S2', 'rousseau', '2026-12-07', 'semaine', '08:00', '19:00', 'CONFIRME', 2)];
  for (let k = 1; k <= 3; k++) esc.push(L('E' + k, 'rousseau', '2026-12-09', 'heure', '09:00', '13:00'));
  t('Escale : abonnés au mois et à la semaine comptés chaque jour', nb(esc, 'rousseau', '2026-12-09', 600, 660) === 6);
  t('Escale : 6 places au plus fort, pas une de plus', nb(esc, 'rousseau', '2026-12-09', 14 * 60, 15 * 60) === 3);
  const an = sandbox.analyserCreneaux_([H,
    L('LM', 'Louise Michel', '2026-12-15', 'heure', '10:00', '12:00'),
    L('D1', 'Célestin Freinet', '2026-12-20', 'heure', '10:00', '12:00'),
    L('D2', 'Célestin Freinet', '2026-12-20', 'heure', '11:00', '13:00'),
    L('OK', 'Olympe de Gouges', '2026-12-20', 'heure', '10:00', '12:00'),
    L('V', 'Antoine Lavoisier', '2026-10-01', 'heure', '10:00', '12:00')], '2026-12-07', 90);
  t('alerte : réservation sur Louise Michel signalée (ancienne ignorée)', an.prives.length === 1 && /LM/.test(an.prives[0]));
  t('alerte : double réservation de salle signalée', an.conflits.length === 1 && /freinet le 2026-12-20/.test(an.conflits[0]));
  const an2 = sandbox.analyserCreneaux_(esc, '2026-12-07', 90);
  t('alerte : Escale à 6 personnes = pas d\'alerte', an2.conflits.length === 0);
  esc.push(L('E4', 'rousseau', '2026-12-09', 'heure', '10:00', '11:00'));
  t('alerte : Escale à 7 personnes = alerte', sandbox.analyserCreneaux_(esc, '2026-12-07', 90).conflits.length === 1);
}
console.log(`\n${ko === 0 ? 'TOUS LES TESTS PASSENT' : ko + ' TEST(S) EN ÉCHEC'}`);
process.exit(ko === 0 ? 0 : 1);
