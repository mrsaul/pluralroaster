/** Layout of the Sellsy "Objet du document" (decided on a SAUL TEST draft). */
export const INVOICE_SUBJECT_LAYOUT: "two-lines" | "one-line" = "two-lines";

const PARIS_DATE = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Europe/Paris",
  day: "numeric",
  month: "long",
  year: "numeric",
});

/**
 * Sellsy invoice subject: the day the client placed the order (Paris time), the app
 * order number, and that it came from the PluralPro app. Falls back to the old
 * "Commande #XXXX" when the order date is missing or invalid, so invoicing never fails.
 */
export function buildInvoiceSubject(
  order: { id: string; created_at: string | null },
  layout: "two-lines" | "one-line",
): string {
  const ref = `#${order.id.slice(0, 8).toUpperCase()}`;
  const placed = order.created_at ? new Date(order.created_at) : null;
  if (!placed || Number.isNaN(placed.getTime())) return `Commande ${ref}`;
  // Written French uses an ordinal for the first of the month: "1er décembre".
  const date = PARIS_DATE.format(placed).replace(/^1 /, "1er ");
  const head = `Commande du ${date} · N° ${ref}`;
  return layout === "two-lines"
    ? `${head}\nPassée sur l'app PluralPro — cette facture correspond à votre commande.`
    : `${head} — passée sur l'app PluralPro`;
}
