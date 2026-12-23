import { and, count, eq } from "drizzle-orm";
import type { DB } from "../../db/client";
import { salesDocuments } from "../sales/schema";
import { payments } from "./schema";
import { writePayment } from "./service";

/** A partial cheque on the demo invoice, still in the portfolio. */
export function seedPaymentsDemo(db: DB) {
  if (db.select({ n: count() }).from(payments).get()!.n > 0) return;
  const invoice = db.select().from(salesDocuments).where(and(eq(salesDocuments.type, "invoice"), eq(salesDocuments.status, "validated"))).get();
  if (!invoice) return;
  const today = new Date().toLocaleDateString("sv-SE");
  const due = new Date(Date.now() + 30 * 86_400_000).toLocaleDateString("sv-SE");
  const amount = Math.round(invoice.total * 0.4);
  db.transaction((tx) => {
    writePayment(
      tx,
      {
        partyKind: "customer", direction: "in", partyId: invoice.customerId, date: today, method: "check", amount,
        withholdingBase: 0, withholdingBp: 0, withholdingRef: null, instrumentNumber: "4581207", bank: "BIAT", drawer: null, dueDate: due,
        reference: null, notes: "Acompte à la commande", allocations: [{ documentId: invoice.id, amount }],
      },
      1,
    );
  });
}
