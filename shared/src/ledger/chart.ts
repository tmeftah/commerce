/**
 * Chart of accounts of the Système comptable des entreprises (NC 01, third part). Accounts marked « + » are
 * subdivisions the standard leaves to the company. Sources: docs/fiscalite/COMPTABILITE.md
 */
const CHART = `
10 Capital
101 Capital social
108 Compte de l'exploitant
109 Actionnaires, capital souscrit non appelé
111 Réserve légale
112 Réserves statutaires
117 Primes liées au capital
118 Autres réserves
121 Résultats reportés
128 Modifications comptables affectant les résultats reportés
131 Résultat bénéficiaire
135 Résultat déficitaire
145 Subventions d'investissement
151 Provisions pour risques
162 Emprunts auprès des établissements financiers
168 Autres emprunts et dettes
211 Investissements de recherche et de développement
212 Concessions de marques, brevets, licences
213 Logiciels
214 Fonds commercial
216 Droit au bail
218 Autres immobilisations incorporelles
221 Terrains
222 Constructions
223 Installations techniques, matériel et outillage
224 Matériel de transport
2241 Matériel de transport de biens
2244 Matériel de transport de personnes
228 Autres immobilisations corporelles
2281 Installations générales, agencements et aménagements
2282 Équipement de bureau
22821 Mobilier de bureau
22822 Matériel informatique
232 Immobilisations corporelles en cours
265 Dépôts et cautionnements versés
271 Frais préliminaires
272 Charges à répartir
28 Amortissements
281 Amortissements des immobilisations incorporelles
2813 Amortissements des logiciels
282 Amortissements des immobilisations corporelles
2822 Amortissements des constructions
2823 Amortissements du matériel et outillage
2824 Amortissements du matériel de transport
2828 Amortissements des autres immobilisations corporelles
28281 Amortissements des agencements
28282 Amortissements des équipements de bureau
291 Provisions sur immobilisations incorporelles
292 Provisions sur immobilisations corporelles
31 Matières premières et fournitures
32 Autres approvisionnements
35 Stocks de produits
37 Stocks de marchandises
39 Provisions pour dépréciation des stocks
401 Fournisseurs d'exploitation
403 Fournisseurs, effets à payer
404 Fournisseurs d'immobilisations
405 Fournisseurs d'immobilisations, effets à payer
408 Fournisseurs, factures non parvenues
409 Fournisseurs débiteurs
411 Clients
413 Clients, effets à recevoir
416 Clients douteux ou litigieux
418 Clients, produits non encore facturés
419 Clients créditeurs
421 Personnel, avances et acomptes
425 Personnel, rémunérations dues
427 Personnel, oppositions
428 Personnel, charges à payer
431 État, subventions à recevoir
432 État, impôts et taxes retenus à la source
4341 Retenues à la source subies
4342 Acomptes provisionnels
4343 Impôt sur les bénéfices à liquider
43651 TVA à payer
43658 Autres taxes sur le chiffre d'affaires à payer
43662 TVA déductible sur immobilisations
43666 TVA déductible sur autres biens et services
43667 Crédit de TVA à reporter
43671 TVA collectée
43678 Autres taxes collectées (FODEC)
4368 Taxes sur le chiffre d'affaires à régulariser
437 Autres impôts, taxes et versements assimilés
4371 Droit de timbre collecté
438 État, charges à payer et produits à recevoir
442 Associés, comptes courants
447 Associés, dividendes à payer
452 Créances sur cessions d'immobilisations
453 Sécurité sociale et autres organismes sociaux
45311 CNSS
457 Autres comptes débiteurs ou créditeurs
4586 Charges à payer
4587 Produits à recevoir
461 Compte d'attente
471 Charges constatées d'avance
472 Produits constatés d'avance
491 Provisions pour dépréciation des clients
501 Emprunts courants
505 Échéances à moins d'un an sur emprunts
506 Concours bancaires courants
508 Intérêts courus
521 Placements courants
5312 Chèques à encaisser
5313 Effets à l'encaissement
5314 Effets à l'escompte
532 Banques
5321 Banque, compte en dinars
5324 Banque, compte en devises
534 Chèques postaux (CCP)
541 Caisse
542 Caisses succursales
58 Virements internes
601 Achats de matières premières
602 Achats d'autres approvisionnements
6031 Variation des stocks de matières premières
6032 Variation des stocks d'approvisionnements
6037 Variation des stocks de marchandises
604 Achats d'études et de prestations de services
605 Achats de matériel, équipements et travaux
606 Achats non stockés de matières et fournitures
6061 Eau, électricité, gaz
6063 Carburant
6064 Fournitures de bureau
6068 Petit matériel et autres fournitures
607 Achats de marchandises
609 Rabais, remises et ristournes obtenus
611 Sous-traitance générale
612 Redevances pour utilisation d'immobilisations concédées
613 Locations
614 Charges locatives
615 Entretien et réparations
616 Primes d'assurances
617 Études, recherches et divers
621 Personnel extérieur à l'entreprise
622 Honoraires et rémunérations d'intermédiaires
623 Publicité et relations publiques
624 Transports
625 Déplacements, missions et réceptions
626 Frais postaux et de télécommunications
627 Services bancaires
631 Redevances pour concessions et brevets
634 Pertes sur créances irrécouvrables
636 Pertes sur cessions d'immobilisations et non récurrentes
640 Salaires
647 Charges sociales légales
649 Autres charges de personnel
651 Charges d'intérêts
654 Escomptes accordés
655 Pertes de change
6611 Taxe de formation professionnelle (TFP)
6612 FOPROLOS
6651 Impôts et taxes divers (TCL…)
6654 Droits d'enregistrement et de timbre
6655 Taxes sur les véhicules
6658 Autres droits
67 Pertes extraordinaires
681 Dotations aux amortissements et provisions
68111 Dotations, immobilisations incorporelles
68112 Dotations, immobilisations corporelles
68173 Dotations aux provisions, stocks
68174 Dotations aux provisions, clients
691 Impôts sur les bénéfices
701 Ventes de produits finis
704 Travaux
705 Études et prestations de services
706 Produits des activités annexes
707 Ventes de marchandises
709 Rabais, remises et ristournes accordés
71 Production stockée
72 Production immobilisée
732 Revenus des immeubles
736 Produits nets sur cessions d'immobilisations et non récurrents
74 Subventions d'exploitation
753 Revenus des autres créances
755 Escomptes obtenus
756 Gains de change
77 Gains extraordinaires
781 Reprises sur amortissements et provisions
79 Transferts de charges
`;
export const LEDGER_CHART: readonly (readonly [code: string, label: string])[] = CHART.trim().split("\n").map((l) => {
  const i = l.indexOf(" ");
  return [l.slice(0, i), l.slice(i + 1)] as const;
});

