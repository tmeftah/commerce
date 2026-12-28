# Simulation : trois employés en même temps — 28/12/2026

Pour le gérant, et pour la personne qui développe l'application. Montants en dinars (TND).

> **Simulation.** Trois agents ont joué un commercial, un magasinier et la caisse (avec le compte du gérant).
> Ils ont travaillé de 10:03 à 10:11 sur une copie de la base de démonstration. Vos bases n'ont pas été modifiées.
> Les numéros de documents ci-dessous n'existent que dans cette copie.

## 1. L'essentiel

- **Le travail à plusieurs tient bien.** À 10:10:00, les trois ont tout validé à la même seconde : aucun document validé deux fois, aucun numéro en double, aucune panne.
- **L'audit a retrouvé 11 des 12 erreurs glissées exprès.** Il a manqué une confusion entre pièces et boîtes (partie 4).
- **Des doublons passent quand un document est retapé à la main**, sans lien avec l'original. C'est arrivé trois fois. L'application n'a donné aucun avertissement.

## 2. Heure de pointe

| Test | Résultat |
|---|---|
| Même BL validé deux fois | Une seule validation acceptée |
| Même réception validée deux fois | Une seule acceptée, un seul mouvement de stock |
| Deux BL pour le dernier pot PEINT-GLY-BLE | Un accepté, l'autre refusé (stock insuffisant) |
| Même commande transformée deux fois en BL | Une seule fois acceptée |
| Deux encaissements du solde de FA26-00353 (852,497) | Un seul accepté |
| Stock après la journée | Égal à la somme des mouvements, aucun stock négatif |

