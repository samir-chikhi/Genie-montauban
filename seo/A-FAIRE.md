# À faire — prochaine session sur le PC de Samir

Lu automatiquement au démarrage (hook `tools/install-equipe-seo.js`). Cocher au fur et à mesure.

- [ ] **Vérifier l'installation** : `~/.claude/skills/equipe-seo` présent et consigne dans
      `~/.claude/CLAUDE.md` (le hook le fait ; confirmer à Samir en une ligne).
- [ ] **Search Console** : Samir donne l'accès. Le plus simple, au choix :
      a) export CSV : search.google.com/search-console → propriété genie-montauban.fr →
         Performances → 3 derniers mois → Exporter → CSV (onglets Requêtes + Pages) → le déposer dans `seo/gsc/`
         (ne pas committer si des données sensibles : les requêtes ne le sont pas, OK) ;
      b) navigateur : Claude ouvre la Search Console avec le compte du site et lit Performances.
- [ ] Avec ces données : ligne de départ par page dans `seo/rapports/2026-11.md`,
      priorités recalculées dans `seo/requetes.md`, liste « titres vus mais peu cliqués » (dép. 5).
- [ ] Vérifier dans Search Console → Pages que les pages publiques sont indexées
      (et que les pages privées `noindex` ne le sont pas).
- [ ] Demander à Samir : 5 échanges clients réels + capture de la fiche Google + 10 derniers avis
      → refaire dép. 1 (`seo/contexte.md`) et dép. 8 (`seo/fiche-google.md`).
- [ ] Rappeler les annuaires (`seo/liens.md`) : qui a été contacté ?
- [ ] Ensuite, sur feu vert : enrichir `salles.html` (`seo/briefs/salles.md`), créer `domiciliation.html`
      (penser liste blanche du workflow + `PAGES` de `generate_seo.py`).

Fait le 29/11/2026 : titres + descriptions de 8 pages, 9 liens internes (voir `seo/journal.md`).
