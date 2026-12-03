# 8. Fiche Google & avis

Pour une activité locale, la fiche Google (Google Business Profile) est un actif à
part entière. Les avis qui **nomment le service** font la différence.
Entrées : capture/texte de la fiche actuelle, avis récents, `seo/contexte.md` (zone, offres).
Sortie : `seo/fiche-google.md`.

## Agent — Gestionnaire de fiche
Contrôle la fiche Google champ par champ.
Règles : cohérence NAP (nom, adresse, téléphone identiques sur fiche, site et
annuaires) ; aucune réponse publiée ni avis sollicité sans validation ; jamais de faux avis ni d'avis contre contrepartie.

## Skills
1. **Fiche complète** — catégorie principale et secondaires, horaires (y compris exceptionnels), téléphone, site, services, attributs, photos récentes, posts.
2. **Réponse aux avis** — une réponse sobre à chaque avis, les négatifs d'abord.
3. **Demande d'avis** — le bon moment (juste après une prestation réussie) et le bon message (invite à nommer le service).
4. **Pages locales** — une page « service + ville » par zone réellement servie (voir dép. 2), cohérente avec la fiche ; balisage `LocalBusiness` via le skill `schema`.

## Prompts (livrables)
- **Audit de fiche** — ce qui manque, classé par urgence.
- **Réponse à un avis négatif** — calme, factuelle, sans se justifier, avec une porte de sortie hors ligne.
- **Message après prestation** — la demande d'avis envoyée au client satisfait (e-mail/SMS, avec lien direct).
- **Page de marque** — ce qui s'affiche quand on tape le nom (fiche, site, annuaires, avis) et ce qu'il faut corriger.

## Workflow — Fiche du mois
Audit → corrections → demandes d'avis → réponses → contrôle → ligne dans `seo/journal.md`.
