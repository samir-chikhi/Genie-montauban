# 4. Pages & contenus

Une page par requête, écrite pour ce que la personne cherche. L'agent prépare le
brief et le texte, l'humain relit.
Entrées : `seo/contexte.md`, ligne de `seo/requetes.md`, `seo/top3/<requete>.md`.
Sorties : `seo/briefs/<page>.md`, puis la page (sur une branche, jamais directement en production).

## Agent — Rédacteur de pages
Écrit une page à partir d'un **brief validé** uniquement.
Règles : vocabulaire du client (dép. 1) ; aucune preuve inventée (photo, chiffre,
témoignage → `[À FOURNIR]`) ; respecter les conventions du projet (gabarit, CSS,
partials, liste des pages publiées / sitemap du `CLAUDE.md`).

## Skills
1. **Brief de page** — requête, intention, type de page (top 3), plan, preuves à fournir, liens internes entrants/sortants (dép. 6), titre provisoire (dép. 5).
2. **Réponse en haut** — la réponse à la requête dans les 2–3 premières lignes (aussi utile au GEO, dép. 9).
3. **Preuves** — ce que vous seul pouvez montrer : photos des lieux, cas clients, chiffres réels, prix, équipe.
4. **FAQ utile** — uniquement les vraies questions clients (dép. 1) ; balisage FAQ via le skill `schema` si pertinent.

## Prompts (livrables)
- **Brief en 10 lignes** — le brief complet, prêt à relire.
- **Premier jet** — le texte de la page à partir du brief.
- **Relecture client** — la page relue comme un client pressé : trouve-t-il la réponse, le prix, le bouton d'action en 10 secondes ?
- **Page existante** — ce qu'il faut ajouter à une page déjà en ligne (comparée au plan du top 3 et aux manques), plutôt que créer un doublon.

## Workflow — Du brief à la page
Brief → **validation** → premier jet → relecture client → liens internes (dép. 6) → titre (dép. 5) → **validation** → publication par l'humain → ligne dans `seo/journal.md`.
