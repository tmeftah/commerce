import { useAuth } from "./auth";

/** Screens linked from another module: their address, their module, and the rights that open them. */
const OPENED_BY: [start: string, module: string, rights: string[]][] = [
  ["/sales/", "sales", ["sales.invoice.view", "sales.credit_note.view", "sales.delivery.view"]],
  ["/purchases/", "purchases", ["purchases.invoice.view", "purchases.credit_note.view"]],
  ["/payments/", "payments", ["payments.customer.view", "payments.customer.edit", "payments.supplier.view", "payments.supplier.edit"]],
  ["/suppliers/", "products", ["products.suppliers.view", "products.suppliers.manage"]],
  ["/ledger", "ledger", ["ledger.books.view"]],
  ["/accounting/", "accounting", ["accounting.declaration.view"]],
];

/** Whether the user may open this screen: someone who only follows the taxes sees names, not dead links. Nor links to a module that is off. */
export function useMayOpen() {
  const { can, hasModule } = useAuth();
  return (url: string) => {
    const [, module, rights] = OPENED_BY.find(([start]) => url.startsWith(start)) ?? [];
    return !!module && hasModule(module) && can(rights!);
  };
}
