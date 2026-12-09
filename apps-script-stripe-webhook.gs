/**
 * ════════════════════════════════════════════════════════════════════════
 *  PHASE 2 — Webhook Stripe pour « L'Escale du Génie » (coworking nomade)
 * ════════════════════════════════════════════════════════════════════════
 *
 *  ⚠ Ce fichier n'est PAS encore actif. Il faut, dans l'éditeur Apps Script :
 *     1. coller ce code à la fin de apps-script.gs (ou dans un fichier séparé
 *        du même projet) ;
 *     2. ajouter UNE ligne dans doPost (voir « BRANCHEMENT » plus bas) ;
 *     3. renseigner les propriétés du script (voir « PROPRIÉTÉS ») ;
 *     4. créer une NOUVELLE VERSION du déploiement (Déployer → Gérer les
 *        déploiements → ✏️ → Nouvelle version). L'URL /exec ne change pas.
 *     5. déclarer l'endpoint chez Stripe (voir DEPLOIEMENT-PHASE-2-STRIPE.md).
 *
 *  Apps Script n'expose PAS les en-têtes HTTP → impossible de vérifier la
 *  signature « Stripe-Signature ». On applique donc le même modèle que
 *  HelloAsso : un secret partagé dans l'URL de l'endpoint
 *      https://script.google.com/.../exec?stripe_whsecret=LE_SECRET
 *  et, si STRIPE_SECRET_KEY est fournie, une contre-vérification par appel
 *  API (on re-lit la session chez Stripe et on exige payment_status=paid).
 *
 * ────────────────────────────────────────────────────────────────────────
 *  PROPRIÉTÉS DU SCRIPT (Fichier → Paramètres du projet → Propriétés) :
 *
 *    STRIPE_WHSECRET        chaîne aléatoire de votre choix, recopiée à la
 *                           fin de l'URL de l'endpoint Stripe.
 *    STRIPE_SECRET_KEY      (recommandé) clé secrète LIVE « sk_live_… ».
 *                           Sert uniquement à re-vérifier la session.
 *    ESCALE_CODE_PORTE_RUE  code de la porte de rue (ex. « 1958 »).
 *    ESCALE_CODE_PORTE_INT  code de la porte intérieure (ex. « 42A »).
 *
 * ────────────────────────────────────────────────────────────────────────
 *  (19/10/2026 : le BRANCHEMENT ci-dessous est DÉJÀ fait dans apps-script.gs ;
 *   il ne reste qu'à coller ce fichier comme 2e fichier du projet.)
 *  BRANCHEMENT — dans doPost(e), juste après la ligne
 *      const data = JSON.parse(e.postData.contents);
 *  insérer :
 *
 *      // Webhook Stripe (L'Escale) : évènements « type: 'xxx.yyy' », pas d'action
 *      if (!data.action && typeof data.type === 'string' && data.object === 'event') {
 *        return ok(stripeWebhook(data, e && e.parameter));
 *      }
 *
 *  (Le test est volontairement étroit : un évènement Stripe a toujours
 *   object==='event' et type==='...'. Aucune requête du site n'a ces champs,
 *   donc les flux réservation / adhésion / admin existants sont intacts.)
 * ════════════════════════════════════════════════════════════════════════
 */