**Non testé :** deux avoirs validés en même temps, un transfert contre une vente (le magasinier n'a pas le droit de valider), et les écrans : tout est passé par l'API.

## 3. Anomalies trouvées

### Gravité élevée

| Catégorie | Référence | Problème | Action |
|---|---|---|---|
| Crédit/BL | BL26-00160 et BL26-00161 (C0001) | La commande BC26-00135 est livrée deux fois : 402,044 en trop | Le gérant annule BL26-00160, saisi à la main, si la marchandise n'est sortie qu'une fois |
| Conversion d'unités (stock) | BR26-00082 et BR26-00084 | Même BL fournisseur (BL-EDT-5530) saisi deux fois : 24 DISJ-16A en trop, soit 341,040 HT | Annuler BR26-00084, puis compter les disjoncteurs |
| Marge/CUMP | BR26-00081 et BR26-00083 | 20 autres LED-9W reçues à 200,000. Le CUMP passe de 11,971 à 27,383 | Vérifier le prix avec le fournisseur, puis corriger les trois réceptions |
| Caisse/Taxe | FA26-00379 (C0008) | Le devis à la mauvaise TVA est devenu une facture : 56,397 de TVA en moins | Le comptable choisit : avoir et nouvelle facture, ou correction |
| Crédit/BL | FA26-00381 et FA26-00383 (C0002) | BL26-00143 facturé deux fois (1 065,130) | Déjà réglé : FA26-00381 est annulée et le stock est revenu |

### Gravité moyenne

| Catégorie | Référence | Problème | Action |
|---|---|---|---|
| Conversion d'unités | BL26-00154 (C0008) | La note dit 2,5 kg de clous, le BL dit 25 kg : 117,462 TTC en trop | Corriger avant de facturer |
| Caisse/Taxe | RC26-00377 | 42,250 saisis pour une facture de 24,250 (chiffres inversés) : 18,000 en trop | Annuler et ressaisir 24,250 |
| Crédit/BL | RC26-00385 | Les 70,100 de FA26-00385 (client de passage) sont au nom de C0003. La facture reste impayée | Annuler et ressaisir au bon client |
| Marge/CUMP | FF26-00081 | TAB-13M à 36,960 au lieu de 39,660 sur la réception : 27,000 HT d'écart. Le CUMP a baissé | Comparer avec la facture papier et corriger |
| Retours/Casse | Brouillon de casse n° 78 | La note dit 1 sac de colle, la quantité est de 10 | Mettre 1 avant de valider |
| Retours/Casse | Brouillon de casse n° 79 | La note parle du pot blanc, l'article est le gris | Choisir PEINT-ACR-BLA |
| Conversion d'unités (stock) | BL26-00156 (C0005) | Marchandise prise au magasin, mais sortie du stock du dépôt | Faire un transfert du magasin vers le dépôt : 4 METRE-5M et 2 CHEV-8 |

### Gravité faible

| Catégorie | Référence | Problème | Action |
|---|---|---|---|
| Crédit/BL | RC26-00378 (C0009) | Échéance du chèque au 15/01/2026, déjà passée ; sans doute 2027 | Vérifier le chèque et corriger |
| Conversion d'unités (stock) | Seuil de CIM-CPA au dépôt | Passé de 80 à 8 sacs : l'alerte viendra trop tard | Remettre 80 |
| Marge/CUMP | DV26-00130 (C0003) | La remise de 10 % est écrite dans la note, mais pas appliquée | Le gérant accepte ou refuse la remise |
| Retours/Casse | AV26-00012 | Vente payée par carte, remboursée en espèces (10,413) | Garder un reçu signé |

BL26-00153 est au tarif Gros pour un client de passage. Vous autorisez ce choix aux vendeurs : ce n'est donc pas compté comme anomalie.

**Caisse du 28/12 (simulée) :** 1 284,847 reçus en espèces, 10,413 rendus. Le contrôle reste impossible sans fonds de caisse, dépenses ni comptage.

## 4. Ce que l'audit a trouvé ou manqué

| Employé | Erreurs volontaires | Trouvées |
|---|---:|---:|
| Commercial | 4 | 3 |
| Magasinier | 4 | 4 |
| Caisse et gérant | 4 | 4 |

- **L'erreur manquée :** sur BL26-00150, le client voulait 20 chevilles (pièces). Le BL dit 20 **boîtes** de CHEV-8, soit 2 000 chevilles. La note « 20 chevilles » était un indice, mais l'application ne connaît pas le nombre de pièces par boîte. Déjà facturé (FA26-00377) : prévoir un avoir.
- **Réserve :** l'agent de la caisse avait vu une partie du script de contrôle avant de choisir ses erreurs. Seuls les résultats du commercial et du magasinier sont vraiment à l'aveugle : 7 sur 8.

## 5. À améliorer dans l'application

1. **Avertissement de doublon absent.** Si un collègue a déjà un brouillon lié à la commande ou au BL, celui qui retape le même document à la main ne reçoit aucun avertissement. Le brouillon compte comme s'il avait déjà tout pris. Cause vue dans `linkCandidates`, fichier `api/src/lib/chain.ts`.
2. **Même BL fournisseur accepté deux fois.** Le numéro est contrôlé sur les factures et les avoirs fournisseurs, pas sur les réceptions.
3. **Prix d'achat anormal accepté.** Une LED à 63 fois son prix habituel passe sans avertissement.
4. **TVA différente de la fiche article.** Le ciment à 7 % au lieu de 19 % est facturé sans avertissement.
5. **Nombre de pièces par boîte.** Ce champ permettrait de repérer les erreurs comme celle des chevilles.
6. **Prix négocié ignoré.** Sans le droit de changer les prix, le vendeur voit son prix remplacé par celui du tarif. **Vérifié : ce n'est pas un défaut.** À l'écran, le prix est en lecture seule ; seul un appel direct à l'API peut le montrer.

**Suivi (branche `fix/audit-magasin`) :** les points 1 à 4 sont corrigés par des avertissements, sans blocage. L'échéance d'un chèque ou d'une traite antérieure à la date du règlement est signalée à la saisie. Le point 5 attend une décision du gérant.
