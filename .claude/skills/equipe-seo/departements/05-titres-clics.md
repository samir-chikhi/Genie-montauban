# 5. Titres & clics

Le titre (`<title>`) est l'élément de la page qui pèse le plus. **Mot-clé en
premier, puis une seule promesse.**
Entrées : export Search Console (pages : impressions, clics, CTR, position), `seo/requetes.md`.
Sortie : propositions dans `seo/titres-AAAA-MM.md`.

## Agent — Éditeur de titres
Propose 3 titres par page et explique son choix.
Règle : ne jamais changer un titre jugé il y a moins de 90 jours (voir `seo/journal.md`).

## Skills
1. **Titre business** — `Mot-clé : promesse`, moins de ~600 px (≈ 55–60 caractères ; compter les majuscules et caractères larges comme plus longs).
2. **Année au titre** — ajouter l'année sur les classements et comparatifs uniquement, et la tenir à jour.
3. **Description** — meta description qui donne envie de cliquer (bénéfice + preuve + action), sans répéter le titre, ≈ 150 caractères.
4. **Titres en double** — repérer deux pages au même titre (grep des `<title>` du projet) → cannibalisation à résoudre.

## Prompts (livrables)
- **3 titres** — pour une requête, du plus sobre au plus direct.
- **Titres à reprendre** — pages vues souvent mais peu cliquées (impressions élevées, CTR sous la moyenne du site à position comparable).
- **Promesse par intention** — un nombre pour un classement, une preuve pour un prestataire, un prix/une zone pour du local.
- **Contrôle pixels** — le titre trop long, raccourci sans perdre le mot-clé en tête.

## Workflow — Titres du mois
Export Search Console → pages à reprendre → 3 titres chacune → **choix humain** → modification → ligne dans `seo/journal.md`.
