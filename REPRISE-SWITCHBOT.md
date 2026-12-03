# Reprise — SwitchBot / rappel de 17h (03/12/2026)

Contexte : alerte « Code porte non créé — RES-1795430731969 » (statut 161 =
clavier injoignable, Hub Mini hors ligne). Le 03/12 vers 9h50, diagnostic :
clavier de nouveau EN LIGNE.

## Déjà fait
- Branche `claude/gracious-mccarthy-oib0r6` : `apps-script-switchbot.gs` modifié
  (rappelsVeille résistant aux erreurs, veille horaire `veilleSwitchBot`,
  `diagnosticSwitchBot`, registre SB_CODES qui oublie d'abord les codes lointains).
- Samir a collé ce fichier dans le fichier **switchbot** de l'éditeur Apps Script
  et enregistré. Déclencheur `veilleSwitchBot` SUPPRIMÉ volontairement (l'ancienne
  version aurait envoyé des codes à 37 clients en avance). `rappelsVeille` en place.
- Lien éditeur : https://script.google.com/home/projects/1hp94h-HUso8eLuValPLHS993co3UO-GzzskUqu44yuE1ayO05Ta2i2Jo/edit

## À faire à la reprise (navigateur, compte genie.montauban@gmail.com)
1. Ouvrir l'éditeur, fichier switchbot : vérifier (Ctrl+F) que `demain SANS code`
   est présent = bonne version. Sinon recoller depuis
   https://github.com/samir-chikhi/Genie-montauban/raw/claude/gracious-mccarthy-oib0r6/apps-script-switchbot.gs
2. Déployer → Gérer les déploiements → ✏️ → Nouvelle version (PAS « Nouveau déploiement »).
3. Exécuter `diagnosticSwitchBot`. Attendu : clavier EN LIGNE,
   « Aujourd'hui / demain SANS code : aucune ✅ », « Plus tard … : ~37 (normal) ».
4. Si OK : exécuter UNE fois `installerVeilleSwitchBot`, vérifier dans ⏰ Déclencheurs
   que `veilleSwitchBot` (toutes les heures) et `rappelsVeille` (17h) sont présents.
5. Merger la branche dans `main` (git fetch + rebase d'abord, cf. CLAUDE.md), puis
   supprimer ce fichier REPRISE-SWITCHBOT.md.
6. Dans l'appli SwitchBot (sur place) : créer un code permanent « SECOURS »
   (marche même Hub débranché). Hub Mini sur prise sans interrupteur.

## Question ouverte
Récap admin manquant le 01-02/12 : `rappelsVeille` a tourné le 02/12 à 17h27 sans
erreur → piste : la réservation du lendemain n'était pas encore `CONFIRME` à 17h.
À vérifier dans l'onglet Reservations / Exécutions.
