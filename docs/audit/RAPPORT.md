# Audit de l'usage quotidien

**Date :** 26/12/2026 · **Version :** branche `fix/security` (`1e37a12`), après v0.6.0

## En bref

L'application calcule juste quand on suit l'ordre prévu. Elle est moins à l'aise dans deux cas : **quand on saisit les documents dans un autre ordre**, et **quand quelqu'un change d'avis après la validation**.

- 96 situations jouées automatiquement : **45 conformes, 51 écarts**.
- **12 écarts à corriger avant la production**, 32 gênants mais contournables, 7 de confort.
- 10 contrôles faits à l'écran : 8 conformes, 2 écarts.

Cinq chantiers règlent la plus grande partie :

1. **Rattacher** un document saisi à la main à la commande, au BL ou à la facture qui existe déjà.
2. **Solder** une commande, client ou fournisseur, quand le reste ne viendra pas.
3. **Prévenir avant de valider** : prix anormal, doublon, client désactivé, stock négatif.
4. **Corriger un détail** sans tout annuler : échéance, référence, numéro de chèque.
5. **Enregistrer un retour** avant la facture.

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
| Annuler une facture encore liée à un règlement | Annuler une facture d'un mois passé non clôturé |
| Supprimer ce qui a déjà servi, désactiver un dépôt plein, changer en service un article qui a du stock | Client désactivé, article archivé, matricule fiscal absent |
| Format de numéro sans l'année | Document saisi à part alors qu'une commande ou un BL existe |
| Agir sans en avoir le droit | Avoir sans facture, remboursement sans avance |

**Au choix du gérant**, dans les paramètres : vente à perte, prix à zéro, stock négatif, plafond de crédit. Un employé est bloqué, un responsable peut confirmer.

**Un blocage dit toujours pourquoi, et quoi faire ensuite.**

## Ce qui a été fait

1. Lecture des règles : ventes, achats, stock, règlements, droits.
2. Liste des erreurs et changements d'avis courants dans un commerce.
3. Chaque situation jouée sur une base d'essai. Aucune donnée réelle n'a été lue ni modifiée.
4. Vérification à l'écran de la perte de saisie, des coupures et des impressions.

Le détail de chaque situation est dans [RESULTATS.md](RESULTATS.md).

## A. À corriger avant la production

| N° | Problème | Exemple | Correction proposée |
|---|---|---|---|
| L05 | Facture saisie à la main après un BL : la marchandise sort deux fois | BL de 4, puis facture de 4 sans lien : stock 2 au lieu de 6 | Proposer « Ce client a un BL non facturé : le rattacher ? » |
| L03 | Pas de BL possible après une facture directe | Le client demande un BL après coup : saisi à part, il ressort la marchandise | Permettre facture → BL, sans nouvelle sortie de stock |
| L04 | BL saisi à la main alors qu'une commande existe | 4 livrés, mais 4 toujours réservés : risque de livrer deux fois | Proposer de le rattacher à la commande |
| L06 | Même problème à la réception fournisseur | 10 reçus, mais la commande en attend toujours 10 | Proposer de la rattacher à la commande |
| L13 | Réservation fausse quand une commande est servie de deux façons | Commande de 6 : BL de 4 facturé, puis 2 facturés directement. Tout est servi, 2 restent réservés | Corriger le calcul |
| V03 | Une commande client livrée en partie ne peut pas être soldée | Commandé 10, livré 4, le client ne veut plus le reste : 6 pièces restent réservées sans fin | Bouton « Solder le reste », avec motif |
| A01 | Même problème pour une commande fournisseur | Commandé 10, reçu 8 : les 2 manquants comptent toujours « en commande » et ne sont plus redemandés | Même bouton |
| V11 | Après un avoir de correction de prix, un retour de marchandise est refusé | 10 pièces facturées 10 DT trop cher, avoir fait. Le client rend ensuite 2 pièces : refusé | Un avoir de prix ne consomme pas les quantités |
| R03 | Un acompte remboursé peut servir une deuxième fois | Acompte de 500 DT rendu au client, puis utilisé pour « régler » sa facture suivante | Lier le remboursement à l'acompte |
| A03 | Un mauvais prix d'achat reste après l'annulation | 200 DT tapé au lieu de 20, réception annulée : le prix fournisseur reste à 200 DT | Remettre l'ancien prix à l'annulation |
| A05 | Une facture fournisseur plus chère que la réception passe sans alerte | Reçu à 20 DT, facturé à 25 DT : le coût reste à 20 DT, la marge affichée est trop belle | Alerte et coût moyen corrigé |
| D04 | Un format de numéro sans l'année bloque tout au 1er janvier | Le premier document de janvier donne une erreur technique | Refuser ce format dans les paramètres |

**D04 ne touche pas le format d'origine**, qui contient l'année. À vérifier avant le 1er janvier dans *Paramètres* si le format a été changé : il doit contenir `{YY}` ou `{YYYY}`.

**En attendant, pour V11 :** saisir la correction de prix en ligne libre (« Erreur de prix »), sans l'article. Le retour reste alors possible (V12).

## B. Gênant, on peut contourner

**Erreurs de saisie que rien ne signale**

- Prix de vente dix fois trop cher (V18) ; prix d'achat dix fois trop cher (A04).
- Commande de 1 000 au lieu de 10, bien plus que le stock (V19).
- Même facture saisie deux fois (V16) ; même encaissement en espèces saisi deux fois (R11).
- Même facture fournisseur avec un numéro écrit autrement (A11) : risque de la payer deux fois.
- BL daté d'il y a deux ans (D02).
- Facture à une société sans matricule fiscal (V24).
- Vente à un client désactivé (V22) ou d'un article archivé (V23).
- Avoir sans facture d'origine, sans limite de montant (V13) ; remboursement à un client qui n'a rien payé (R04).
- Même client créé deux fois (C01), sans moyen de fusionner les fiches (C02).

**Stock**

- Livrer à un client la marchandise réservée pour un autre (V20).
- Un BL en brouillon libère la réservation (V28).
- Le réapprovisionnement lancé deux fois crée deux commandes (A13).
- Le gérant et l'administrateur passent sous zéro sans être prévenus : transfert (S02), ajustement (S03), réception annulée (A07). Un employé sans ce droit est bien refusé.
- Un ajustement, un transfert ou un inventaire validé ne s'annule pas (S01).
- Désactiver un dépôt plein (S07), ou changer en service un article qui a du stock (S06).

**Changements d'avis**

- Retour partiel avant la facture : le BL ou la réception est à refaire (V07, A08).
- Le client demande un délai : l'échéance d'une facture validée ne se change pas (V14).
- Facturer un BL à un autre client que prévu, par exemple une autre société du même patron : le BL est à refaire (L11).
- Annuler une facture d'un mois passé, sans mise en garde (V26). Un avoir est souvent préférable.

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

- **Ordre libre, si les documents sont liés** : facture sans commande, facture avant le BL, paiement avant la facture, vente avant d'avoir saisi la réception, saisie en retard.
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

## Questions pour vous

Les propositions suivent la règle ci-dessus. Le tableau « on bloque / on prévient » est aussi à valider.

1. **Annuler une facture déjà remise au client.** Proposition : permis avec une alerte, et bloqué seulement si le mois est clôturé. À confirmer avec votre comptable.
2. **Retour avant facture.** Proposition : un « bon de retour » simple, partiel, depuis le BL ou la réception.
3. **Avoir sans facture.** Proposition : permis, avec une alerte.
4. **Prix anormal.** Proposition : prévenir à partir de 50 % d'écart.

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
