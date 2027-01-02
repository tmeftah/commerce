import { describe, expect, it } from "vitest";
import { nearestAccount, readBankStatement, readDay, readMoney, readTrialBalance } from "./files";

describe("files of banks and of other programs", () => {
  it("reads amounts however they are written", () => {
    expect(["1 234,567", "1.234,567", "1,234.567", "1234.567", "(12,5)", "12,500-", 12.5, "1.234.567"].map(readMoney)).toEqual([1_234_567, 1_234_567, 1_234_567, 1_234_567, -12_500, -12_500, 12_500, 1_234_567_000]);
    expect(["", null, "abc", "12a"].map(readMoney)).toEqual([null, null, null, null]);
  });
  it("reads days, and refuses those that don't exist", () => expect(["05/03/2026", "5-3-26", "2026-03-05T00:00", "31/02/2026", "mars"].map(readDay)).toEqual(["2026-03-05", "2026-03-05", "2026-03-05", null, null]));

  it("finds the table of a statement under its heading, and leaves the balances out", () => {
    const r = readBankStatement([
      ["Banque BIAT", null, null, null], ["Compte 08 000", null, null, null],
      ["Date opération", "Date valeur", "Libellé", "Débit", "Crédit", "Solde"],
      [null, null, "ANCIEN SOLDE", null, "1 000,000", "1 000,000"],
      ["02/03/2026", "03/03/2026", "COMMISSION", "11,900", null, "988,100"],
      ["04/03/2026", "04/03/2026", "VIR RECU", null, "500,000", "1 488,100"],
      ["??", null, "ILLISIBLE", "5,000", null, null],
      [null, null, "TOTAL", "16,900", "500,000", null],
    ]);
    expect(r).toEqual({ lines: [{ date: "2026-03-02", label: "COMMISSION", amount: -11_900 }, { date: "2026-03-04", label: "VIR RECU", amount: 500_000 }], skipped: 1 });
  });
  it("keeps the operations that look like a total, and says what it could not read", () => {
    const r = readBankStatement([
      ["Date", "Libellé", "Débit", "Crédit"],
      ["31/01/2026", "SOLDE AU 31/01/2026", "", "1 000,000"],
      ["02/02/2026", "TOTAL ENERGIES TUNISIE", "80,000", "-"],
      ["03/02/2026", "REPORT ECHEANCE PRET", "12,000", null],
      ["04/02/2026", "SOLDE FACTURE 12", null, "250,000"],
      ["05/02/2026", "ILLISIBLE", "1O,500", null],
      ["28/02/2026", "TOTAL DES MOUVEMENTS", "92,000", "250,000"],
      ["28/02/2026", "NOUVEAU SOLDE", null, "1 158,000"],
      [null, "Total général", "92,000", "250,000"],
    ]);
    expect(r.lines.map((l) => [l.label, l.amount])).toEqual([["TOTAL ENERGIES TUNISIE", -80_000], ["REPORT ECHEANCE PRET", -12_000], ["SOLDE FACTURE 12", 250_000]]);
    expect(r.skipped).toBe(1);
  });
  it("takes a minus in the debits as the habit of the bank, or as a correction when it stands alone", () => {
    const of = (...debits: string[]) => readBankStatement([["Date", "Libellé", "Débit", "Crédit"], ...debits.map((d, i) => [`0${i + 1}/03/2026`, "FRAIS", d, null])]).lines.map((l) => l.amount);
    expect(of("-5,000", "-7,000", "-1,000")).toEqual([-5_000, -7_000, -1_000]);
    expect(of("5,000", "7,000", "-5,000")).toEqual([-5_000, -7_000, 5_000]);
  });
  it("reads one signed column, or an amount with its side", () => {
    expect(readBankStatement([["Date", "Description", "Montant"], ["2026-03-02", "A", "-5,5"]]).lines[0].amount).toBe(-5_500);
    expect(readBankStatement([["Date", "Description", "Montant", "Sens"], ["2026-03-02", "A", "5,5", "D"], ["2026-03-02", "B", 5.5, "C"]]).lines.map((l) => l.amount)).toEqual([-5_500, 5_500]);
    expect(readBankStatement([["a", "b"]]).error).toBeTruthy();
  });

  it("takes the closing balances of a trial balance, without charges and income", () => {
    const r = readTrialBalance([
      ["Compte", "Intitulé", "Mouvements Débit", "Mouvements Crédit", "Solde Débit", "Solde Crédit"],
      ["10100000", "Capital", null, "10 000,000", null, "10 000,000"], ["53200000", "BIAT", "12 000,000", "1 000,000", "11 000,000", null], ["60700000", "Achats", "500,000", null, "500,000", null], ["Total", null, null, null, null, null],
    ]);
    expect(r.lines).toEqual([{ code: "10100000", label: "Capital", debit: 0, credit: 10_000_000 }, { code: "53200000", label: "BIAT", debit: 11_000_000, credit: 0 }]);
  });
  it("finds the account of another program", () => {
    const has = (c: string) => ["411", "532", "5321", "101"].includes(c);
    expect(["411ALPHA", "41100001", "53210000", "53200000", "9"].map((c) => nearestAccount(c, has))).toEqual(["411", "411", "5321", "532", null]);
  });
});
