# 3. Concurrents & top 3

Les concurrents SEO sont les sites qui se classent sur vos requêtes, pas forcément
ceux croisés en rendez-vous. Le top 3 dit **quel type de page écrire** (ex. : si
3 des 4 premiers résultats sont des classements, on écrit un classement).
Entrées : `seo/requetes.md`, top 3 (ou top 10) copié depuis Google pour chaque requête prioritaire, export de backlinks si disponible.
Sortie : `seo/top3/<requete>.md`.

## Agent — Lecteur du top 3
Lit les 3 premiers résultats de chaque requête **avant toute page**.
Règle : sans top 3 fourni, ne pas deviner → demander la copie de la SERP (navigation privée, zone géographique correcte).

## Skills
1. **Type de page** — articles, pages services, comparatifs, fiches locales ? Format dominant = format à produire.
2. **Ce qui manque** — les questions clients (dép. 1) que le top 3 ne traite pas.
3. **Vrais concurrents** — les domaines qui reviennent sur plusieurs requêtes business.
4. **Écart d'autorité** — comparer la force du site à celle des pages du top 3 (domaines référents si export fourni ; sinon indices : marque connue, annuaire national, site local).

## Prompts (livrables)
- **Fiche concurrent** — pages fortes, angle, preuves montrées, limites.
- **Plan du top 3** — les sections communes aux trois premières pages (le minimum attendu).
- **Angle libre** — l'angle que personne n'a pris (local, preuve terrain, prix transparent, cas réel…).
- **Bataille à votre portée** — oui/non/plus tard, et pourquoi (écart d'autorité, type de page, intention).

## Workflow — Lecture avant page
Top 3 copié → type de page → manques → angle → **décision** (écrire / enrichir une page existante / reporter) consignée dans `seo/top3/<requete>.md`.
