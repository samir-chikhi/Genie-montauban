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
      Tâche planifiée `seo-autonome-genie` créée le 03/12/2026 : chaque jeudi 9h, 1er run le 10/12/2026.
- [x] Run SEO autonome n° 1 (03/12/2026) : chiffres Search Console enregistrés dans `seo/gsc/2026-12-03.md`
      (ligne de départ des verdicts de mars 2027) ; indexation OK ; 20 pages du sitemap en 200, title,
      description, H1, canonical OK, aucun lien interne cassé ; JSON-LD corrigé (vrai nom « Génie Montauban »
      au lieu de slogans) sur index, bureau-prive, salles, entreprendre.

- [x] `seminaire.html` publiée le 03/12/2026 (formule validée par Samir) : 25 pers., salle Bourdelle,
      repas Cantine Pop' 20 €/pers., café compris → 750 € la journée, 650 € la demi-journée ; lien depuis
      salles.html. Cible « séminaire montauban ». Verdict à 90 jours : début mars 2027.

## En attente — règle des 90 jours (pas de retouche de contenu avant mars 2027)
Toutes les pages du sitemap sauf cgv, confidentialité, mentions légales et règlement ont été retouchées
le 29/11 ou le 03/12. Les runs hebdo jusqu'à fin février se limitent au relevé GSC, aux contrôles
techniques et aux erreurs manifestes. Pistes pour mars 2027 (données GSC du 03/12) :
- `bureau-prive.html` : 1 681 affichages, CTR 0,8 %, pos. 9,6 ; « location bureaux montauban » 224 affichages, 0 clic.
- `entreprendre.html` : « création entreprise montauban » 56 affichages, pos. 37 → contenu à renforcer.
- « séminaire montauban » (33 affichages, pos. 36,5) : aucune page ; il faut d'abord une offre séminaire réelle.
- Descriptions > 160 caractères (bureau-prive, salles, notre-histoire : 169 ; cgv : 179) : un peu coupées par Google.

- [ ] Run n°2 (10/12), toujours ouvert au 17/12 : GSC signale 1 « doublon sans canonique choisie » et 13 noindex (9 le 03/12) : à identifier dans GSC (Indexation → Pages → clic sur le motif) au prochain run.

## Reste — il faut Samir
- [ ] **Avant le prochain run (jeudi 07/01, rapport mensuel)** : ouvrir Chrome et vérifier que l'extension Claude est connectée (même compte que l'application). Au run du 31/12 elle ne l'était pas : aucun relevé Search Console.
- [ ] Pour info : `reservation.html` (noindex) a encore le nom « Génie — Tiers-Lieu de Montauban » dans son
      JSON-LD. Je n'y touche pas (page de réservation, hors garde-fous) ; sans effet tant qu'elle reste en noindex.
- [ ] **Domiciliation** : la page n'est pas créée car aucun prix ni condition n'est publié. Donner :
      prix, public (adhérents seulement ?), contenu (courrier, réexpédition), et **vérifier l'agrément
      préfectoral** obligatoire pour domicilier des entreprises (art. L123-11-3 du Code de commerce) ;
      domicilier des associations adhérentes n'y est pas soumis. Retirer « domiciliation » des pages
      tant que ce point n'est pas tranché si l'agrément manque.
- [ ] 5 échanges clients réels + capture de la fiche Google → refaire dép. 1 et dép. 8.
      (Avis : le questionnaire du lendemain et les liens « Donner mon avis » sont en place depuis le 02-03/12.)
- [ ] Annuaires (`seo/liens.md`) : lesquels ont été contactés ?
