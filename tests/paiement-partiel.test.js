// Paiement Stripe insuffisant pour L'Escale : créneau gardé, jamais de code porte.
// node tests/paiement-partiel.test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const lire = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

const demain = new Date(Date.now() + 86400000);
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');

function monde(jour) {
  const ligne = Array(31).fill('');
  Object.assign(ligne, { 0: 'ESC-1', 1: 'Test', 2: 'Client', 3: 'client@example.org', 7: 'Rousseau', 10: iso(jour),
    11: 'heure', 13: '00:00', 14: '23:59', 15: 12, 17: '3 h', 18: 'EN_ATTENTE', 26: 'EN_ATTENTE_PAIEMENT' });
  const rows = [Array(31).fill('entete'), ligne], mails = [], codes = [], erreurs = [];
  const props = { SWITCHBOT_ACTIF: 'oui', STRIPE_WHSECRET: 'secret-test' };
  const sheet = {
    getDataRange: () => ({ getValues: () => rows.map(r => r.slice()) }),
    getRange: (l, c) => { const o = { setValue: v => { rows[l - 1][c - 1] = v; return o; }, setBackground: () => o, setFontColor: () => o }; return o; }
  };
  const store = { getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } };
  const ctx = vm.createContext({ console, Date, JSON, Math, encodeURIComponent,
    PropertiesService: { getScriptProperties: () => store },
    SpreadsheetApp: { openById: () => ({ getSheetByName: () => sheet }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => 'Europe/Paris' },
    Utilities: { formatDate: (d, tz, f) => f === 'H' || f === 'HH' ? '10' : iso(d) },
    ScriptApp: { getProjectTriggers: () => ['rappelsVeille'].map(n => ({ getHandlerFunction: () => n })) },
    Logger: { log: () => {} } });
  vm.runInContext(lire('apps-script.gs'), ctx);
  vm.runInContext(lire('apps-script-stripe-webhook.gs'), ctx);
  vm.runInContext(lire('apps-script-switchbot.gs'), ctx);
  ctx.envoyerEmailSafe = (a, sujet, corps) => { mails.push({ a, sujet, corps }); return true; };
  ctx.logErreur = (ou, e) => erreurs.push(ou + ' : ' + e.message);
  ctx.remplacerEvenementCalendrier = () => {};
  ctx.sbCreerCode = () => { codes.push(1); return { code: '424242', nom: 'n' }; };
  ctx.sbSupprimerCode = () => {};
  const payer = (centimes, id) => ctx.stripeWebhook({ object: 'event', type: 'checkout.session.completed',
    data: { object: { id, payment_status: 'paid', amount_total: centimes, client_reference_id: 'ESC-1' } } }, { stripe_whsecret: 'secret-test' });
  return { ctx, rows, mails, codes, erreurs, payer };
}
const auClient = m => m.mails.filter(x => x.a === 'client@example.org');
const contientCode = m => m.mails.some(x => x.corps.includes('424242'));

// 1. 4 € payés sur 12 € : créneau gardé, solde demandé, aucun code
let m = monde(demain), r = m.payer(400, 'cs_1');
assert.strictEqual(r.partiel, 'ESC-1', JSON.stringify(r) + m.erreurs);
assert.strictEqual(m.rows[1][18], 'CONFIRME');
assert.strictEqual(m.rows[1][26], 'PAIEMENT_PARTIEL');
assert.ok(auClient(m)[0].corps.includes('8.00 €'));
const n = m.mails.length;
m.payer(400, 'cs_1');
assert.strictEqual(m.mails.length, n, 'rejeu Stripe : pas de second e-mail');
// 2. rappel de la veille : part, mais sans code
m.ctx.rappelsVeille();
assert.strictEqual(auClient(m).length, 2, 'rappel envoyé ' + m.erreurs);
assert.ok(/solde à régler/.test(auClient(m)[1].corps));
assert.ok(!contientCode(m) && !m.codes.length, 'aucun code la veille');
// 3. veille horaire du jour même : rien, puis le code dès que l'admin passe à PAYE
m = monde(new Date()); m.payer(400, 'cs_2');
m.ctx.veilleSwitchBot();
assert.ok(!contientCode(m) && !m.codes.length, 'aucun code le jour même');
m.rows[1][26] = 'PAYE';
m.ctx.veilleSwitchBot();
assert.ok(contientCode(m), 'code envoyé après régularisation ' + m.erreurs);
// 4. paiement complet : confirmé avec code
m = monde(demain); r = m.payer(1200, 'cs_3');
assert.strictEqual(r.confirme, 'ESC-1');
assert.ok(contientCode(m), 'code envoyé si tout est payé');
console.log('Paiement partiel : OK');
