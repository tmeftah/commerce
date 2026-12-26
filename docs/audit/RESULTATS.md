# Résultats du dernier audit

> Fichier écrit par `make audit`. Ne pas le modifier à la main. L'analyse est dans [RAPPORT.md](RAPPORT.md).

**26/12/2026** : 96 situations jouées, **45 conformes**, **51 écarts** (A : 12, B : 32, C : 7).

A = à corriger avant la production · B = gênant, on peut contourner · C = confort.

## Ventes

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| V01 | Le client renonce à un devis déjà validé | Le devis s'annule avec un motif | Annulé, motif et numéro conservés. | ✅ |
| V02 | Le client annule sa commande avant la livraison | La marchandise réservée est libérée | Réservation 8 → 0, stock inchangé. | ✅ |
| V03 | Commande de 10, 4 livrés, le client ne veut plus le reste | On peut solder le reste : la réservation des 6 tombe | Annulation refusée (« Des documents ont été générés à partir de celui-ci : annulez-les d'abord. »), pas de fonction « Solder » (404) : 6 pièces restent réservées sans fin. | ❌ A |
| V04 | Le client veut changer sa commande validée, rien n'est livré | Annuler, dupliquer, corriger | Trois gestes, prix convenu gardé, réservation juste. | ✅ |
| V05 | Annuler une commande alors qu'un BL brouillon existe | Le message dit de supprimer le brouillon | « Des documents ont été générés à partir de celui-ci : annulez-les d'abord. » : or un brouillon ne s'annule pas, il se supprime. Le document en cause n'est pas nommé. | ❌ C |
| V06 | BL validé avec une quantité fausse, pas encore facturé | Annuler le BL, le refaire : stock et reste à livrer justes | Stock 10 → 5, il reste 1 à livrer. | ✅ |
| V07 | Le client rend 2 pièces sur 6 livrées, avant la facture | Un retour partiel sans refaire le BL | « Un(e) bon de livraison ne peut pas être transformé(e) en avoir. » Il faut annuler le BL entier et le refaire avec 4, ou facturer 6 puis faire un avoir de 2. | ❌ B |
| V08 | Le client rend un article déjà facturé et payé | Avoir, retour en stock, remboursement, solde à zéro | Stock 7 → 8, solde client 0. | ✅ |
| V09 | Le client rend un article cassé | Avoir sans retour en stock | Le stock ne bouge pas (case « Retour en stock » décochée). | ✅ |
| V10 | Facture faite au mauvais client, déjà réglée | Libérer le règlement, annuler, refaire au bon client | Annulation bloquée tant que le règlement est là, puis tout se corrige. Stock sorti une seule fois. | ✅ |
| V11 | Prix facturé trop cher, corrigé par un avoir, puis le client rend des pièces | Les deux corrections sont possibles | L'avoir de 10 × 10 DT (sur 1 100 DT facturés) consomme les 10 pièces : le retour est refusé, « Tout a déjà été transformé en avoirs. » | ❌ A |
| V12 | Même cas, correction de prix saisie en ligne libre | Contournement de V11 | Une ligne libre « Erreur de prix » laisse le retour possible. | ✅ |
| V13 | Avoir sans facture d'origine | Au moins une alerte : rien ne limite le montant | Avoir de 59500 DT validé sans alerte pour un client qui n'a jamais acheté ; 50 pièces entrent en stock. | ❌ B |
| V14 | Le client demande un délai de paiement après la facture | Changer l'échéance sans refaire la facture | « Seuls les brouillons peuvent être modifiés. » La facture reste « en retard ». | ❌ B |
| V15 | N° de bon de commande du client oublié sur une facture validée | Ajouter la référence sans refaire la facture | « Seuls les brouillons peuvent être modifiés. » Il faut annuler et refaire la facture (nouveau numéro). | ❌ C |
| V16 | Même facture saisie deux fois (sans devis ni commande) | Une alerte avant de valider | Même client, même jour, mêmes lignes, même total : aucune alerte. | ❌ B |
| V17 | Le même article scanné sur deux lignes | Une alerte, ou les lignes regroupées | Aucune alerte à la validation. | ❌ C |
| V18 | Prix tapé dix fois trop cher | Une alerte si le prix est loin du tarif | Tarif 100 DT, facturé 1 000 DT : aucune alerte (seule la vente à perte est contrôlée). | ❌ B |
| V19 | Commande de 1 000 au lieu de 10 : bien plus que le stock | Une alerte à la validation de la commande | 10 en stock, 1 000 commandés : aucune alerte. Le manque n'apparaît qu'au BL. | ❌ B |
| V20 | Livrer à un client la marchandise réservée pour un autre | Une alerte | BL validé sans alerte. Disponible : -10. Le premier client ne sera pas servi. | ❌ B |
| V21 | Transformer un devis expiré | Une alerte : les prix ont pu changer | Devis expiré depuis 60 jours, transformé et prêt à valider sans alerte. | ❌ C |
| V22 | Vendre à un client désactivé | Refus ou alerte | Facture créée et validable sans alerte (par exemple en dupliquant un ancien document). | ❌ B |
| V23 | Vendre un article archivé | Refus ou alerte | Facture créée et validable sans alerte. | ❌ B |
| V24 | Facturer une société sans matricule fiscal | Une alerte avant de valider | Aucune alerte. Le client réclamera une facture corrigée. | ❌ B |
| V25 | Annuler par erreur le bon document | Le refaire depuis l'origine, sans rien perdre | La commande se retransforme, même total. Le numéro annulé reste dans la liste. | ✅ |
| V26 | Annuler une facture d'il y a deux mois, déjà remise au client | Une alerte : un avoir est préférable | Annulée sans mise en garde : le chiffre d'affaires et la TVA d'un mois déjà déclaré changent. Seule la clôture de période l'empêche. | ❌ B |
| V27 | Le client change d'adresse ou de nom après la facture | L'ancienne facture ne change pas | La facture garde l'adresse d'origine. | ✅ |
| V28 | Un BL reste en brouillon | La marchandise reste réservée tant qu'elle n'est pas sortie | Le brouillon suffit à libérer la réservation : 10 affichés disponibles alors qu'ils sont promis. | ❌ B |
| V29 | Deux employés transforment la même commande | Le deuxième est refusé | Un seul document créé. « Tout a déjà été transformé en factures. » | ✅ |
| V30 | Le client ajoute 3 pièces à une commande déjà livrée en partie | Le BL accepte une ligne en plus | Ligne ajoutée au BL : 8 sortis, commande soldée. | ✅ |
| V31 | Annuler l'avoir d'une facture | La facture redevient due du même montant | Reste dû rétabli en entier. | ✅ |

## Achats

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| A01 | Commandé 10, reçu 8 : le reste ne viendra jamais | On peut solder la commande fournisseur | Annulation refusée, pas de fonction « Solder » (404). Les 2 manquants comptent toujours « en commande » : le réapprovisionnement ne les redemande pas. | ❌ A |
| A02 | Le fournisseur livre 12 au lieu de 10 | On peut recevoir les 12 | Taper 12 est refusé (« Certains champs sont invalides. Dépasse la quantité restante sur le document d'origine (10). »), mais une 2e ligne de 2 passe. | ✅ |
| A03 | Prix de réception tapé dix fois trop haut, puis bon annulé | Le prix fournisseur revient à l'ancien | Coût moyen rétabli (20 DT), mais le prix fournisseur reste à 200 DT : prochaines commandes et prix de vente calculés faux. | ❌ A |
| A04 | Prix de réception dix fois trop haut, avant de valider | Une alerte si le prix s'écarte du dernier achat | De 20 à 200 DT : aucune alerte. Le coût moyen et le prix fournisseur suivent l'erreur. | ❌ B |
| A05 | La facture du fournisseur est plus chère que la réception | Une alerte et un coût moyen corrigé | Reçu à 20, facturé à 25 : aucune alerte, le coût moyen reste à 20 DT. La marge affichée est trop belle. | ❌ A |
| A06 | Corriger une réception déjà facturée | Un ordre clair : facture, puis réception | D'abord refusé (« Des documents ont été générés à partir de celui-ci : annulez-les d'abord. »), puis tout s'annule. | ✅ |
| A07 | Annuler une réception dont la marchandise est déjà vendue | Refus, ou confirmation pour un responsable | Sans le droit « stock négatif » : refusé, « Stock insuffisant — AUD-ART-13 (Article audit 13) : il manque 7. ». Mais administrateur et gérant annulent sans être prévenus : stock -7. | ❌ B |
| A08 | Rendre au fournisseur des pièces défectueuses avant sa facture | Un retour partiel depuis la réception | « Un(e) bon de réception ne peut pas être transformé(e) en avoir fournisseur. » Il faut annuler la réception et la refaire, ou passer par un ajustement de stock. | ❌ B |
| A09 | Numéro de facture fournisseur mal tapé, vu après validation | Corriger le numéro sans tout refaire | « Seuls les brouillons peuvent être modifiés. » Si elle est payée, il faut aussi défaire le règlement. | ❌ C |
| A10 | La même facture fournisseur arrive deux fois | Refus | « Le n° f-2026-77 de ce fournisseur est déjà enregistré. Déjà saisi : FF26-00004 du 26/12/2026. » | ✅ |
| A11 | Même numéro, écrit autrement (F2026/77 et F-2026-77) | Une alerte | Acceptée sans alerte : même fournisseur, même jour, même montant. Risque de payer deux fois. | ❌ B |
| A12 | Retour au fournisseur d'une marchandise facturée et payée | Avoir, stock sorti, remboursement, solde à zéro | Stock 0, solde 0 DT. | ✅ |
| A13 | Relancer deux fois le réapprovisionnement | Pas de commandes en double | 2 commandes brouillon pour le même besoin : les brouillons ne sont pas comptés. | ❌ B |
| A14 | Date de réception dans le futur | Refus | « La date du 29/12/2026 est dans le futur : corrigez-la avant d'enregistrer. » | ✅ |

## Stock

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| S01 | Transfert validé par erreur | Un bouton « Annuler » | Pas d'annulation (404) pour les ajustements, transferts et inventaires : il faut saisir soi-même l'opération inverse, sans lien avec la première. | ❌ B |
| S02 | Transférer plus que le stock | Refus pour un employé, confirmation pour un responsable | Employé : refusé, « Stock insuffisant — AUD-ART-2 (Article audit 2) : il manque 2. ». Mais administrateur et gérant valident sans être prévenus : le dépôt passe à -2. | ❌ B |
| S03 | Ajustement de −100 au lieu de −10 | Refus pour un employé, confirmation pour un responsable | Employé : refusé. Mais administrateur et gérant valident sans être prévenus : stock -80. | ❌ B |
| S04 | Ventes faites entre le comptage et sa validation | Elles restent comptées | Compté 19, vendu 5 : stock 14. | ✅ |
| S05 | Erreur dans un inventaire validé | Refaire un comptage corrige | Le deuxième comptage remet 20 ; les deux restent dans l'historique. | ✅ |
| S06 | Changer un article stocké en service alors qu'il a du stock | Refus, avec la marche à suivre | Accepté sans alerte : les 10 pièces ne sont plus suivies, les ventes ne sortent plus rien. | ❌ B |
| S07 | Désactiver un dépôt qui contient du stock | Refus, avec la marche à suivre | Accepté sans alerte : la marchandise reste dans un dépôt qu'on ne peut plus choisir. | ❌ B |
| S08 | Vendre plus que le stock | Refus pour un vendeur, confirmation pour un responsable | « Stock insuffisant — AUD-ART-9 (Article audit 9) : il manque 3. » | ✅ |
| S09 | Annuler un BL : la marchandise revient | Retour dans le même dépôt | Les 4 pièces reviennent dans leur dépôt. | ✅ |
| S10 | Supprimer un article déjà vendu | Refus, archivage proposé | « Ce produit est utilisé dans des documents : archivez-le plutôt. » | ✅ |

## Règlements

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| R01 | Montant encaissé mal tapé | Annuler et refaire ; la facture redevient due | Facture due en entier, règlement gardé « Annulé ». | ✅ |
| R02 | Le client paie trop | Le surplus reste en avance et sert plus tard | Avance de 50 DT, utilisée sur la facture suivante. | ✅ |
| R03 | Acompte de 500 DT remboursé car le client annule | L'acompte ne peut plus servir | Solde 0 après remboursement, mais les 500 DT restent proposés : la facture suivante passe « réglée » avec cet argent déjà rendu, alors que le client doit 477 DT. | ❌ A |
| R04 | Rembourser un client qui n'a rien payé | Une alerte | 800 DT sortis de la caisse sans avoir ni avance : aucune alerte. | ❌ B |
| R05 | Chèque sans provision | La facture redevient due, on peut le représenter | Impayé : facture due. Représenté : facture réglée. | ✅ |
| R06 | « Encaissé » cliqué par erreur sur un chèque | Revenir en arrière | « RC26-00006 : action impossible dans son état actuel. » Il faut le déclarer « impayé » puis le représenter : l'historique dit que le client a eu un impayé. | ❌ B |
| R07 | Numéro de chèque ou échéance mal tapés | Corriger sans annuler | Pas de modification (404) : annuler, ressaisir, refaire le lettrage, nouveau numéro de reçu. | ❌ C |
| R08 | Le client remplace son chèque par des espèces | Rendre le chèque, encaisser les espèces | Annuler avec le motif « chèque rendu », puis encaisser. | ✅ |
| R09 | Annuler une facture payée car le client annule son achat | L'argent reste au compte du client | D'abord refusé (« Des règlements sont lettrés sur ce document : annulez-les ou modifiez leur lettrage d'abord. »), puis le montant devient une avance. | ✅ |
| R10 | Il manque 50 millimes sur une facture | Solder le petit écart | Pas de fonction pour l'arrondi (404) : la facture reste « partielle » et finit « en retard » pour 0,050 DT, sauf à faire un avoir. | ❌ B |
| R11 | Même encaissement en espèces saisi deux fois | Une alerte | Même client, même jour, même montant : aucune alerte (seuls les chèques sont contrôlés). | ❌ B |
| R12 | Même chèque saisi deux fois | Une confirmation est demandée | « Le n° 5005 est déjà enregistré : RC26-00014 du 26/12/2026, 100,000 DT. » | ✅ |
| R13 | Annuler l'avoir déjà utilisé sur une autre facture | L'autre facture redevient due | Reste dû rétabli sur l'autre facture. | ✅ |
| R14 | Avance d'un client désormais oubliée, il achète à nouveau | L'avance est visible sur sa facture | L'avance de 50 DT est dans le solde du client. | ✅ |
| R15 | Retenue à la source oubliée au premier règlement partiel | Proposée aux règlements suivants | Facture de 2381 DT au-dessus du seuil, mais le reste (881 DT) est en dessous : l'écran ne propose plus la retenue. | ❌ B |

## Fiches et comptes

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| C01 | Créer deux fois le même client (même matricule fiscal) | Une alerte | Accepté sans alerte : ses factures et ses règlements se partagent entre deux comptes, et son plafond de crédit est contourné. | ❌ B |
| C02 | Regrouper deux fiches du même client | Une fonction « Fusionner » | Pas de fusion (404) : les documents restent sur deux fiches. | ❌ B |
| C03 | Supprimer un client qui a des factures | Refus, désactivation proposée | « Ce client a 1 document(s) : désactivez-le plutôt. » | ✅ |
| C04 | Supprimer un client qui n'a qu'une avance | Refus avec la raison | Refusé (500), mais le message n'explique pas pourquoi : « Erreur interne du serveur. » | ❌ C |
| C05 | Un vendeur essaie d'annuler une facture | Refus | « Vous n'avez pas la permission d'effectuer cette action. » | ✅ |
| C06 | Un vendeur supprime le brouillon d'un collègue | Une trace de ce qui a été supprimé | Supprimé. Le journal dit qui et quand, mais pas le client, les lignes ni le montant : rien ne permet de le refaire. | ❌ B |
| C07 | Deux personnes modifient le même brouillon | La deuxième est prévenue | « Ce brouillon a été modifié entre-temps par Administrateur. Rechargez-le avant de continuer. » | ✅ |
| C08 | Vendre à un client au-delà de son plafond | Alerte ou blocage, selon le réglage | « Plafond de crédit dépassé : l'encours du client atteindrait 596,000 DT pour un plafond de 100,000 DT. » | ✅ |

## Dates et fin d'année

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| D01 | Facture datée de demain | Refus | « La date du 27/12/2026 est dans le futur : corrigez-la avant d'enregistrer. » | ✅ |
| D02 | BL daté d'il y a deux ans par erreur | Une alerte | Validé sans alerte sous le n° BL24-00001. Seule une période clôturée l'empêche. | ❌ B |
| D03 | Facture de décembre validée en janvier, après la première facture de janvier | Message clair, confirmation possible pour un responsable | « Date antérieure à FA27-00001 du 02/01/2027 : les numéros ne suivraient plus l'ordre des dates. » Un responsable peut confirmer ; le numéro suit l'année 2026. | ✅ |
| D04 | Format de numéro sans l'année : première facture de janvier | Refuser ce réglage, ou continuer la suite | Réglage accepté, puis le 2 janvier plus rien ne se valide (500 : « Erreur interne du serveur. ») : le compteur repart à 1 et le numéro existe déjà. | ❌ A |
| D05 | Commande de décembre livrée en janvier | La suite se fait normalement | BL BL27-00001, nouvelle suite de janvier. | ✅ |

## Ordre libre

| N° | Situation | Attendu | Ce que fait l'application | |
|---|---|---|---|---|
| L01 | Vente au comptoir : facture directe, sans devis, commande ni BL | Accepté, le stock sort | Accepté, stock 10 → 7. | ✅ |
| L02 | Commande facturée d'abord, livrée ensuite | La marchandise sort une seule fois | Stock 10 → 6, plus rien de réservé. | ✅ |
| L03 | Facture directe, puis le client demande un BL | Un BL depuis la facture, sans sortir le stock deux fois | Impossible depuis la facture. Un BL saisi à part ressort la marchandise : stock 4 au lieu de 7, sans alerte. | ❌ A |
| L04 | BL saisi à la main alors qu'une commande du client existe | Rattacher le BL à la commande, ou au moins prévenir | Sans lien ni alerte : 4 livrés, mais 4 toujours réservés. La commande risque d'être livrée une deuxième fois. | ❌ A |
| L05 | Facture saisie à la main alors que la marchandise est déjà sortie par un BL | Rattacher la facture au BL, ou au moins prévenir | Sans lien ni alerte : stock 2 au lieu de 6, et le BL reste « à facturer ». | ❌ A |
| L06 | Réception saisie à la main alors qu'une commande fournisseur existe | Rattacher la réception, ou au moins prévenir | Sans lien ni alerte : la commande attend toujours 10 pièces déjà reçues. | ❌ A |
| L07 | Vendu avant d'avoir saisi la réception | Un responsable peut passer ; stock et coût justes après la réception | Alerte à confirmer, puis stock 7 et coût 20 DT. | ✅ |
| L08 | Facture du fournisseur saisie avant la réception de la même commande | La marchandise entre une seule fois | Stock 10. | ✅ |
| L09 | Le client paie avant la facture | L'argent attend, puis règle la facture | Facture réglée, le reste demeure en avance. | ✅ |
| L10 | Prix, quantité et articles changés au moment de facturer la commande | Accepté ; le reste à facturer suit | Accepté : 3 facturés, 2 encore à servir, article ajouté sorti. | ✅ |
| L11 | Facturer un BL à un autre client que prévu (société du même patron) | Possible avant validation | « Certains champs sont invalides. La ligne d'origine doit provenir d'un document validé du même client. » Il faut annuler le BL et le refaire à l'autre client. | ❌ B |
| L12 | BL saisi trois jours après la sortie | Date passée acceptée | Accepté à sa vraie date. | ✅ |
| L13 | Commande de 6 : BL de 4 facturé, puis les 2 autres facturés directement | 6 sortis, plus rien de réservé | Stock juste (4), mais 2 pièces restent réservées alors que tout est servi : le calcul ne compte que la plus grande des deux parties. | ❌ A |
