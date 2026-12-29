import { fieldId, type ValueKind } from "./formula";
import type { PrintKind } from "./types";

/** A piece of data that a template can print. */
export interface PrintField {
  /** As written in a template: "Client.Nom". Capitals and accents don't matter. */
  key: string;
  label: string;
  kind: ValueKind;
  group: string;
  /** One value per line of the document. */
  line?: boolean;
}
type Def = [key: string, label: string, kind?: ValueKind];
const group = (name: string, defs: Def[], line?: boolean): PrintField[] => defs.map(([key, label, kind = "text"]) => ({ key, label, kind, group: name, ...(line ? { line } : {}) }));

const COMPANY = group("Votre société", [
  ["Societe.Nom", "Nom commercial"], ["Societe.RaisonSociale", "Raison sociale"], ["Societe.MatriculeFiscal", "Matricule fiscal"], ["Societe.RC", "Registre du commerce"],
  ["Societe.NomOfficiel", "Raison sociale, sinon nom commercial"], ["Societe.AdresseComplete", "Adresse complète, sur une ligne"], ["Societe.Contact", "Téléphone, e-mail et site, sur une ligne"], ["Societe.Identifiants", "MF et RC, sur une ligne"],
  ["Societe.Adresse", "Adresse"], ["Societe.CodePostal", "Code postal"], ["Societe.Ville", "Ville"], ["Societe.Telephone", "Téléphone"], ["Societe.Email", "E-mail"], ["Societe.SiteWeb", "Site web"],
  ["Societe.Banque", "Banque"], ["Societe.RIB", "RIB"],
]);
const PAGE = group("Page et impression", [
  ["Page.Pagination", "« Page 1 / 2 » (rien s'il n'y a qu'une page)"], ["Page.Numero", "Numéro de la page", "number"], ["Page.Total", "Nombre de pages", "number"],
  ["Impression.Exemplaire", "Nom de l'exemplaire (original, duplicata…)"], ["Impression.Date", "Date d'impression", "date"], ["Impression.Utilisateur", "Imprimé par"],
]);
const CARRIED = group("Page et impression", [["Page.Report", "Report : total HT des pages précédentes", "amount"], ["Page.AReporter", "À reporter : total HT jusqu'à cette page", "amount"]]);
const party = (prefix: string, name: string): PrintField[] => group(name, [
  [`${prefix}.Nom`, "Nom"], [`${prefix}.Code`, "Code"], [`${prefix}.MatriculeFiscal`, "Matricule fiscal"], [`${prefix}.Adresse`, "Adresse"], [`${prefix}.Ville`, "Ville"],
]);
const contact = (prefix: string, name: string): PrintField[] => group(name, [[`${prefix}.Telephone`, "Téléphone"], [`${prefix}.Email`, "E-mail"], [`${prefix}.Contact`, "Téléphone et e-mail, sur une ligne"]]);

