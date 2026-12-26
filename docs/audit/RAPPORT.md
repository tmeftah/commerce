# Audit de l'usage quotidien

**Date :** 26/12/2026 · **Version :** branche `feat/corriger-facture`, après v0.6.0

## En bref

Les 12 problèmes graves du premier passage sont corrigés : l'application accepte maintenant les documents saisis dans un autre ordre, et prévient quand la même marchandise risque d'être comptée deux fois.

- 97 situations jouées automatiquement : **62 conformes, 35 écarts** (45 et 51 au premier passage, sur 96).
- **Aucun écart grave**, 28 gênants mais contournables, 7 de confort.
- 10 contrôles faits à l'écran au premier passage : 8 conformes, 2 écarts.

Trois chantiers règlent la plus grande partie du reste :

1. **Prévenir avant de valider** : prix anormal, doublon, client désactivé, stock négatif.
2. **Corriger un détail** sans tout annuler : échéance, référence, numéro de chèque.
3. **Enregistrer un retour** avant la facture.

## Règle suivie : souple, mais toujours juste

Peu de commerces suivent toujours devis → commande → BL → facture. On saute une étape, on saisit plus tard, on change d'avis. L'application doit l'accepter.

- **Tout ordre est permis.** On peut commencer par la facture, livrer avant de saisir, payer avant de facturer.
- **Toujours juste.** Quel que soit le chemin, le stock, les réservations, les soldes et les coûts sont exacts.
- **Prévenir quand c'est inhabituel, bloquer quand ce serait faux.**

| On bloque : le résultat serait faux ou irréparable | On prévient : inhabituel, mais possible |
|---|---|
| Utiliser deux fois le même argent (acompte remboursé, avoir déjà utilisé) | Prix loin du tarif ou du dernier achat |
| Livrer, facturer ou créditer plus que le document d'origine | Commande plus grande que le stock, marchandise réservée pour un autre |
| Même numéro de facture chez le même fournisseur | Document ou encaissement qui ressemble à un autre |
| Modifier ou annuler dans un mois clôturé, dater dans le futur | Date ancienne, devis expiré |
| Annuler une facture encore liée à un règlement, ou que le client a déjà reçue | Annuler une facture d'un mois passé non clôturé |
| Supprimer ce qui a déjà servi, désactiver un dépôt plein, changer en service un article qui a du stock | Client désactivé, article archivé |
| Format de numéro sans l'année, facture à une société sans matricule fiscal | Document saisi à part alors qu'une commande ou un BL existe |
| Agir sans en avoir le droit, avoir sans facture | Remboursement sans avance |

**Au choix du gérant**, dans les paramètres : vente à perte, prix à zéro, stock négatif, plafond de crédit. Un employé est bloqué, un responsable peut confirmer.

**Un blocage dit toujours pourquoi, et quoi faire ensuite.**

## Ce qui a été fait

1. Lecture des règles : ventes, achats, stock, règlements, droits.
2. Liste des erreurs et changements d'avis courants dans un commerce.
3. Chaque situation jouée sur une base d'essai. Aucune donnée réelle n'a été lue ni modifiée.
4. Vérification à l'écran de la perte de saisie, des coupures et des impressions.

Le détail de chaque situation est dans [RESULTATS.md](RESULTATS.md).

## A. À corriger avant la production : tout est corrigé

Aucun écart A ne reste. Chaque correction est rejouée par `make audit`.

| N° | Problème trouvé | Ce que fait l'application maintenant |
|---|---|---|
| L05 | Facture saisie à la main après un BL : la marchandise sortait deux fois | Elle prévient et propose « Rattacher » (`Ctrl+Maj+L`) |
| L03 | Pas de BL possible après une facture directe | Facture → BL, sans nouvelle sortie de stock |
| L04 | BL saisi à la main alors qu'une commande existe | Même bouton « Rattacher » |
| L06 | Même problème à la réception fournisseur | Même bouton « Rattacher » |
| L13 | Réservation fausse quand une commande est servie de deux façons | Calcul corrigé |
| V03 | Une commande client livrée en partie ne pouvait pas être soldée | « Plus → Solder le reste », avec motif ; on peut la rouvrir |
| A01 | Même problème pour une commande fournisseur | Même commande |
| V11 | Après un avoir de correction de prix, un retour était refusé | Le retour reste possible, au prix corrigé |
| R03 | Un acompte remboursé pouvait servir une deuxième fois | Le remboursement est lié à l'acompte |
| A03 | Un mauvais prix d'achat restait après l'annulation | L'ancien prix revient |
| A05 | Facture fournisseur plus chère que la réception, sans alerte | Alerte, et coût moyen corrigé |
| D04 | Un format de numéro sans l'année bloquait tout au 1er janvier | Format refusé dans les paramètres ; un ancien format continue sans erreur |