function stripeWebhook(evt, params) {
  try {
    // ── 1. Authentification par secret d'URL ────────────────────────────
    var attendu = PropertiesService.getScriptProperties().getProperty('STRIPE_WHSECRET');
    if (!attendu) {
      logErreur('stripeWebhook', new Error('STRIPE_WHSECRET absent : notification refusée'));
      return { success: false, error: 'WEBHOOK_NON_CONFIGURE' };
    }
    if (!params || String(params.stripe_whsecret || '') !== attendu) {
      logErreur('stripeWebhook', new Error('Notification Stripe refusée : secret absent ou incorrect'));
      return { success: false, error: 'NON_AUTORISE' };
    }

    // ── 2. On ne traite que le paiement abouti ─────────────────────────
    if (evt.type !== 'checkout.session.completed') {
      return { success: true, ignore: 'type=' + evt.type };
    }
    var session = (evt.data && evt.data.object) || {};
    var sessionId = String(session.id || '');
    if (!sessionId) return { success: true, ignore: 'session sans id' };

    // ── 3. Contre-vérification API (si la clé secrète est fournie) ──────
    var secretKey = PropertiesService.getScriptProperties().getProperty('STRIPE_SECRET_KEY');
    if (secretKey) {
      try {
        var resp = UrlFetchApp.fetch(
          'https://api.stripe.com/v1/checkout/sessions/' + encodeURIComponent(sessionId),
          { headers: { Authorization: 'Bearer ' + secretKey }, muteHttpExceptions: true });
        if (resp.getResponseCode() !== 200) {
          logErreur('stripeWebhook', new Error('Re-lecture session HTTP ' + resp.getResponseCode()));
          return { success: false, error: 'VERIF_API_ECHOUEE' };
        }
        session = JSON.parse(resp.getContentText());
      } catch (eApi) {
        logErreur('stripeWebhook/verifApi', eApi);
        return { success: false, error: 'VERIF_API_ERREUR' };
      }
    }
    if (String(session.payment_status || '') !== 'paid') {
      return { success: true, ignore: 'payment_status=' + session.payment_status };
    }

    // ── 4. Idempotence : Stripe rejoue ses évènements ──────────────────
    var ss = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
    var sheet = ss.getSheetByName('Reservations');
    if (!sheet) return { success: false, error: 'Onglet Reservations introuvable' };
    var rows = sheet.getDataRange().getValues();

    // ── 4bis. Paiement lié à un créneau choisi sur le site ──────────────
    // coworking-nomade.html réserve d'abord le créneau (RESERVER_ESCALE) puis
    // envoie le client chez Stripe avec client_reference_id=ESC-xxxxx.
    var refResa = String(session.client_reference_id || '');
    if (/^ESC-\d+$/.test(refResa)) {
      for (var k = 1; k < rows.length; k++) {
        if (String(rows[k][0]) !== refResa) continue;
        if (String(rows[k][26]) === 'PAYE') return { success: true, ignore: 'deja payee' };
        var ligneR = k + 1;
        var r = rows[k];
        var dateR = dateISO(r[10]), hDebR = formaterHeure(r[13]), hFinR = formaterHeure(r[14]);
        var attenduR = Number(r[15]) || 0;
        var payeR = Number(session.amount_total || 0) / 100;
        var emailR = String(r[3] || (session.customer_details || {}).email || '').trim();
        var wasAnnule = String(r[18]) === 'ANNULE';

        // VERROU MONTANT : Stripe Payment Link = quantité modifiable par le client.
        // Payé < attendu (ex. 1 h réglée au lieu de 3 h) → le créneau reste bloqué
        // mais NI confirmation NI code d'accès : on demande le solde.
        if (attenduR > 0 && payeR < attenduR - 0.5) {
          if (String(r[24]) === sessionId) return { success: true, ignore: 'paiement partiel deja traite' };
          var soldeR = attenduR - payeR;
          sheet.getRange(ligneR, 19).setValue('CONFIRME');   // créneau gardé (pas libéré par l'expiration)
          sheet.getRange(ligneR, 25).setValue(sessionId);
          sheet.getRange(ligneR, 27).setValue('PAIEMENT_PARTIEL').setBackground('#FFE8A1').setFontColor('#7A5B00');
          sheet.getRange(ligneR, 28).setValue(String(session.receipt_url || ''));
          sheet.getRange(ligneR, 23).setValue(new Date().toISOString());
          if (emailR) {
            envoyerEmailSafe(emailR,
              '⚠️ L\'Escale du Génie — il reste ' + soldeR.toFixed(2) + ' € à régler (' + refResa + ')',
              'Bonjour ' + (r[1] || '') + ',\n\n' +
              'Nous avons bien reçu ' + payeR.toFixed(2) + ' € pour votre créneau du ' + formaterDate(dateR) +
              ' (' + hDebR + ' → ' + hFinR + '), mais ce créneau est à ' + attenduR.toFixed(2) + ' €.\n' +
              'Il reste donc ' + soldeR.toFixed(2) + ' € à régler. Votre place est gardée ; les codes d\'accès ' +
              'vous seront envoyés dès le solde reçu.\n\n' +
              'Le plus simple : répondez à ce message ou appelez le ' + CONFIG.TEL + ', nous vous envoyons le lien du solde.\n' +
              'Référence : ' + refResa + '\n\n' + CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE);
          }
          envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
            '⚠️ L\'Escale — PAIEMENT PARTIEL — ' + formaterDate(dateR) + ' ' + hDebR + ' — ' + r[1] + ' ' + r[2],
            'Paiement Stripe INSUFFISANT pour L\'Escale du Génie :\n\n' +
            'Créneau  : ' + formaterDate(dateR) + ' ' + hDebR + ' → ' + hFinR + '\n' +
            'Formule  : ' + r[17] + '\nPayé     : ' + payeR.toFixed(2) + ' EUR sur ' + attenduR.toFixed(2) + ' EUR\n' +
            'Solde dû : ' + soldeR.toFixed(2) + ' EUR\n' +
            'Client   : ' + r[1] + ' ' + r[2] + ' (' + (emailR || '—') + ')\n' +
            'Référence: ' + refResa + '\n\n' +
            'Créneau gardé, AUCUN code d\'accès envoyé, client prévenu par e-mail.\n' +
            'Pour régulariser : encaisser le solde, puis passer la ligne en paymentState=PAYE ' +
            '(ou rembourser dans Stripe et annuler la réservation).');
          return { success: true, ok: true, partiel: refResa };
        }

        sheet.getRange(ligneR, 19).setValue('CONFIRME');
        sheet.getRange(ligneR, 25).setValue(sessionId);
        sheet.getRange(ligneR, 27).setValue('PAYE').setBackground('#D4EDDA').setFontColor('#155724');
        sheet.getRange(ligneR, 28).setValue(String(session.receipt_url || ''));
        sheet.getRange(ligneR, 23).setValue(new Date().toISOString());
        remplacerEvenementCalendrier(sheet, ligneR, r[23], 'L\'Escale (Rousseau)', dateR, hDebR, hFinR,
          r[1] + ' ' + r[2], refResa, emailR, true);

        var props2 = PropertiesService.getScriptProperties();
        var cRue = props2.getProperty('ESCALE_CODE_PORTE_RUE') || '(code porte de rue — à communiquer)';
        var cInt = props2.getProperty('ESCALE_CODE_PORTE_INT') || '(code porte intérieure — à communiquer)';
        // Code personnel SwitchBot si activé (apps-script-switchbot.gs), sinon code fixe.
        if (typeof sbCodePourLigne === 'function') {
          var cPerso = null;
          try { cPerso = sbCodePourLigne(r); } catch (eSb) { logErreur('stripeWebhook/switchbot', eSb); }
          if (cPerso) cInt = cPerso + ' puis ✓ (code personnel, actif 15 min avant et jusqu\'à 15 min après votre créneau)';
          // Plus de code fixe en secours : l'équipe est alertée et envoie le code.
          else if (typeof sbActif === 'function' && sbActif()) cInt = 'votre code personnel vous est envoyé par e-mail très vite (léger retard technique)';
        }
        if (emailR) {
          envoyerEmailSafe(emailR,
            '✅ L\'Escale du Génie — c\'est réservé le ' + formaterDate(dateR) + ' à ' + hDebR,
            'Bonjour ' + (r[1] || '') + ',\n\n' +
            'Votre paiement est bien reçu. Votre place à L\'Escale du Génie est confirmée.\n\n' +
            '• Date      : ' + formaterDate(dateR) + '\n' +
            '• Horaire   : ' + hDebR + ' → ' + hFinR + '\n' +
            '• Formule   : ' + r[17] + '\n' +
            '• Montant   : ' + payeR.toFixed(2) + ' EUR\n' +
            '• Référence : ' + refResa + '\n\n' +
            'ACCÈS (espace Jean-Jacques Rousseau, 1er étage) :\n' +
            '   – Porte de rue     : ' + cRue + '\n' +
            '   – Porte intérieure : ' + cInt + '\n\n' +
            'Prenez une place libre dans l\'espace ouvert, servez-vous un thé, installez-vous.\n\n' +
            (typeof escaleDemandePiece === 'function' ? escaleDemandePiece(refResa) : '') +
            'Première venue ? Pensez à régler l\'adhésion à l\'association\n' +
            '(elle couvre l\'assurance, se prend une fois pour l\'année) :\n' +
            CONFIG.URL_SITE + '/adherer.html\n\n' +
            'Annulation possible jusqu\'à 48 h avant → avoir valable un an.\n' +
            'Une question ? ' + CONFIG.TEL + '\n\n' +
            CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE);
        }
        var alerte = (Math.abs(payeR - attenduR) > 0.5 ? '\n⚠️ MONTANT : payé ' + payeR.toFixed(2) + ' € pour ' + attenduR.toFixed(2) + ' € attendus (vérifier la quantité Stripe).' : '') +
                     (wasAnnule ? '\n⚠️ Le créneau avait expiré avant le paiement : vérifier qu\'il est toujours libre.' : '');
        envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
          '💳 L\'Escale — ' + formaterDate(dateR) + ' ' + hDebR + ' — ' + r[1] + ' ' + r[2],
          'Paiement Stripe encaissé pour L\'Escale du Génie :\n\n' +
          'Créneau  : ' + formaterDate(dateR) + ' ' + hDebR + ' → ' + hFinR + '\n' +
          'Formule  : ' + r[17] + '\nMontant  : ' + payeR.toFixed(2) + ' EUR\n' +
          'Client   : ' + r[1] + ' ' + r[2] + ' (' + (emailR || '—') + ')\n' +
          'Référence: ' + refResa + '\n' + alerte);
        return { success: true, ok: true, confirme: refResa };
      }
      // référence inconnue : on retombe sur l'enregistrement générique ci-dessous
    }

    var idResa = 'STRIPE-' + sessionId;
    for (var i = 1; i < rows.length; i++) {
      if (String(rows[i][0]) === idResa) return { success: true, ignore: 'deja enregistree' };
    }

    // ── 5. Données du paiement ────────────────────────────────────────
    var cd        = session.customer_details || {};
    var email     = String(cd.email || session.customer_email || '').trim();
    var nomComplet = String(cd.name || '').trim();
    var prenom = nomComplet, nom = '';
    var sp = nomComplet.indexOf(' ');
    if (sp > 0) { prenom = nomComplet.slice(0, sp); nom = nomComplet.slice(sp + 1); }
    var montantEur = Number(session.amount_total || 0) / 100;
    var libelle = libelleFormuleEscale(montantEur);
    var recu = String(session.receipt_url || '');   // souvent vide sur Checkout ; le reçu carte part automatiquement
    var now = new Date().toISOString();
    var dateStr = now.split('T')[0];

    // ── 6. Enregistrement (ligne « réservation » allégée) ─────────────
    // Colonnes Reservations : id, prenom, nom, email, tel, orga, espace,
    // nomEspace, usage, profil, date, typeDuree, nbHeures, heureDebut,
    // heureFin, montant, montantBase, options, statut, participants, objet,
    // createdAt, updatedAt, calendarEventId, checkoutIntentId, paymentUrl,
    // paymentState, paymentReceiptUrl
    sheet.appendRow([
      idResa, prenom, nom, email, '', '',
      'rousseau', 'Jean-Jacques Rousseau',
      'nomade', 'escale',
      dateStr, 'forfait', '', '', '',
      montantEur, montantEur,
      libelle, 'CONFIRME', 1,
      'L\'Escale du Génie — paiement Stripe ' + sessionId,
      now, now, '',
      sessionId, '', 'PAYE', recu
    ]);
    var ligne = sheet.getLastRow();
    sheet.getRange(ligne, 27).setBackground('#D4EDDA').setFontColor('#155724'); // paymentState

    // ── 7. E-mail client : confirmation + codes d'accès ───────────────
    var props = PropertiesService.getScriptProperties();
    var codeRue = props.getProperty('ESCALE_CODE_PORTE_RUE') || '(code porte de rue — à communiquer)';
    var codeInt = props.getProperty('ESCALE_CODE_PORTE_INT') || '(code porte intérieure — à communiquer)';
    // Code personnel SwitchBot : carnet = 6 mois, achat sans créneau = 7 jours.
    if (typeof sbCodeDuree === 'function' && sbActif()) {
      var carnet = /Carnet/.test(libelle), sbD = null;
      try { sbD = sbCodeDuree(idResa, carnet ? 182 : 7); } catch (eSb) { logErreur('stripeWebhook/switchbot carnet', eSb); }
      codeInt = sbD
        ? sbD.code + ' puis ✓ (code personnel, valable jusqu\'au ' + formaterDate(Utilities.formatDate(sbD.fin, Session.getScriptTimeZone(), 'yyyy-MM-dd'))
          + ' — merci de ne pas le communiquer)'
        : 'votre code personnel vous est envoyé par e-mail très vite (léger retard technique)';
    }

    if (email) {
      envoyerEmailSafe(email,
        '✅ L\'Escale du Génie — c\'est réservé (' + libelle + ')',
        'Bonjour ' + (prenom || '') + ',\n\n' +
        'Votre paiement est bien reçu. Votre place à L\'Escale du Génie est confirmée.\n\n' +
        '• Formule   : ' + libelle + '\n' +
        '• Montant   : ' + montantEur.toFixed(2) + ' EUR\n' +
        '• Référence : ' + sessionId + '\n\n' +
        'ACCÈS (espace Jean-Jacques Rousseau, 1er étage) :\n' +
        '   – Porte de rue     : ' + codeRue + '\n' +
        '   – Porte intérieure : ' + codeInt + '\n\n' +
        'Horaires : lun–ven 8h–19h, sam 9h–17h. Prenez une place libre dans\n' +
        'l\'espace ouvert, servez-vous un thé, installez-vous.\n\n' +
        'Première venue ? Pensez à régler l\'adhésion à l\'association\n' +
        '(elle couvre l\'assurance, se prend une fois pour l\'année) :\n' +
        CONFIG.URL_SITE + '/adherer.html\n\n' +
        'Annulation possible jusqu\'à 48 h avant → avoir valable un an.\n' +
        'Une question ? ' + CONFIG.TEL + '\n\n' +
        CONFIG.NOM_LIEU + ' · ' + CONFIG.ADRESSE);
    }

    // ── 8. E-mail admin ──────────────────────────────────────────────
    envoyerEmailSafe(CONFIG.EMAIL_ADMIN,
      '💳 L\'Escale — ' + libelle + ' — ' + (nomComplet || email || 'client'),
      'Paiement Stripe encaissé pour L\'Escale du Génie :\n\n' +
      'Formule  : ' + libelle + '\n' +
      'Montant  : ' + montantEur.toFixed(2) + ' EUR\n' +
      'Client   : ' + (nomComplet || '—') + '\n' +
      'Email    : ' + (email || '—') + '\n' +
      'Session  : ' + sessionId + '\n\n' +
      'Ligne ajoutée dans l\'onglet Reservations (id ' + idResa + ').\n' +
      'Le client a reçu la confirmation + les codes d\'accès par e-mail.');

    return { success: true, ok: true, cree: idResa };
  } catch (err) {
    logErreur('stripeWebhook', err);
    return { success: false, error: 'ERREUR_SERVEUR', message: err.message };
  }
}

