import type { Assistant } from "../types";

/** Questions that lead to the right action. `to` names another node of the same assistant. */
export const ASSISTANTS: Assistant[] = [
  {
    id: "facture-fausse",
    title: "Ma facture est fausse, que faire ?",
    summary: "Corriger, annuler ou faire un avoir : deux ou trois questions pour choisir.",
    module: "sales",
    nodes: {
      start: { q: "La facture est-elle validée ?", note: "Une facture validée a un numéro, comme FA26-00374.", choices: [{ label: "Non, c'est un brouillon", to: "brouillon" }, { label: "Oui", to: "recue" }] },
      brouillon: { answer: { title: "Modifiez-la simplement", tone: "ok", steps: ["Changez ce qui est faux et enregistrez.", "Vous n'en voulez plus ? Menu {{Plus}} → {{Supprimer le brouillon}}. Aucun numéro n'est perdu."] } },
      recue: { q: "Le client l'a-t-il déjà reçue ?", note: "Sur papier, par e-mail ou en photo.", choices: [{ label: "Oui", to: "avoir" }, { label: "Non, pas encore", to: "bloquee" }] },
      avoir: { answer: { title: "Faites un avoir", tone: "ok", steps: ["Ouvrez la facture, puis {{Transformer en…}} → {{Avoir}}.", "Tout est faux ? Gardez toutes les lignes, validez, puis refaites une facture juste.", "Seul un prix est faux ? Décochez {{Retour en stock}} et mettez la différence comme prix."], article: "faire-avoir" } },
      bloquee: { q: "Est-elle déjà payée, ou son mois est-il déclaré ?", choices: [{ label: "Elle est payée, même en partie", to: "payee" }, { label: "Le mois est déclaré", to: "declaree" }, { label: "Ni l'un ni l'autre", to: "admin" }] },
      payee: { answer: { title: "Libérez d'abord le règlement", tone: "warn", steps: ["Dans la carte {{Règlements}}, ouvrez le règlement.", "Modifiez son lettrage ([[l]]) pour le garder en acompte. S'il est faux aussi, annulez-le.", "Revenez à la facture : elle peut de nouveau être annulée. Pour garder son numéro et la corriger, demandez à un administrateur."], article: "encaisser" } },
      declaree: { answer: { title: "Faites un avoir daté d'aujourd'hui", tone: "warn", steps: ["Le mois est clos : la facture ne change plus.", "L'avoir comptera dans la déclaration de ce mois-ci."], article: "periode-cloturee" } },
      admin: { q: "Avez-vous le droit de corriger une facture ?", note: "Il est réservé à l'administrateur. Si vous l'avez, {{Corriger la facture}} apparaît dans le menu {{Plus}}.", choices: [{ label: "Oui", to: "corriger" }, { label: "Non", to: "annuler" }] },
      corriger: { answer: { title: "Corrigez-la", tone: "ok", steps: ["Menu {{Plus}} → {{Corriger la facture}} ([[m]]).", "Changez le client, les lignes ou les prix, puis {{Enregistrer la correction}}.", "Le numéro et la date ne changent pas. Le stock et le solde suivent."], article: "corriger-facture" } },
      annuler: { answer: { title: "Annulez-la et refaites-la", tone: "ok", steps: ["Menu {{Plus}} → {{Annuler le document}}, avec un motif.", "Menu {{Plus}} → {{Dupliquer}} pour repartir de la même facture.", "L'ancienne garde son numéro, avec la mention « Annulé »."], article: "corriger-facture" } },
    },
  },
  {
    id: "stock-faux",
    title: "Le stock ne correspond pas, pourquoi ?",
    summary: "Retrouver la cause d'un écart avant de corriger la quantité.",
    module: "stock",
    nodes: {
      start: { q: "Que voyez-vous dans l'application ?", choices: [{ label: "Plus que sur l'étagère", to: "plus" }, { label: "Moins que sur l'étagère", to: "moins" }, { label: "Un stock négatif", to: "negatif" }] },
      plus: { q: "De la marchandise est-elle sortie sans document ?", note: "Casse, échantillon, usage interne, livraison faite à la main.", choices: [{ label: "Oui, vendue ou livrée", to: "saisir" }, { label: "Oui, cassée ou perdue", to: "casse" }, { label: "Je ne sais pas", to: "mouvements" }] },
      moins: { q: "Une livraison de fournisseur est-elle arrivée récemment ?", choices: [{ label: "Oui", to: "reception" }, { label: "Non", to: "double" }] },
      negatif: { answer: { title: "Il manque une entrée", tone: "warn", steps: ["Vous avez vendu des articles que l'application n'a jamais vus entrer.", "Cherchez la réception ou la facture fournisseur non saisie, ou restée en brouillon, et validez-la.", "Pas de document ? Vérifiez que la vente a été faite sur le bon dépôt."], article: "receptionner" } },
      saisir: { answer: { title: "Saisissez le document oublié", tone: "ok", steps: ["Regardez d'abord s'il existe en **brouillon** : un brouillon ne sort rien du stock.", "Sinon, créez le bon de livraison ou la facture. Le stock suivra."], article: "devis-commande-livraison" } },
      casse: { answer: { title: "Faites un ajustement", tone: "ok", steps: ["[[mod+k]], tapez « ajustement ».", "Mettez la quantité perdue en négatif, avec le motif."], article: "ajuster-transferer" } },
      reception: { answer: { title: "Vérifiez la réception", tone: "ok", steps: ["Ouvrez la commande : est-elle transformée en réception, et la réception est-elle **validée** ?", "La quantité reçue est-elle la bonne ? Un carton compté pour une pièce est une erreur fréquente."], article: "receptionner" } },
      double: { answer: { title: "Cherchez une sortie en double", tone: "warn", steps: ["Dans {{État du stock}}, cliquez sur la quantité {{En stock}} de l'article pour voir ses mouvements.", "Deux sorties identiques le même jour ? Un document a sans doute été saisi deux fois. Annulez celui en trop."], article: "stock-faux" } },
      mouvements: { answer: { title: "Lisez les mouvements, puis recomptez", tone: "ok", steps: ["Dans {{État du stock}}, cliquez sur la quantité {{En stock}} de l'article et comparez ses mouvements à ce que vous savez.", "Rien d'anormal ? Faites un inventaire de cet article seulement, sans cocher {{Inventaire complet du dépôt}}."], article: "faire-inventaire" } },
    },
  },
  {
    id: "solde-client",
    title: "Le client conteste son solde",
    summary: "Retrouver d'où vient la différence avec son propre relevé.",
    module: "payments",
    nodes: {
      start: { q: "Que dit le client ?", choices: [{ label: "« J'ai déjà payé »", to: "paye" }, { label: "« J'ai rendu de la marchandise »", to: "rendu" }, { label: "« Cette facture n'est pas à moi »", to: "autre" }] },
      paye: { q: "Son paiement est-il dans son relevé de compte ?", note: "Ouvrez {{Soldes clients}}, puis la ligne du client.", choices: [{ label: "Oui", to: "nonlettre" }, { label: "Oui, mais le chèque est impayé", to: "impaye" }, { label: "Non", to: "absent" }] },
      nonlettre: { answer: { title: "Le paiement n'est pas affecté à la facture", tone: "ok", steps: ["Le solde total est juste, mais la facture paraît due.", "Ouvrez le règlement, modifiez son lettrage ([[l]]) et cochez la bonne facture."], article: "encaisser" } },
      impaye: { answer: { title: "La facture est de nouveau due", tone: "warn", steps: ["La banque a rejeté le chèque : il ne règle plus rien.", "Montrez-lui le motif, puis enregistrez son nouveau paiement."], article: "cheques-et-traites" } },
      absent: { answer: { title: "Retrouvez la trace du paiement", tone: "warn", steps: ["Demandez la date, le montant et le reçu.", "Cherchez ce montant dans {{Encaissements}} : il a peut-être été enregistré au nom d'un autre client.", "Mauvais client ? Annulez ce règlement et refaites-le au bon nom."], article: "encaisser" } },
      rendu: { answer: { title: "Vérifiez qu'un avoir a été validé", tone: "ok", steps: ["Un avoir en brouillon ne change pas le solde.", "Validé mais pas utilisé ? Sur une facture ouverte, {{Utiliser l'avoir}} ([[i]])."], article: "faire-avoir" } },
      autre: { answer: { title: "La facture est au mauvais nom", tone: "warn", steps: ["Regardez le bon de livraison et la référence du client.", "Suivez ensuite l'assistant « Ma facture est fausse »."], article: "corriger-facture" } },
    },
  },
];
export const assistant = (id: string) => ASSISTANTS.find((a) => a.id === id);
