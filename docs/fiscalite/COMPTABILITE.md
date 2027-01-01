# Comptabilité : règles suivies et points à confirmer

Pour l'expert-comptable de l'entreprise et pour qui modifie l'application. Rédigé le 31/12/2026.

**Le choix des comptes et des lignes des états est le nôtre, d'après la norme NC 01. Aucun expert-comptable ne l'a encore validé.**

## À confirmer par l'expert-comptable

1. La ligne du bilan et de l'état de résultat donnée à chaque compte (`shared/src/ledger/statements.ts`).
2. Les comptes du timbre : 4371 pour le timbre facturé (subdivision courante, absente de NC 01), 6654 pour le timbre payé.
3. Le FODEC payé aux fournisseurs, compté dans le coût d'achat.
4. Le prorata d'amortissement de la première année : en jours sur 365. Un bien inscrit après la clôture de son année rattrape l'amortissement manqué sur le premier exercice ouvert.
5. Les taux de CNSS proposés : 9,68 % pour le salarié ; 17,07 % plus 0,4 % d'accident du travail pour l'employeur. Le taux d'accident dépend de l'activité (0,4 % à 4 %).
6. La contribution sociale de solidarité des sociétés pour 2026 : 1 % du bénéfice, 400 DT au moins (sociétés à 20 %), d'après le recueil des textes.
7. La valeur du stock : quantités de fin d'année au coût moyen **d'aujourd'hui**, à remplacer par l'inventaire.
8. L'import du fichier CSV dans un vrai Ciel Compta. Nous ne l'avons pas essayé. Le format XIMPORT de Ciel ne décrit que 2 décimales : vérifiez les millimes.
9. Les numéros des comptes de TVA par taux (voir « TVA par taux »), quand l'option est activée. Ils finissent par le taux (4367119 = 19 %), parce que NC 01 réserve 436711 et 436712 à la TVA sur les débits et sur les encaissements.
10. Les fournisseurs d'immobilisations : tout passe par 401. NC 01 prévoit 404.
11. Les honoraires d'avocat, de notaire et d'huissier à 7 % de TVA depuis le 1er janvier 2027 (loi de finances 2027), 19 % avant.
12. Les comptes 56, 57 et 76, absents de NC 01 : s'ils sont utilisés, les états les comptent avec les liquidités et les produits.
13. Le rattachement à l'année se fait hors taxes, sans compte de TVA en attente : 408, 418, 471 et 472 (voir « Fin d'exercice »).
14. Le résultat fiscal : lignes proposées, ordre des déductions, contribution sociale des personnes physiques : un demi-point pour 2025, un point pour 2026. La presse dit le demi-point prolongé à 2026 et supprimé au 1er janvier 2027 : à vérifier sur les textes.
15. Les flux de trésorerie : associés au financement, chèques à encaisser comptés comme de l'argent.
16. La TVA des immobilisations achetées par facture : sur son propre compte en comptabilité (43662), mais avec les autres achats dans la déclaration mensuelle. Le total est le même ; le formulaire demande-t-il une ligne séparée ?
17. La TVA d'une voiture de tourisme : l'application la déduit comme les autres et affiche seulement un avertissement à l'inscription du bien.

## Obligation de dépôt du programme

L'article 62 du code de l'IRPP et de l'IS demande à l'entreprise qui tient sa comptabilité sur ordinateur de déposer un exemplaire du programme au bureau de contrôle des impôts. Voyez avec l'expert-comptable comment le faire avant d'utiliser ces livres comme comptabilité officielle.

La loi 96-112 demande aussi un journal général et un livre d'inventaire cotés et paraphés, et la conservation pendant dix ans.

## Écritures automatiques

| Événement | Débit | Crédit |
|---|---|---|
| Facture de vente | 411 | 707 ou 705, 43671 TVA, 43678 FODEC, 4371 timbre |
| Facture d'achat | 607, 604, 6068 ou le compte choisi, 43666 TVA, 6654 timbre | 401 |
| Achat d'immobilisation | 2x, 43662 TVA | 401 |
| Encaissement en espèces ou virement | 541 ou 532x, 4341 retenue subie | 411 |
| Chèque reçu, puis encaissé | 5312, puis 532x | 411, puis 5312 |
| Traite reçue, puis encaissée | 413, puis 532x | 411, puis 413 |
| Règlement d'un fournisseur | 401 | 532x ou 541, 432 retenue faite |
| Traite ou chèque postdaté émis, puis débité | 401, puis 403 | 403, puis 532x |
| Déclaration déposée | 43671, 6651 TCL, 6611 TFP, 6612 FOPROLOS | 43666, 43651 TVA à payer, 437 |

Un avoir fait l'écriture contraire. Chaque compte se change dans Paramètres → Automatismes.

### TVA par taux (option)

Désactivée au départ. Une fois activée, chaque taux a son compte sous celui de son type :

| Taux | Collectée | Déductible | Immobilisations |
|---|---|---|---|
| 19 % | 4367119 | 4366619 | 4366219 |
| 13 % | 4367113 | 4366613 | 4366213 |
| 7 % | 4367107 | 4366607 | 4366207 |

- Les numéros se changent dans les paramètres. Un autre taux reçoit son compte dès sa première facture.
- Les mois validés gardent le compte unique. Un document de ces mois corrigé plus tard y revient aussi.
- Une dépense saisie à la main prend le taux trouvé d'après ses montants, ou celui choisi. Avec plusieurs taux, elle reste sur 43666.
- La déclaration déposée solde chaque compte du mois, y compris 43662 pour les immobilisations achetées sur facture.

