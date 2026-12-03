# À faire — équipe SEO Génie Montauban

Lu automatiquement au démarrage (hook `tools/install-equipe-seo.js`). Mis à jour le 03/12/2026.

## Fait
- [x] Installation de l'équipe SEO (skill + consigne globale ; doublon de consigne corrigé).
- [x] Titres + descriptions : passe faite le 03/12 sur `main` avec les vraies données Search Console
      (commit 7bf49d8 et précédents). Elle remplace mes propositions du 29/11 (conflits résolus en sa faveur).
- [x] Maillage interne : salles 2→7, le-projet 1→4, bureau-prive 3→5 (PR #43).
- [x] `salles.html` : FAQ de 8 questions + JSON-LD FAQPage, faits issus du site et des CGV (PR #43).
- [x] PR #43 fusionnée dans `main` le 03/12/2026 (commit 9ed6eab), après correction du JSON-LD
      d'`academie.html` : le nom de l'organisation avait été remplacé par le titre de la page (25dd8e2).
      Départ du compteur de 90 jours pour le maillage et la FAQ salles : 03/12/2026 → bilan début mars 2027.

- [x] Search Console → Pages vérifié le 03/12/2026 : les 20 URL du sitemap sont indexées (24 au total
      avec le PDF d'adhésion et les sous-domaines lafabrique / turbine). Aucune page privée indexée.
      Les 18 « non indexées » sont normales : 7 redirections http/www, 9 noindex volontaires
      (reservation.html et ses variantes, inscription, espace-membres, reglement-interieur-formation),
      index.html canonique vers /, PDF en http. Rien à corriger.
- [x] SEO autonome autorisé par Samir le 03/12/2026 : règles et prompt dans `seo/tache-seo-autonome.md`.

## Reste — il faut Samir
- [ ] **Créer la tâche planifiée `seo-autonome-genie`** (jeudi 9h) : sa création automatique a été
      refusée par la sécurité de Claude. Voir `seo/tache-seo-autonome.md`.
- [ ] **Sauvegarder les chiffres Search Console** : la session PC les a lus mais ne les a pas gardés.
      Exporter Performances → 3 mois → CSV (Requêtes + Pages) dans `seo/gsc/`, ou, en session PC,
      demander « enregistre la ligne de départ Search Console dans seo/rapports/2026-12.md ».
      Sans eux : pas de verdict à 90 jours possible.
- [ ] Search Console → Pages : vérifier que les pages publiques sont indexées et pas les privées.
- [ ] **Domiciliation** : la page n'est pas créée car aucun prix ni condition n'est publié. Donner :
      prix, public (adhérents seulement ?), contenu (courrier, réexpédition), et **vérifier l'agrément
      préfectoral** obligatoire pour domicilier des entreprises (art. L123-11-3 du Code de commerce) ;
      domicilier des associations adhérentes n'y est pas soumis. Retirer « domiciliation » des pages
      tant que ce point n'est pas tranché si l'agrément manque.
- [ ] 5 échanges clients réels + capture de la fiche Google → refaire dép. 1 et dép. 8.
      (Avis : le questionnaire du lendemain et les liens « Donner mon avis » sont en place depuis le 02-03/12.)
- [ ] Annuaires (`seo/liens.md`) : lesquels ont été contactés ?