const byCode = new Map(LEDGER_CHART);
/** Title of an account, or of the nearest one above it. */
export function chartLabel(code: string): string {
  for (let c = code; c.length > 1; c = c.slice(0, -1)) if (byCode.has(c)) return byCode.get(c)!;
  return code;
}
export const ACCOUNT_CLASSES: Record<string, string> = {
  1: "Capitaux et emprunts", 2: "Immobilisations", 3: "Stocks", 4: "Tiers : clients, fournisseurs, État", 5: "Banque et caisse", 6: "Charges", 7: "Produits",
};

export const JOURNALS = { VT: "Ventes", AC: "Achats", BQ: "Banque", CA: "Caisse", EF: "Effets et chèques", OD: "Opérations diverses", AN: "À nouveaux" } as const;
/** One of those, or a journal the company added. */
export type JournalCode = keyof typeof JOURNALS | (string & {});
/** A journal of the company. `account`: it takes the entries of that bank or cash box. */
export interface OwnJournal { code: string; label: string; account: string | null }
export const journalLabel = (code: string, own: readonly OwnJournal[] = []) => (JOURNALS as Record<string, string>)[code] ?? own.find((j) => j.code === code)?.label ?? code;
/** Entries of a bank that has its own journal go there instead of « Banque » (or « Caisse »). */
export function journalFor(own: readonly OwnJournal[], journal: JournalCode, accounts: readonly string[]): JournalCode {
  return (journal === "BQ" || journal === "CA") && own.length ? own.find((j) => j.account && accounts.includes(j.account))?.code ?? journal : journal;
}