**« Rattacher » reste un choix.** Sans rattacher, on peut valider après l'alerte : ce peut être une autre vente. Si c'est la même marchandise, elle est alors comptée deux fois.

**Remboursements déjà saisis avant cette version :** ils ne sont pas liés à leur acompte. Ouvrir le remboursement et enregistrer de nouveau son lettrage suffit.

## B. Gênant, on peut contourner

**Erreurs de saisie que rien ne signale**

- Prix de vente dix fois trop cher (V18) ; prix d'achat dix fois trop cher (A04).
- Commande de 1 000 au lieu de 10, bien plus que le stock (V19).
- Même facture saisie deux fois (V16) ; même encaissement en espèces saisi deux fois (R11).
- Même facture fournisseur avec un numéro écrit autrement (A11) : risque de la payer deux fois.
- BL daté d'il y a deux ans (D02).
- Vente à un client désactivé (V22) ou d'un article archivé (V23).
- Remboursement à un client qui n'a rien payé (R04).
- Même client créé deux fois (C01), sans moyen de fusionner les fiches (C02).

**Stock**

- Livrer à un client la marchandise réservée pour un autre (V20).
- Le réapprovisionnement lancé deux fois crée deux commandes (A13).
- Le gérant et l'administrateur passent sous zéro sans être prévenus : transfert (S02), ajustement (S03), réception annulée (A07). Un employé sans ce droit est bien refusé.
- Un ajustement, un transfert ou un inventaire validé ne s'annule pas (S01).
- Désactiver un dépôt plein (S07), ou changer en service un article qui a du stock (S06).

**Changements d'avis**

- Retour partiel avant la facture : le BL ou la réception est à refaire (V07, A08).
- Le client demande un délai : l'échéance d'une facture validée ne se change pas (V14).
- Facturer un BL à un autre client que prévu, par exemple une autre société du même patron : le BL est à refaire (L11).

**Règlements**

- « Encaissé » cliqué par erreur : il faut passer par un faux « impayé » (R06).
- Reste de 0,050 DT impossible à solder sans avoir (R10).
- Retenue à la source plus proposée quand le reste à payer passe sous le seuil (R15). La saisie à la main reste possible.

**Suivi et écran**

- Un brouillon supprimé par un collègue ne laisse ni client ni montant dans le journal (C06).
- Une liste qui ne se charge pas affiche « Aucun document » : on peut croire que tout est perdu (U03).

## C. Confort

- Référence client (V15), numéro de facture fournisseur (A09), numéro de chèque (R07) : non modifiables après validation.
- Message peu clair en annulant une commande qui a un BL brouillon (V05).
- Erreur technique en supprimant un client qui n'a qu'une avance (C04).
- Pas d'alerte pour un article en double dans un document (V17) ou un devis expiré (V21).
- `Ctrl+P` imprime la dernière version enregistrée, sans le dire (U08).

## Ce qui marche bien

- **Ordre libre** : BL ou facture saisis à part puis rattachés, facture sans commande, facture avant le BL, paiement avant la facture, vente avant d'avoir saisi la réception, saisie en retard.
- **Annuler et refaire** : devis, commande, BL, facture au mauvais client. Stock, réservation et solde restent justes.
- **Retours après facture** : article rendu, article cassé, remboursement, avoir annulé.
- **Argent** : montant mal tapé, trop-perçu, chèque sans provision, facture payée puis annulée.
- **Doublons bloqués** : même chèque, même numéro de facture fournisseur, même commande transformée par deux personnes.
- **Protection** : dates futures, vente sans stock, vendeur qui veut annuler, deux personnes sur le même brouillon.
- **Changement d'année** : commande de décembre livrée en janvier, facture de décembre validée en janvier.
- **Saisie** : rien n'est perdu sans question, même en cas de coupure du réseau.

## Contrôles à l'écran

