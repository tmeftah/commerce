// Aggregates every module's tables for drizzle (queries + migrations).
// Adding a module = add its schema export here, then `make db-generate`.
export * from "../core/schema";
export * from "../modules/products/schema";
export * from "../modules/sales/schema";
export * from "../modules/stock/schema";
export * from "../modules/purchases/schema";
export * from "../modules/payments/schema";
export * from "../modules/accounting/schema";
export * from "../modules/ledger/schema";
export * from "../modules/printing/schema";