/**
 * Retrouve le nom de la formule L'Escale à partir du montant payé (EUR).
 * Heure 4 · Demi-journée 9 · Journée 15 · Carnet 10 journées 140.
 */
function libelleFormuleEscale(montantEur) {
  var m = Math.round(Number(montantEur) * 100);
  if (m === 400)   return 'L\'Escale — Coworking à l\'heure';
  if (m === 900)   return 'L\'Escale — Demi-journée';
  if (m === 1500)  return 'L\'Escale — Journée';
  if (m === 14000) return 'L\'Escale — Carnet 10 journées';
  return 'L\'Escale — Coworking (' + Number(montantEur).toFixed(2) + ' €)';
}

/**
 * ════════════════════════════════════════════════════════════════════════
 *  SYNCHRONISATION STRIPE PAR INTERROGATION (déc. 2026)
 * ════════════════════════════════════════════════════════════════════════
 *  Apps Script répond toujours aux POST par une redirection 302 ; Stripe ne
 *  suit pas les redirections et compte chaque notification en échec, puis
 *  désactive l'endpoint (alerte Stripe du 03/12/2026). On n'attend donc plus
 *  Stripe : toutes les 5 minutes, le script lui demande les sessions Checkout
 *  payées et les passe au même traitement que le webhook (stripeWebhook),
 *  qui est idempotent (PAYE / STRIPE-<id> déjà présents → ignoré).
 *  Requiert la propriété STRIPE_SECRET_KEY (clé secrète ou restreinte en
 *  lecture « Checkout Sessions »).
 *  Mise en place : exécuter UNE fois installerSynchroStripe() dans l'éditeur.
 */