/** What the automatic entries need an account for. The defaults suit a trading company; each one can be changed. */
export const LEDGER_ROLES = {
  customers: { label: "Clients", account: "411", group: "Tiers" },
  suppliers: { label: "Fournisseurs", account: "401", group: "Tiers" },
  salesGoods: { label: "Ventes de marchandises", account: "707", group: "Ventes et achats" },
  salesServices: { label: "Ventes de services", account: "705", group: "Ventes et achats" },
  purchasesGoods: { label: "Achats de marchandises", account: "607", group: "Ventes et achats" },
  purchasesServices: { label: "Achats de services", account: "604", group: "Ventes et achats" },
  purchasesConsumables: { label: "Achats de consommables", account: "6068", group: "Ventes et achats" },
  vatCollected: { label: "TVA facturée aux clients", account: "43671", group: "Taxes" },
  vatDeductible: { label: "TVA déductible", account: "43666", group: "Taxes" },
  vatAssets: { label: "TVA déductible sur immobilisations", account: "43662", group: "Taxes" },
  vatDue: { label: "TVA à payer", account: "43651", group: "Taxes" },
  vatCredit: { label: "Crédit de TVA à reporter", account: "43667", group: "Taxes" },
  vatAdjust: { label: "TVA à régulariser", account: "4368", group: "Taxes" },
  fodecCollected: { label: "FODEC facturé", account: "43678", group: "Taxes" },
  stampCollected: { label: "Timbre facturé", account: "4371", group: "Taxes" },
  stampPaid: { label: "Timbre payé aux fournisseurs", account: "6654", group: "Taxes" },
  withheldByUs: { label: "Retenues faites aux fournisseurs", account: "432", group: "Taxes" },
  withheldFromUs: { label: "Retenues subies des clients", account: "4341", group: "Taxes" },
  taxesDue: { label: "TCL, TFP, FOPROLOS à payer", account: "437", group: "Taxes" },
  tclExpense: { label: "TCL", account: "6651", group: "Taxes" },
  tfpExpense: { label: "TFP", account: "6611", group: "Taxes" },
  foprolosExpense: { label: "FOPROLOS", account: "6612", group: "Taxes" },
  otherTaxes: { label: "Autres impôts et taxes", account: "6658", group: "Taxes" },
  incomeTax: { label: "Impôt sur les bénéfices", account: "691", group: "Taxes" },
  incomeTaxDue: { label: "Impôt sur les bénéfices à payer", account: "4343", group: "Taxes" },
  instalments: { label: "Acomptes provisionnels", account: "4342", group: "Taxes" },
  cash: { label: "Caisse", account: "541", group: "Argent" },
  bank: { label: "Banque principale", account: "5321", group: "Argent" },
  checksReceived: { label: "Chèques reçus, pas encore encaissés", account: "5312", group: "Argent" },
  draftsReceived: { label: "Traites reçues", account: "413", group: "Argent" },
  draftsPayable: { label: "Traites et chèques à échéance, émis", account: "403", group: "Argent" },
  partner: { label: "Compte courant de l'associé", account: "442", group: "Argent" },
  loans: { label: "Emprunts bancaires", account: "162", group: "Argent" },
  interest: { label: "Intérêts", account: "651", group: "Argent" },
  suspense: { label: "Compte d'attente", account: "461", group: "Argent" },
  salaries: { label: "Salaires", account: "640", group: "Personnel" },
  socialCharges: { label: "Charges sociales de l'employeur", account: "647", group: "Personnel" },
  salariesDue: { label: "Salaires à payer", account: "425", group: "Personnel" },
  socialDue: { label: "CNSS à payer", account: "45311", group: "Personnel" },
  accruedCharges: { label: "Factures à recevoir", account: "408", group: "Fin d'exercice" },
  accruedIncome: { label: "Ventes pas encore facturées", account: "418", group: "Fin d'exercice" },
  prepaid: { label: "Dépenses payées d'avance", account: "471", group: "Fin d'exercice" },
  deferred: { label: "Recettes encaissées d'avance", account: "472", group: "Fin d'exercice" },
  stock: { label: "Stock de marchandises", account: "37", group: "Fin d'exercice" },
  stockChange: { label: "Variation du stock", account: "6037", group: "Fin d'exercice" },
  depreciation: { label: "Dotations aux amortissements", account: "681", group: "Fin d'exercice" },
  disposalGain: { label: "Gain sur cession", account: "736", group: "Fin d'exercice" },
  disposalLoss: { label: "Perte sur cession", account: "636", group: "Fin d'exercice" },
  resultProfit: { label: "Bénéfice de l'exercice", account: "131", group: "Fin d'exercice" },
  resultLoss: { label: "Perte de l'exercice", account: "135", group: "Fin d'exercice" },
} as const;
export type LedgerRole = keyof typeof LEDGER_ROLES;
export const DEFAULT_LEDGER_ACCOUNTS = Object.fromEntries(Object.entries(LEDGER_ROLES).map(([k, r]) => [k, r.account])) as Record<LedgerRole, string>;

