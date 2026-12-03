# 10. Suivi & reporting

On suit **chaque page à part**, pas seulement le trafic global, et on juge une
action après 90 jours.
Entrées : export Search Console du mois (pages + requêtes), `seo/journal.md`, rapports précédents.
Sortie : `seo/rapports/AAAA-MM.md`.

## Agent — Analyste des résultats
Écrit le point du mois à partir de Search Console.
Règles : uniquement les chiffres de l'export ; comparer à période égale ; pas de verdict sur une page modifiée il y a moins de 90 jours.

## Skills
1. **Suivi par page** — impressions, clics, CTR, position de chaque page travaillée, vs mois précédent et vs date de l'action.
2. **Quick wins** — requêtes business avec beaucoup d'impressions et peu de clics (souvent position 5–20) → dép. 5 (titre) ou dép. 4 (enrichir).
3. **Verdict à 90 jours** — relire une page modifiée trois mois après : gagnée / neutre / perdue, avec l'action suivante.
4. **Journal des actions** — tenir `seo/journal.md` : date, page, requête, changement, département.

## Prompts (livrables)
- **Point du mois** — ce qui a bougé, pourquoi (lié au journal), et les 3 priorités suivantes.
- **Pages qui reculent** — pages en baisse et cause probable (saisonnalité, concurrent, cannibalisation, modification récente).
- **Rapport client** — une page lisible pour un dirigeant ou un bureau associatif, sans jargon.
- **Prochaine action** — la requête suivante à travailler, pas une nouvelle retouche.

## Workflow — Clôture du mois
Export → suivi par page → verdicts à 90 j → rapport → plan du mois suivant.