function stripeSynchroniser() {
  var props = PropertiesService.getScriptProperties();
  var cle = props.getProperty('STRIPE_SECRET_KEY');
  var secret = props.getProperty('STRIPE_WHSECRET');
  if (!cle || !secret) {
    logErreur('stripeSynchroniser', new Error('STRIPE_SECRET_KEY ou STRIPE_WHSECRET absent'));
    return { success: false };
  }
  var traites = 0, maintenant = Math.floor(Date.now() / 1000);
  try {
    // Fenêtre : depuis la dernière synchro moins 1 h de recouvrement.
    // Première fois : à partir du 03/12/2026 12:00 UTC, juste avant la mise
    // en service de l'endpoint webhook (les paiements antérieurs ne sont pas
    // retraités, pour ne pas renvoyer de codes à d'anciens clients).
    var depuis = Number(props.getProperty('STRIPE_SYNC_DEPUIS')) || 1796302800;
    var apres = '', encore = true, pages = 0;
    while (encore && pages < 10) {
      var url = 'https://api.stripe.com/v1/checkout/sessions?limit=100&status=complete'
        + '&created[gte]=' + (depuis - 3600) + (apres ? '&starting_after=' + encodeURIComponent(apres) : '');
      var resp = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + cle }, muteHttpExceptions: true });
      if (resp.getResponseCode() !== 200) {
        logErreur('stripeSynchroniser', new Error('API Stripe HTTP ' + resp.getResponseCode() + ' : ' + resp.getContentText().slice(0, 200)));
        return { success: false };
      }
      var page = JSON.parse(resp.getContentText());
      (page.data || []).forEach(function (s) {
        if (s.payment_status !== 'paid') return;
        var res = stripeWebhook({ object: 'event', type: 'checkout.session.completed', data: { object: s } },
                                { stripe_whsecret: secret });
        if (res && res.ok) traites++;
        if (res && res.success === false) logErreur('stripeSynchroniser', new Error(s.id + ' : ' + (res.error || '?')));
      });
      encore = !!page.has_more && page.data && page.data.length;
      if (encore) apres = page.data[page.data.length - 1].id;
      pages++;
    }
    props.setProperty('STRIPE_SYNC_DEPUIS', String(maintenant));
    if (traites && typeof donneesModifiees === 'function') donneesModifiees();
    return { success: true, traites: traites };
  } catch (err) {
    logErreur('stripeSynchroniser', err);
    return { success: false };
  }
}