À refaire à la main à chaque audit, sur une copie des données.

| N° | Geste | Attendu | 26/12/2026 |
|---|---|---|---|
| U01 | Recharger la page pendant une saisie | Le navigateur demande confirmation | ✅ |
| U02 | Cliquer sur un autre menu pendant une saisie | « Quitter sans enregistrer ? » | ✅ |
| U03 | Ouvrir une liste quand le serveur est en erreur | Un message d'erreur et « Réessayer » | ❌ B : « Aucun document » |
| U04 | Couper le réseau, `Ctrl+S`, rétablir, `Ctrl+S` | Message, texte gardé, puis enregistré | ✅ |
| U05 | Cliquer à côté de la fenêtre « Nouveau client » remplie | Confirmation | ✅ |
| U06 | `Échap` dans la même fenêtre | Confirmation | ✅ |
| U07 | Imprimer un brouillon | Mention « Brouillon — document sans valeur » | ✅ |
| U08 | `Ctrl+P` avec des changements non enregistrés | Enregistrer d'abord, ou prévenir | ❌ C : ancienne version imprimée |
| U09 | Imprimer un document annulé | Mention « Document annulé » | ✅ |
| U10 | Ouvrir un document qui n'existe pas | « Document introuvable » | ✅ |

## Réponses reçues

1. **Facture validée, pas remise au client :** « Corriger » change le client et les lignes, le numéro reste (V32). Droit à part, réservé à l'administrateur.
2. **Facture déjà remise :** toujours un avoir. L'écran pose la question avant d'annuler (V26).
3. **Avoir sans facture :** refusé (V13). Exception pour une ancienne facture absente de l'application, avec un droit à part et son numéro.
4. **Matricule fiscal :** obligatoire sur la facture d'une société (V24).

## Questions encore ouvertes

1. **Retour avant facture.** Proposition : un « bon de retour » simple, partiel, depuis le BL ou la réception.
2. **Prix anormal.** Proposition : prévenir à partir de 50 % d'écart.

## Limites de cet audit

- Les données réelles n'ont pas été examinées.
- Les règles fiscales n'ont pas été vérifiées : c'est le rôle du comptable.
- Non couverts : import de produits, sauvegardes, vitesse avec beaucoup de données, usage sur téléphone, impression sur papier.

## Refaire ou compléter l'audit

**Refaire :** lancer `make audit` (quelques secondes). La commande met à jour [RESULTATS.md](RESULTATS.md) et indique ce qui est corrigé et ce qui est nouveau. Refaire ensuite les contrôles à l'écran, puis ajouter une ligne à l'historique.

**Ajouter une situation :** dans `api/src/audit/`, ouvrir le fichier du domaine et copier un scénario proche. Prendre le numéro suivant et ne jamais réutiliser un ancien numéro.

```ts
scenario("V32", "B", "Ce qui arrive", "Ce qu'on attend", async () => {
  // jouer la situation avec les gestes de outils.ts
  return constat(ok, "Ce qu'on voit si c'est bon", "Ce qu'on voit sinon");
});
```

| Lettre | Domaine | Fichier |
|---|---|---|
| V | Ventes | `ventes.audit.ts` |
| A | Achats | `achats.audit.ts` |
| S | Stock | `stock.audit.ts` |
| R | Règlements | `reglements.audit.ts` |
| C | Fiches et comptes | `fiches.audit.ts` |
| D | Dates et fin d'année | `dates.audit.ts` |
| L | Ordre libre | `ordre-libre.audit.ts` |
| U | Écran | tableau ci-dessus |

**Après une correction :** certains scénarios constatent l'absence d'une fonction (« Solder », « Fusionner », arrondi, annulation d'un transfert). Quand elle existe, adapter le scénario pour qu'il l'utilise vraiment.

**Gravité :** A = argent ou stock faux, ou travail bloqué · B = gênant, on peut contourner · C = confort.

## Historique

| Date | Version | Situations | Conformes | A | B | C |
|---|---|---|---|---|---|---|
| 26/12/2026 | `1e37a12` | 96 | 45 | 12 | 32 | 7 |
| 26/12/2026 | `fix/usage-quotidien` | 96 | 58 | 0 | 31 | 7 |
| 26/12/2026 | `feat/corriger-facture` | 97 | 62 | 0 | 28 | 7 |
