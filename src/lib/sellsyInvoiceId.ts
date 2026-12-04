/**
 * The Sellsy invoice id of an order.
 *
 * sellsy-sync's create-invoice answers `{ invoice_id }` (and writes it to
 * orders.sellsy_invoice_id itself); older code read `sellsy_id`, which the function
 * never returns, so orders.sellsy_id stayed empty and Facturation showed "—".
 */

type CreateResult = { invoice_id?: unknown; sellsy_id?: unknown } | null | undefined;

const asId = (v: unknown): string | null => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/** Invoice id from a sellsy-sync create-invoice answer. */
export function invoiceIdFromCreateResult(result: CreateResult): string | null {
  if (!result) return null;
  return asId(result.invoice_id) ?? asId(result.sellsy_id);
}

/** Invoice id to show for an order: the one the server stored, else the legacy column. */
export function orderInvoiceId(order: { sellsy_invoice_id?: string | null; sellsy_id?: string | null }): string | null {
  return asId(order.sellsy_invoice_id) ?? asId(order.sellsy_id);
}
