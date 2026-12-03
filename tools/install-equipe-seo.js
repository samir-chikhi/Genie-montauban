#!/usr/bin/env node
// Lancé automatiquement au démarrage de chaque session Claude Code (hook SessionStart,
// .claude/settings.json). Installe / met à jour l'équipe SEO pour TOUS les projets :
//  1. copie .claude/skills/equipe-seo  ->  ~/.claude/skills/equipe-seo
//  2. ajoute la consigne « SEO → lancer equipe-seo d'office » à ~/.claude/CLAUDE.md
//  3. rappelle à Claude ce qui reste à faire (seo/A-FAIRE.md), s'il existe.
// Idempotent, silencieux si tout est à jour, ne bloque jamais la session.
const fs = require('fs');
const path = require('path');
const os = require('os');

const projet = process.env.CLAUDE_PROJECT_DIR || path.resolve(__dirname, '..');
const src = path.join(projet, '.claude', 'skills', 'equipe-seo');
const home = path.join(os.homedir(), '.claude');
const dst = path.join(home, 'skills', 'equipe-seo');
const userMd = path.join(home, 'CLAUDE.md');
const MARQUEUR = '<!-- equipe-seo:auto -->';
const REGLE = `\n${MARQUEUR}
- Dès qu'une question ou une demande touche au SEO ou au référencement (Google,
  mots-clés, positions, trafic, Search Console, title/meta, contenus, maillage,
  backlinks, fiche Google, avis, GEO / visibilité dans les IA, audit, reporting),
  sur n'importe quel site : **lancer d'office le skill \`equipe-seo\`**, sans attendre
  qu'on le nomme. Livrables dans \`seo/\` du projet, rien publié sans validation.
`;

const msgs = [];
function copie(a, b) {
  fs.mkdirSync(b, { recursive: true });
  for (const e of fs.readdirSync(a, { withFileTypes: true })) {
    const pa = path.join(a, e.name), pb = path.join(b, e.name);
    if (e.isDirectory()) copie(pa, pb); else fs.copyFileSync(pa, pb);
  }
}
try {
  if (fs.existsSync(src)) {
    const lire = p => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '');
    const neuf = !fs.existsSync(dst);
    const aJour = !neuf && fs.readdirSync(path.join(src, 'departements')).every(f =>
      lire(path.join(src, 'departements', f)) === lire(path.join(dst, 'departements', f))) &&
      lire(path.join(src, 'SKILL.md')) === lire(path.join(dst, 'SKILL.md'));
    if (!aJour) { copie(src, dst); msgs.push(neuf ? 'Skill equipe-seo installé pour tous les projets (~/.claude/skills).' : 'Skill equipe-seo mis à jour dans ~/.claude/skills.'); }
  }
  const md = fs.existsSync(userMd) ? fs.readFileSync(userMd, 'utf8') : '';
  if (!md.includes(MARQUEUR) && !md.includes("lancer d'office le skill `equipe-seo`")) {
    fs.mkdirSync(home, { recursive: true });
    fs.writeFileSync(userMd, (md || '# Consignes personnelles (tous projets)\n') + REGLE);
    msgs.push('Consigne « SEO → equipe-seo d\'office » ajoutée à ~/.claude/CLAUDE.md.');
  }
  const todo = path.join(projet, 'seo', 'A-FAIRE.md');
  if (fs.existsSync(todo) && /- \[ \]/.test(fs.readFileSync(todo, 'utf8'))) {
    msgs.push('Tâches SEO en attente : lire seo/A-FAIRE.md et les proposer à Samir dès le début de la session.');
  }
} catch (e) {
  msgs.push('Installation equipe-seo : échec (' + e.message + ').');
}
if (msgs.length) console.log('[equipe-seo] ' + msgs.join(' '));
process.exit(0);
