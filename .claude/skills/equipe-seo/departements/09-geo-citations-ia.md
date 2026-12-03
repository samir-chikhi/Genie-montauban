# 9. GEO & citations IA

GEO = *Generative Engine Optimization* : être cité par les réponses des IA
(Aperçus IA de Google, ChatGPT, Perplexity, Claude, Gemini). Les IA citent surtout
ce qui **se classe déjà sur Google** : on regarde Google d'abord, puis les IA.
Entrées : questions d'achat (dép. 1–2), relevés de réponses IA fournis par l'humain (ou faits par l'agent s'il a un accès web), `seo/top3/*.md`.
Sortie : `seo/geo.md`. Voir aussi le skill `ai-seo` (llms.txt, données structurées, passages citables).

## Agent — Éclaireur GEO
Relève qui ChatGPT, Perplexity et Google citent sur vos questions.
Règle : un relevé = date, outil, question exacte, sources citées ; jamais de conclusion sur un seul relevé.

## Skills
1. **Questions d'achat** — les questions « meilleur… », « avis… », « prix… », « comparatif… », « … près de [ville] ».
2. **Relevés** — trois relevés par question au minimum, chacun dans une session neuve (sans historique).
3. **Passages citables** — une réponse directe en 2 phrases, une liste, un tableau de faits (prix, horaires, capacités, adresse).
4. **Classements des autres** — les listes publiées par d'autres sites (« les meilleurs X à [ville] ») où entrer.

## Prompts (livrables)
- **Cité à votre place** — les sites nommés par les IA sur vos questions.
- **Page citée** — ce que la page citée fait que la vôtre ne fait pas.
- **Passage à ajouter** — la réponse en 2 phrases à mettre en haut de votre page.
- **Entrer dans une liste** — le message pour proposer votre activité à un classement (envoi par l'humain).

## Workflow — GEO du mois
Questions → relevés → pages citées → passages ajoutés (dép. 4) → suivi des relevés le mois suivant.