/** Things a company pays for, in everyday words. `match`: how invoices and bank statements name them. */
/** `mixed`: the bill has several rates, or a part without TVA: only the bill says the amount. */
export const EXPENSES = [
  { id: "rent", label: "Loyer", account: "613", vatBp: 1900, match: /\bloyers?\b|\blocation/ },
  { id: "energy", label: "Électricité, gaz (STEG)", account: "6061", vatBp: 1900, mixed: true, match: /\bsteg\b|electricite|\bgaz\b/ },
  { id: "water", label: "Eau (SONEDE)", account: "6061", vatBp: 1900, mixed: true, match: /\bsonede\b|\beau\b/ },
  { id: "telecom", label: "Téléphone, internet", account: "626", vatBp: 1900, match: /telecom|telephon|internet|ooredoo|\borange\b|topnet|globalnet|hexabyte|\bfibre\b|\badsl\b|\bposte\b/ },
  { id: "fuel", label: "Carburant", account: "6063", vatBp: 1900, match: /carburant|gasoil|gazole|essence|\bagil\b|\bshell\b|total ?energies|\bola energy\b/ },
  { id: "office", label: "Fournitures de bureau", account: "6064", vatBp: 1900, match: /fourniture|papeterie|cartouche|\btoner\b|\bpapier\b/ },
  { id: "small", label: "Petit matériel, produits d'entretien", account: "6068", vatBp: 1900, match: /outillage|petit materiel|produits? d.entretien/ },
  { id: "repair", label: "Entretien et réparation", account: "615", vatBp: 1900, match: /entretien|reparation|maintenance|vidange|\bpneus?\b|nettoyage/ },
  { id: "insurance", label: "Assurance", account: "616", vatBp: 0, match: /assurance|\bstar\b|\bcomar\b|\bgat\b|\bmaghrebia\b|\bcarte assur/ },
  // loi de finances 2027, art. 66: 7 % from that day, 19 % before
  { id: "legal", label: "Avocat, notaire, huissier", account: "622", vatBp: 700, vatBefore: { day: "2027-01-01", bp: 1900 }, match: /avocat|notaire|huissier/ },
  { id: "fees", label: "Honoraires : comptable, conseil", account: "622", vatBp: 1900, match: /honoraire|comptable|consult|commission sur vente/ },
  { id: "ads", label: "Publicité", account: "623", vatBp: 1900, match: /publicite|\bfacebook\b|\bmeta\b|affiche|enseigne|flyer/ },
  { id: "transport", label: "Transport, livraison", account: "624", vatBp: 700, match: /transport|livraison|\bfret\b|messagerie|aramex|rapid.?poste/ },
  { id: "travel", label: "Déplacement, restaurant, hôtel", account: "625", vatBp: 0, match: /deplacement|restaurant|hotel|\bmissions?\b|voyage|peage|taxi/ },
  { id: "bank", label: "Frais bancaires", account: "627", vatBp: 1900, match: /\bagios?\b|commission|frais (de )?(tenue|bancaire|sur|virement|cheque|dossier|compte)|\btenue de compte|abonnement (carte|e.?bank)/ },
  { id: "vehicle-tax", label: "Vignette, taxe de circulation", account: "6655", vatBp: 0, match: /vignette|taxe de circulation/ },
  { id: "software", label: "Logiciel, abonnement informatique", account: "613", vatBp: 1900, match: /logiciel|hebergement|abonnement|licence/ },
  { id: "study", label: "Formation, documentation", account: "617", vatBp: 1900, match: /formation|documentation|etude/ },
  { id: "other", label: "Autre dépense", account: "6068", vatBp: 0, match: null },
] as const;
/** An expense of the list, or directly an account of charges: the ones a company adds are its own kinds of expenses. */
export function expenseOf(kind: unknown, label: (code: string) => string | undefined = () => undefined) {
  const e = EXPENSES.find((k) => k.id === kind);
  if (e) return { account: e.account as string, label: e.label as string };
  return typeof kind === "string" && /^6\d{1,9}$/.test(kind) ? { account: kind, label: label(kind) ?? `Compte ${kind}` } : null;
}
/** Rate usually written on the bill of that day. */
export const expenseVat = (e: { vatBp: number; vatBefore?: { day: string; bp: number } } | undefined, date: string) => (e?.vatBefore && date < e.vatBefore.day ? e.vatBefore.bp : e?.vatBp ?? 0);
export type ExpenseId = (typeof EXPENSES)[number]["id"];

const plain = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** Account suggested by the words of an invoice line. Null: nothing recognised. */
export function guessAccount(text: string): { account: string; label: string } | null {
  const t = plain(text);
  const k = guessAsset(text);
  if (k) return { account: k.account, label: k.label };
  const e = EXPENSES.find((x) => x.match?.test(t));
  return e ? { account: e.account, label: e.label } : null;
}