// À lancer une fois depuis l'éditeur (Exécuter) : déclencheur toutes les 5 min.
function installerSynchroStripe() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'stripeSynchroniser') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('stripeSynchroniser').timeBased().everyMinutes(5).create();
  return stripeSynchroniser();
}

// Vérification sans rien écrire : liste les sessions payées que la synchro
// traiterait (inconnues du classeur). À lancer avant installerSynchroStripe().
function testerSynchroStripe() {
  var props = PropertiesService.getScriptProperties();
  var cle = props.getProperty('STRIPE_SECRET_KEY');
  if (!cle) { Logger.log('STRIPE_SECRET_KEY absent'); return; }
  var depuis = (Number(props.getProperty('STRIPE_SYNC_DEPUIS')) || 1796302800) - 3600;
  var resp = UrlFetchApp.fetch('https://api.stripe.com/v1/checkout/sessions?limit=100&status=complete&created[gte]=' + depuis,
    { headers: { Authorization: 'Bearer ' + cle }, muteHttpExceptions: true });
  Logger.log('API Stripe HTTP ' + resp.getResponseCode());
  if (resp.getResponseCode() !== 200) { Logger.log(resp.getContentText().slice(0, 300)); return; }
  var ids = {}, rows = SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID).getSheetByName('Reservations').getDataRange().getValues();
  rows.forEach(function (r) { ids[String(r[0])] = String(r[26]); });
  JSON.parse(resp.getContentText()).data.forEach(function (s) {
    var ref = String(s.client_reference_id || ''), connu = (/^ESC-/.test(ref) && ids[ref] === 'PAYE') || ids['STRIPE-' + s.id];
    Logger.log((connu ? 'DÉJÀ TRAITÉE  ' : 'À TRAITER     ') + new Date(s.created * 1000).toISOString() + '  '
      + (s.amount_total / 100) + ' €  ' + ((s.customer_details || {}).email || '') + '  ' + (ref || s.id) + '  ' + s.payment_status);
  });
}
