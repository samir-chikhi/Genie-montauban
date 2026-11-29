# Installer l'équipe SEO pour TOUS vos sites (une fois, sur votre ordinateur)

Ce fichier n'est pas lu par Claude pendant le travail ; il sert à l'installation.

1. Copier le dossier `equipe-seo` (celui qui contient ce fichier) dans
   `C:\Users\<vous>\.claude\skills\` (Windows) ou `~/.claude/skills/` (Mac/Linux).
2. Ouvrir (ou créer) le fichier `C:\Users\<vous>\.claude\CLAUDE.md` et y coller :

```markdown
- Dès qu'une question ou une demande touche au SEO ou au référencement (Google,
  mots-clés, positions, trafic, Search Console, title/meta, contenus, maillage,
  backlinks, fiche Google, avis, GEO / visibilité dans les IA, audit, reporting),
  sur n'importe quel site : **lancer d'office le skill `equipe-seo`**, sans attendre
  qu'on le nomme. Livrables dans `seo/` du projet, rien publié sans validation.
```

3. Redémarrer Claude Code. Test : demander « comment améliorer mon référencement ? »
   dans n'importe quel projet → Claude doit annoncer qu'il lance `equipe-seo`.

Sessions cloud (claude.ai/code) : le dossier `~/.claude` y est effacé à chaque
session. Pour un dépôt donné, garder une copie dans `.claude/skills/equipe-seo/`
du dépôt (déjà fait pour Génie Montauban).