/** What goes with a durable thing, or is done to it, is an expense: a toner, a charger, a repair. */
const AROUND = /cartouche|toner|\bencre|\bcables?\b|souris|clavier|housse|sacoche|\bsacs?\b|chargeur|batterie|\bpapier|reparation|maintenance|entretien|location|\bpieces? (de rechange|detachee)|\bpneus?\b|abonnement/;
/** The durable thing named by a line of an invoice. */
export function guessAsset(text: string): (typeof ASSET_KINDS)[number] | null {
  const t = plain(text);
  return AROUND.test(t) ? null : ASSET_KINDS.find((k) => k.match?.test(t)) ?? null;
}

/** Things that last: what they are, their account and the highest yearly rate the tax office accepts (décret 2008-492). */
export const ASSET_KINDS = [
  { id: "computer", label: "Ordinateur, imprimante, serveur", account: "22822", rateBp: 3333, match: /ordinateur|\blaptop\b|\bserveur\b|\bpcs? portables?\b|(?<!\d ?)\bpcs? (bureau|fixe|hp|dell|lenovo|asus|acer|gamer)\b|(^|[^\d ] )pc\b(?! ?\/)|^pc\b|macbook|imprimante|photocopieur|\bmoniteur\b|\becran (pc|led|lcd|\d)/ },
  { id: "software", label: "Logiciel acheté", account: "213", rateBp: 3333, match: null },
  { id: "furniture", label: "Mobilier, climatiseur, équipement de bureau", account: "22821", rateBp: 2000, match: /\bmobilier\b|climatiseur|\bbureau en\b|smartphone|\biphone\b|telephone portable/ },
  { id: "van", label: "Camion, camionnette, moto de livraison", account: "2241", rateBp: 2000, match: /\bcamion|fourgon/ },
  { id: "car", label: "Voiture", account: "2244", rateBp: 2000, match: /\bvoiture\b|\bvehicule neuf\b/ },
  { id: "machine", label: "Machine, chariot, rayonnage", account: "223", rateBp: 1500, match: /chariot elevateur|transpalette|rayonnage/ },
  { id: "fitting", label: "Travaux, agencement du local", account: "2281", rateBp: 1000, match: /agencement|travaux d.amenagement/ },
  { id: "building", label: "Local, dépôt, bâtiment", account: "222", rateBp: 500, match: null },
  { id: "land", label: "Terrain", account: "221", rateBp: 0, match: null },
] as const;
export type AssetKindId = (typeof ASSET_KINDS)[number]["id"];
/** Below this price HT, the tax office lets the whole price be an expense of the year (art. 12 bis, IRPP/IS code). */
export const LOW_VALUE_ASSET = 500_000;

/** What a line of a bank statement probably is. */
export function guessBankLine(label: string, amount: number, date = "9999"): { account: string; vatBp: number; why: string; /** The TVA has to be read on the bill. */ ask?: boolean } | null {
  const t = plain(label);
  if (/versement (d.)?especes?|\bvers\.? ?esp/.test(t) && amount > 0) return { account: "541", vatBp: 0, why: "Versement d'espèces : l'argent vient de la caisse" };
  if (/retrait|\bdab\b|\bgab\b/.test(t) && amount < 0) return { account: "541", vatBp: 0, why: "Retrait : l'argent va dans la caisse" };
  if (amount > 0) return /interet/.test(t) ? { account: "753", vatBp: 0, why: "Intérêts reçus" } : null;
  if (/\bcnss\b/.test(t)) return { account: "45311", vatBp: 0, why: "Paiement à la CNSS" };
  if (/salaire|\bpaie\b/.test(t)) return { account: "425", vatBp: 0, why: "Paiement des salaires" };
  if (/interet|\bagios?\b/.test(t)) return { account: "651", vatBp: 0, why: "Intérêts ou agios de la banque" };
  if (/echeance (de )?(pret|credit)|remboursement (de )?(pret|credit)|\bpret\b/.test(t)) return { account: "162", vatBp: 0, why: "Échéance de crédit : séparez les intérêts si la banque les détaille" };
  const e = EXPENSES.find((x) => x.id === "bank" && x.match?.test(t)) ?? EXPENSES.find((x) => x.match?.test(t));
  return e ? { account: e.account, vatBp: expenseVat(e, date), why: e.label, ...("mixed" in e && { ask: true }) } : null;
}
/** The words of a statement line that come back each time: numbers and dates left out. */
export const bankRuleKey = (label: string) => plain(label).replace(/[^a-z]+/g, " ").split(" ").filter((w) => w.length > 2 && !/^(janv?|fev|mars|avr|mai|juin|juil|aout|sept?|oct|nov|dec)/.test(w)).slice(0, 5).join(" ") || plain(label).trim();
