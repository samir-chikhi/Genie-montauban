# 6. Maillage interne

Le levier le moins cher. Chaque page importante reçoit des liens des pages
proches, **dans le texte**, avec l'ancre exacte (3 à 5 minimum).
Entrées : le code du site (toutes les pages HTML/MD), `seo/requetes.md` (requête cible de chaque page).
Sortie : `seo/maillage.md`.

## Agent — Architecte du maillage
Trouve les pages qui doivent pointer vers une page cible.
Règle : liens contextuels dans le corps de texte ; menu et pied de page ne comptent pas comme maillage (et se modifient via les partials du projet s'il y en a).

## Skills
1. **Pages proches** — repérer les pages qui parlent du même sujet (grep des mots de la famille de requêtes).
2. **Ancre exacte** — mettre le mot-clé de la page visée dans l'ancre (variantes naturelles acceptées).
3. **Ancres en double** — une même ancre ne doit pas pointer vers deux pages différentes.
4. **Pages orphelines** — lister les pages publiques qui ne reçoivent aucun lien dans le texte (calcul : extraire tous les `href` internes du code).

## Prompts (livrables)
- **5 liens pour une page** — 5 phrases existantes (fichier + extrait) où placer un lien vers la page cible, avec l'ancre.
- **Plan de maillage** — schéma des liens entre pages principales (tableau source → cible → ancre, ou diagramme).
- **Menu et pied de page** — les rares pages qui méritent une place dans la navigation.
- **Contrôle après publication** — vérifier que les liens prévus sont bien en ligne (grep du code déployé ou de l'URL).

## Workflow — Maillage d'une nouvelle page
Pages proches → phrases → ancres → **validation** → ajout → contrôle → ligne dans `seo/journal.md`.
