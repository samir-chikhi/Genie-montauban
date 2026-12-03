# Plan de maillage — Génie Montauban (dép. 6 · Maillage interne)

Date : 2026-11-29 · Source : calcul sur le code (liens dans le corps de texte, hors
menu, pied de page et `<nav>`). Objectif : **3 à 5 liens contextuels** vers chaque page cible.

## Liens entrants dans le texte (état actuel)
| Page cible | Entrants | Depuis | Verdict |
|---|---|---|---|
| index | 17 | (fil d'Ariane « Accueil » partout) | OK |
| academie | 6 | index, espaces, le-projet, entreprendre… | OK |
| activites | 5 | index, tarifs, notre-histoire, quartier, academie | OK |
| adherer | 5 | index, le-projet, quartier, associations, espace-membres | OK |
| coworking-nomade | 4 | index, espaces, tarifs, reserver | OK, ancres à préciser |
| espaces | 4 | index, coworking-nomade, tarifs, activites | OK |
| tarifs | 4 | index, espaces, salles, activites | OK |
| bureau-prive | 3 | index, salles, reserver | limite |
| **salles** | **2** | index, associations | **insuffisant — priorité 9** |
| notre-histoire | 2 | le-projet, activites | faible |
| quartier | 2 | index, le-projet | faible |
| associations | 2 | index, salles | faible |
| entreprendre | 2 | index, le-projet | faible |
| **le-projet** | **1** | index | **insuffisant** (cible « tiers-lieu montauban ») |
| inscription | 0 | — | orpheline (page formulaire : normal si atteinte par boutons) |

## Ancres : problèmes
- Ancres génériques : « Détails », « comment faire », « Voir les salles », « Réserver », « Tout voir ».
- Ancres de cartes concaténées (titre + texte de la carte : « Une salle de réunionDe 4 à 40… ») :
  lisibles, mais l'ancre exacte n'est pas isolée.
- « L'Escale » (nom maison) au lieu de « coworking à Montauban ».

## 5 liens pour `salles.html` (à placer)
1. `espaces.html` — section salles : « nos **salles de réunion à Montauban** » → `salles.html`.
2. `tarifs.html` — bloc salles : « détail des **salles de réunion et de formation** » → `salles.html`.
3. `academie.html` — infos pratiques : « les formations ont lieu dans nos **salles de formation** » → `salles.html`.
4. `entreprendre.html` — « pour vos ateliers, **louez une salle de réunion** près de la gare » → `salles.html`.
5. `coworking-nomade.html` — FAQ / section besoin d'isolement : « pour une visio à plusieurs, réservez une **salle de réunion** » → `salles.html`.

## Liens pour `le-projet.html` (cible « tiers-lieu montauban »)
Depuis `notre-histoire` (« le **projet de tiers-lieu** »), `quartier`, `associations`, `adherer`, `entreprendre` — ancre « tiers-lieu à Montauban » / « projet du tiers-lieu ».

## Autres
- `bureau-prive` : +2 depuis `espaces` et `coworking-nomade` (« passer à un **bureau privé** »), ancre « bureau à louer à Montauban ».
- `coworking-nomade` : remplacer une ancre « L'Escale » par « **coworking à Montauban** ».
- Menu / pied de page : inchangés (ils passent par `_partials/`). Seule candidate à un ajout : aucune.

## Contrôle après publication
Relancer le calcul (`node` sur le dossier) : `salles` ≥ 5, `le-projet` ≥ 4.

## À valider
- [ ] Feu vert pour insérer ces liens (≈ 12 phrases, aucune refonte).