const DOCUMENT: Def[] = [
  ["Document.Titre", "Type de document"], ["Document.Numero", "Numéro"], ["Document.NumeroSeul", "Numéro seul, sans préfixe ni année"], ["Document.Date", "Date", "date"],
  ["Document.Mention", "Mention « Brouillon » ou « Annulé » (vide si le document est validé)"],
];
const COMMERCIAL: Def[] = [
  ...DOCUMENT,
  ["Document.Echeance", "Échéance, validité ou livraison prévue", "date"], ["Document.EcheanceLibelle", "Nom de cette date"],
  ["Document.Reference", "Référence du client ou du fournisseur"], ["Document.ReferenceLibelle", "Nom de cette référence"],
  ["Document.Origine", "Documents d'origine (n° des devis, commandes, BL…)"], ["Document.Notes", "Notes"], ["Document.CreePar", "Créé par"], ["Document.ValidePar", "Validé par"],
];
const TOTALS = [
  ...group("Totaux", [
    ["Totaux.BrutHT", "Total brut HT, avant remise", "amount"], ["Totaux.Remise", "Remises", "amount"], ["Totaux.HT", "Total HT", "amount"], ["Totaux.FODEC", "FODEC", "amount"], ["Totaux.TauxFODEC", "Taux de FODEC", "rate"],
    ["Totaux.TVA", "Total TVA", "amount"], ["Totaux.Timbre", "Timbre fiscal", "amount"], ["Totaux.TTC", "Total TTC, ou net à payer", "amount"], ["Totaux.EnLettres", "Total TTC en toutes lettres"], ["Totaux.TTCLibelle", "« Net à payer » ou « Total TTC »"],
    ["Totaux.Lignes", "Nombre de lignes", "number"],
  ]),
  // all the rates at once, one under the other: nobody has to guess how many a document has
  ...group("TVA par taux (un taux sous l'autre)", [["TVA.Taux", "Taux"], ["TVA.Base", "Bases"], ["TVA.Montant", "Montants de TVA"]]),
];
const TEXTS = group("Textes des paramètres", [["Textes.Conditions", "Conditions"], ["Textes.PiedDePage", "Pied de page"]]);
const LINES = "Lignes du document";
const commercialLines = (more: Def[] = []) => group(LINES, [
  ["Ligne.Numero", "N° de ligne", "number"], ["Ligne.Reference", "Référence"], ...more, ["Ligne.Designation", "Désignation"], ["Ligne.Quantite", "Quantité", "qty"], ["Ligne.Unite", "Unité"],
  ["Ligne.PrixHT", "Prix unitaire HT", "amount"], ["Ligne.Remise", "Remise", "rate"], ["Ligne.PrixNetHT", "Prix unitaire HT après remise", "amount"], ["Ligne.TVA", "Taux de TVA", "rate"],
  ["Ligne.TotalHT", "Total HT", "amount"], ["Ligne.MontantTVA", "Montant de la TVA", "amount"], ["Ligne.TotalTTC", "Total TTC", "amount"],
], true);

const SALES: PrintField[] = [
  ...group("Document", COMMERCIAL),
  ...party("Client", "Client"), ...group("Client", [["Client.CodePostal", "Code postal"], ["Client.CodePostalVille", "Code postal et ville"]]), ...contact("Client", "Client"), ...group("Client", [["Client.Exoneration", "Mention d'exonération de TVA"]]),
  ...commercialLines(), ...group(LINES, [["Ligne.PrixTTC", "Prix unitaire TTC (listes de prix TTC)", "amount"], ["Ligne.Promotion", "Mention de promotion"]], true),
  ...TOTALS, ...TEXTS, ...COMPANY, ...PAGE, ...CARRIED,
];
const PURCHASES: PrintField[] = [
  ...group("Document", [...COMMERCIAL, ["Document.RecueLe", "Date de réception de la facture", "date"]]),
  ...party("Fournisseur", "Fournisseur"), ...contact("Fournisseur", "Fournisseur"),
  ...commercialLines([["Ligne.RefFournisseur", "Référence chez le fournisseur"]]),
  ...TOTALS, ...TEXTS, ...COMPANY, ...PAGE, ...CARRIED,
];
const THIRD = [...party("Tiers", "Client ou fournisseur"), ...group("Client ou fournisseur", [["Tiers.Libelle", "« Client » ou « Fournisseur »"]])];
const PAID: Def[] = [["Reglement.ModeComplet", "Mode de règlement et n° de l'effet"], ["Reglement.Mode", "Mode de règlement"], ["Reglement.NumeroEffet", "N° du chèque ou de la traite"], ["Reglement.Banque", "Banque"], ["Reglement.Echeance", "Échéance", "date"], ["Reglement.Notes", "Notes"]];

