import type { OrderReceiptData } from "@/lib/orderUtils";
import { isBagSize } from "@/lib/tierRules";
import type { PricedCoffeeLine } from "@/lib/pricing";

/** A line in the admin "Nouvelle commande" form: sold by the kg, or as bags of a Sellsy variant. */
export type AdminLine = {
  productId: string;
  /** kg for bulk lines, number of bags for bag lines */
  quantity: number;
  /** €/kg for bulk lines (ignored for bag lines) */
  pricePerKg: number;
  bag?: { sizeLabel: string; sizeKg: number; unitPrice: number; variantId: string | null };
};

export function isBagVariant(v: { size_kg: number | null }): boolean {
  return v.size_kg != null && v.size_kg > 0 && v.size_kg < 1;
}

/** Stored like a client shop order: quantity in kg, price per kg (bag price / bag size). */
export function lineQuantityKg(line: AdminLine): number {
  return line.bag ? line.bag.sizeKg * line.quantity : line.quantity;
}

export function linePricePerKg(line: AdminLine): number {
  return line.bag ? line.bag.unitPrice / line.bag.sizeKg : line.pricePerKg;
}

/** Line total before the tier discount, as shown on the line. */
export function lineGrossHT(line: AdminLine): number {
  return line.bag ? line.bag.unitPrice * line.quantity : line.quantity * line.pricePerKg;
}

/** The product_name stored on the order row; the snapshot uses the same name so the admin diff matches lines. */
export function productRowName(p: { name: string; custom_name: string | null; data_source_mode: string }): string {
  return p.data_source_mode === "custom" && p.custom_name ? p.custom_name : p.name;
}

/** Order lines as receipt items for orders.client_snapshot (name is the stored row's product_name). */
export function adminLinesToSnapshotItems(
  lines: { name: string; line: AdminLine }[],
): OrderReceiptData["items"] {
  return lines.map(({ name, line }) => ({
    name,
    sizeLabel: line.bag?.sizeLabel ?? null,
    sizeKg: line.bag?.sizeKg ?? null,
    quantity: line.quantity,
    unitPrice: line.bag?.unitPrice ?? null,
    pricePerKg: linePricePerKg(line),
    kind: "coffee" as const,
  }));
}

/** Coffee lines for pricing; sub-kilo bag lines are flagged so they get the bag rate. */
export function adminCoffeeLines(rows: { line: AdminLine; vatRate: number }[]): PricedCoffeeLine[] {
  return rows.map(({ line, vatRate }) => ({
    pricePerKg: linePricePerKg(line),
    quantityKg: lineQuantityKg(line),
    vatRate,
    isBag: isBagSize(line.bag?.sizeKg),
  }));
}

/** Adds each coffee row's charged rate (breakdown.coffee.lineRates, same order as the rows). */
export function adminOrderItemRows<T extends object>(
  lineRates: number[],
  rows: T[],
): (T & { line_discount_percent: number })[] {
  return rows.map((r, i) => ({ ...r, line_discount_percent: lineRates[i] }));
}

/* ── Adding a line to an existing order (opened order → "Add product") ── */

type AddableProduct = {
  id: string;
  name: string;
  custom_name: string | null;
  sku: string | null;
  price_per_kg: number;
  custom_price_per_kg: number | null;
  is_active: boolean;
  kind: string | null;
};
type AddableVariant = { id: string; product_id: string; size_label: string; size_kg: number | null; price: number };

export type OrderAddOption = {
  key: string;
  product: AddableProduct;
  label: string;
  sizeLabel: string;
  priceLabel: string;
  bag?: { sizeLabel: string; sizeKg: number; unitPrice: number; variantId: string };
};

/**
 * What can be added to an order: each active coffee in bulk, plus each of its priced
 * sub-kilo bags, minus the formats the order already has (a line of 1 kg or more is bulk).
 */
export function orderAddOptions(
  products: AddableProduct[],
  variants: AddableVariant[],
  items: { product_id: string | null; size_kg: number | null }[],
): OrderAddOption[] {
  const has = (productId: string, sizeKg: number | null) =>
    items.some((i) => i.product_id === productId && (sizeKg == null
      ? i.size_kg == null || Number(i.size_kg) >= 1
      : i.size_kg != null && Number(i.size_kg) === sizeKg));
  const out: OrderAddOption[] = [];
  for (const p of products) {
    if (!p.is_active || p.kind === "service") continue;
    const label = p.custom_name || p.name;
    if (!has(p.id, null)) {
      out.push({
        key: `${p.id}:kg`, product: p, label, sizeLabel: "Au kg (vrac)",
        priceLabel: `€${Number(p.custom_price_per_kg ?? p.price_per_kg).toFixed(2)}/kg`,
      });
    }
    for (const v of variants) {
      if (v.product_id !== p.id || !isBagVariant(v) || !(Number(v.price) > 0)) continue;
      const sizeKg = Number(v.size_kg);
      if (has(p.id, sizeKg)) continue;
      out.push({
        key: `${p.id}:${v.size_label}`, product: p, label, sizeLabel: `Sachet ${v.size_label}`,
        priceLabel: `€${Number(v.price).toFixed(2)}`,
        bag: { sizeLabel: v.size_label, sizeKg, unitPrice: Number(v.price), variantId: v.id },
      });
    }
  }
  return out;
}

/** The order_items row for one bag (or 1 kg bulk), stored like a client order line. */
export function orderAddItemRow(orderId: string, option: OrderAddOption) {
  const p = option.product;
  return {
    order_id: orderId,
    product_id: p.id,
    product_name: option.label,
    product_sku: p.sku,
    quantity: option.bag ? option.bag.sizeKg : 1,
    price_per_kg: option.bag ? option.bag.unitPrice / option.bag.sizeKg : Number(p.custom_price_per_kg ?? p.price_per_kg),
    size_label: option.bag?.sizeLabel ?? null,
    size_kg: option.bag?.sizeKg ?? null,
    product_variant_id: option.bag?.variantId ?? null,
  };
}
