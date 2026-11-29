# Brief — page existante `salles.html` (dép. 4 · Pages & contenus)

Date : 2026-11-29 · Requête : **location salle de réunion montauban** (priorité 9)
Constat : page de **518 mots**, sans FAQ, **2 liens entrants dans le texte** seulement
(accueil, associations). Les annuaires du top montrent jauge, équipements, prix, photos.

## Brief en 10 lignes
1. Requête : location salle de réunion Montauban (+ formation, séminaire, journée d'étude).
2. Intention : réserver une salle adaptée à N personnes, à une date, avec un prix clair.
3. Type de page : page service locale (fiche lieu), comme les annuaires du top.
4. **Réponse en haut** : « Salles de 4 à 40 personnes à 200 m de la gare de Montauban, dès 20 €/h, réservables en ligne. »
5. Tableau des salles : nom, jauge (réunion / théâtre / U), m², équipements, prix h / demi-j / jour. `[données exactes à fournir si absentes]`
6. Section « Formation & séminaire » : formule journée d'étude (salle + café + déjeuner chez un partenaire ?) `[à décider]`.
7. Section « Venir » : à pied de la gare, depuis Toulouse en train (≈ 30 min), parkings.
8. Preuves `[À FOURNIR]` : photos de chaque salle configurée, 2-3 avis clients nommant la salle, logos d'organismes ayant loué.
9. FAQ (vraies questions dép. 1) : facture / bon de commande, OPCO, annulation, matériel, PMR, soirée/samedi → JSON-LD `FAQPage`.
10. Liens : sortants vers `reserver.html`, `tarifs.html`, `academie.html` ; entrants à créer (voir `seo/maillage.md`).

## Même exercice, en plus court, pour les autres pages prioritaires
- `coworking-nomade.html` (3 392 mots, FAQ ✔) : contenu solide ; ajouter la phrase-réponse en tête
  (« 4 €/h sans abonnement, 200 m de la gare, 8h-19h ») et une section « comparer : à l'heure vs abonnement ».
- `bureau-prive.html` (523 mots, pas de FAQ) : ajouter tableau des bureaux libres (m², prix, dispo),
  ce qui est compris (charges, wifi, ménage, salle de réunion ?), FAQ bail/caution/domiciliation.
- **À créer** `domiciliation.html` : offre existante (grille tarifaire), aucune page. Brief à rédiger après validation.

## Workflow
Brief validé → premier jet sur une branche → relecture « client pressé » → liens (dép. 6) →
titre (dép. 5) → votre validation → publication → ligne dans `seo/journal.md`.

## À valider
- [ ] Données exactes des salles (jauges, équipements, prix) si différentes du site.
- [ ] Photos et avis à fournir.
- [ ] Feu vert pour rédiger le premier jet de `salles.html`, puis `domiciliation.html`.