Une facture fournisseur reçue en retard est inscrite au mois de sa réception, comme dans la déclaration.

## Validation et corrections

- Les écritures d'un mois validé reçoivent un numéro par journal et par année, et ne changent plus (NC 01, § 61).
- Si leur document change ensuite, l'application inscrit une écriture inverse et la nouvelle écriture au premier jour ouvert. Le libellé porte la date réelle.
- Seul un administrateur rouvre un mois, avec un motif gardé dans le journal d'activité. Les corrections encore ouvertes disparaissent et les documents reviennent à leur vraie date.
- Un compte automatique remplacé alors que des mois sont validés garde ses écritures ; son solde passe au nouveau compte au premier jour ouvert.
- Un avoir reprend les comptes de sa facture, même choisis à la main. Une facture qui mélange une immobilisation et une dépense partage sa TVA entre 43662 et 43666.
- Un chèque encaissé puis rejeté garde ses deux mouvements de banque.
- Une déclaration déposée de nouveau avec un montant plus grand se paie par un complément.

## Fin d'exercice

- **Rattachement à l'année** : reçu et pas facturé en 607 / 408, livré et pas facturé en 418 / 707, factures de l'année inscrites après elle en 6x / 408. Les cas saisis à la main utilisent aussi 471 et 472. L'écriture contraire est datée du 1er janvier.
- **Stock** : la variation passe par 37 et 6037.
- **Immobilisation achetée par facture** : la ligne, ou la quantité gardée, passe de l'achat (607…) au compte du bien, et sa part de TVA de 43666 à 43662. Le total, le fournisseur et le règlement ne changent pas. Un retour au fournisseur est pris d'abord sur la quantité non gardée, une remise se partage entre les deux. Après validation : annulation et nouvelle écriture au premier jour ouvert, y compris pour la déclaration déposée.
- **Amortissements** : linéaires, aux taux du décret 2008-492 (5, 10, 15, 20 et 33,33 %). En dessous de 500 DT hors taxes, l'achat peut passer en charge.
- **Impôt** : compté sur le résultat fiscal (voir ci-dessous). Les retenues subies (4341) puis les acomptes (4342) en sont déduits ; le reste va en 4343.
- **À nouveaux** : les soldes des classes 1 à 5 sont repris au 1er janvier, clients et fournisseurs un par un ; le résultat va en 131 ou 135.

## Flux de trésorerie

Modèle indirect de NC 01 (annexe 5), `shared/src/ledger/cashflow.ts`. Chaque compte est sur une seule ligne ; le total est égal au mouvement des comptes 53 à 58 et 506.

- Les comptes courants d'associés (442) et le compte de l'exploitant (108) sont au financement.
- Les intérêts payés restent dans l'exploitation, comme dans le modèle.
- Une immobilisation achetée par facture passe par 401 : si elle n'est pas payée à la fin de l'année, son prix est quand même dans les décaissements, et la dette dans la variation des fournisseurs.
- Les chèques reçus pas encore encaissés (5312) comptent comme de l'argent.

## Résultat fiscal

Ordre du tableau de détermination du résultat fiscal, `shared/src/ledger/taxresult.ts`.

- **Proposé d'après les livres** : provisions (6817, 686), reprises (78), intérêts à 8 % sur les comptes d'associés débiteurs, jour par jour (art. 48 VII). Le reste se saisit.
- **Ordre des déductions** : déficits de moins de cinq ans, les plus anciens d'abord, puis amortissements de l'année, puis amortissements reportés (art. 48 IX).
- **Provisions admises** : la moitié du bénéfice au plus.
- **Impôt** : 20, 10 ou 35 %, ou le barème de l'art. 44 pour une personne physique. Base arrondie au dinar inférieur.
- **Minimum** : 0,2 % du chiffre d'affaires TTC et 500 DT (300 DT pour une personne physique) ; 0,1 % et 300 DT à 10 %.
- **Contribution sociale** : 1 point, 400 DT au moins (200 DT à 10 %, 500 DT à 35 %). Exercices jusqu'à 2025 : 3 points, 4 à 35 %, un demi-point pour une personne physique.

## Non fait

Notes aux états financiers, fichiers XML de la liasse (le schéma en vigueur est à obtenir sur TEJ), bulletins de paie, devises.

## Sources

- NC 01, norme comptable générale : http://www.procomptable.com/normes/NC01.pdf
- Décret 2008-492, taux d'amortissement : https://www.jurisitetunisie.com/tunisie/codes/cirppis/08-0492.htm
- Loi 96-112, système comptable des entreprises : https://www.cmf.tn/sites/default/files/pdfs/reglementation/textes-reference/loi_96-112_301296_fr.pdf
- Loi de finances 2025, taux de l'IS : https://www.jurisitetunisie.com/tunisie/codes/lf2025/loifinances2025-37_fr.html
- Contribution sociale de solidarité, note commune 1/2026 : https://jibaya.tn/ar/docs/note-commune-n01-2026/
- Bien de faible valeur : https://taxsummaries.pwc.com/tunisia/corporate/deductions
- Import dans Ciel : https://fr-kb.sage.com/portal/app/portlets/results/viewsolution.jsp?solutionid=211010160107108