const FIELDS: Record<PrintKind, PrintField[]> = {
  "sales.quote": SALES, "sales.order": SALES, "sales.delivery": SALES, "sales.invoice": SALES, "sales.credit_note": SALES,
  "purchases.order": PURCHASES, "purchases.receipt": PURCHASES, "purchases.invoice": PURCHASES, "purchases.credit_note": PURCHASES,
  "payments.receipt": [
    ...group("Document", DOCUMENT), ...THIRD,
    ...group("Règlement", [
      ["Reglement.Sens", "« Reçu de » ou « Payé à »"], ["Reglement.Montant", "Montant", "amount"], ["Reglement.EnLettres", "Montant en toutes lettres"], ...PAID, ["Reglement.Retenue", "Retenue à la source", "amount"], ["Reglement.TauxRetenue", "Taux de la retenue", "rate"], ["Reglement.RetenueDetail", "Retenue : montant, taux et certificat"], ["Reglement.Signataire", "« Signature et cachet » ou « Signature du bénéficiaire »"],
      ["Reglement.CertificatRetenue", "N° du certificat de retenue"], ["Reglement.Acompte", "Acompte à valoir", "amount"], ["Reglement.Reserve", "« Sous réserve d'encaissement » (chèques et traites)"],
    ]),
    ...group("Factures réglées", [["Ligne.Numero", "N° de la facture"], ["Ligne.Date", "Date", "date"], ["Ligne.TotalTTC", "Montant TTC", "amount"], ["Ligne.Regle", "Réglé", "amount"]], true),
    ...COMPANY, ...PAGE,
  ],
  "payments.certificate": [
    ...group("Document", DOCUMENT), ...THIRD,
    ...group("Retenue", [
      ["Retenue.Nature", "Nature du paiement"], ["Retenue.Base", "Montant brut (TTC)", "amount"], ["Retenue.Taux", "Taux", "rate"], ["Retenue.Montant", "Montant retenu", "amount"], ["Retenue.EnLettres", "Montant retenu en toutes lettres"], ["Retenue.Net", "Net servi", "amount"],
      ["Retenue.TimbreExclu", "Timbre fiscal non soumis à la retenue", "amount"], ["Retenue.Factures", "N° des factures"],
    ]),
    ...group("Règlement", [["Reglement.Numero", "N° du règlement"], ...PAID]),
    ...COMPANY, ...PAGE,
  ],
  "payments.deposit": [
    ...group("Document", DOCUMENT), ...group("Remise", [["Remise.Banque", "Banque"], ["Remise.Notes", "Notes"], ["Totaux.Montant", "Total remis", "amount"], ["Totaux.EnLettres", "Total remis en toutes lettres"], ["Totaux.Nombre", "Nombre d'effets", "number"]]),
    ...group("Effets remis", [
      ["Ligne.Rang", "Rang", "number"], ["Ligne.Effet", "Chèque ou traite"], ["Ligne.NumeroEffet", "N° de l'effet"], ["Ligne.Banque", "Banque tirée"], ["Ligne.Tireur", "Tireur"], ["Ligne.Echeance", "Échéance", "date"], ["Ligne.Montant", "Montant", "amount"],
    ], true),
    ...COMPANY, ...PAGE,
  ],
  "payments.statement": [
    ...group("Document", DOCUMENT), ...THIRD,
    ...group("Relevé", [
      ["Releve.Periode", "Période"], ["Releve.Du", "Du", "date"], ["Releve.Au", "Au", "date"], ["Releve.SoldeAnterieur", "Solde antérieur", "amount"], ["Releve.Solde", "Solde", "amount"], ["Releve.SoldeSansSigne", "Solde, sans signe moins", "amount"], ["Releve.SoldeSens", "« Solde en notre faveur » ou « en votre faveur »"],
      ["Releve.EffetsEnCours", "Effets non encore encaissés", "amount"], ["Totaux.Debit", "Total débit", "amount"], ["Totaux.Credit", "Total crédit", "amount"],
    ]),
    ...group("Mouvements", [["Ligne.Date", "Date", "date"], ["Ligne.Libelle", "Libellé"], ["Ligne.Numero", "N° de la pièce"], ["Ligne.Debit", "Débit", "amount"], ["Ligne.Credit", "Crédit", "amount"], ["Ligne.Solde", "Solde", "amount"]], true),
    ...COMPANY, ...PAGE,
  ],
};

export const fieldsOf = (kind: PrintKind): PrintField[] => FIELDS[kind];
const indexes = new Map<PrintKind, Map<string, PrintField>>();
export function fieldOf(kind: PrintKind, name: string): PrintField | undefined {
  let index = indexes.get(kind);
  if (!index) indexes.set(kind, (index = new Map(FIELDS[kind].map((f) => [fieldId(f.key), f]))));
  return index.get(fieldId(name));
}
