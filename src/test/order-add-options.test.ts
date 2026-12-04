import { describe, it, expect } from "vitest";
import { orderAddOptions, orderAddItemRow } from "@/lib/adminOrderLines";

const mama = { id: "p-mama", name: "Colombie - Mama Sierra", custom_name: null, sku: "010", price_per_kg: 31.7, custom_price_per_kg: null, is_active: true, kind: "coffee" };
const bresil = { id: "p-bre", name: "Brésil", custom_name: null, sku: "001", price_per_kg: 28, custom_price_per_kg: null, is_active: true, kind: "coffee" };
const old = { ...mama, id: "p-old", name: "Ancien", is_active: false };
const loberz = { ...mama, id: "p-svc", name: "Livraison", kind: "service" };
const variants = [
  { id: "v-mama-250", product_id: "p-mama", size_label: "250g", size_kg: 0.25, price: 9.5 },
  { id: "v-mama-1k", product_id: "p-mama", size_label: "1kg", size_kg: 1, price: 31.7 },
  { id: "v-bre-250-free", product_id: "p-bre", size_label: "250g", size_kg: 0.25, price: 0 },
];

describe("orderAddOptions", () => {
  it("offers each coffee in bulk and in each priced sub-kilo bag", () => {
    const opts = orderAddOptions([mama, bresil, old, loberz], variants, []);
    expect(opts.map((o) => o.key)).toEqual(["p-mama:kg", "p-mama:250g", "p-bre:kg"]);
    expect(opts[1]).toMatchObject({ label: "Colombie - Mama Sierra", sizeLabel: "Sachet 250g", priceLabel: "€9.50" });
    expect(opts[0]).toMatchObject({ sizeLabel: "Au kg (vrac)", priceLabel: "€31.70/kg" });
  });

  it("still offers a coffee already in the order in a format it does not have yet", () => {
    const items = [{ product_id: "p-mama", size_kg: null }];
    expect(orderAddOptions([mama], variants, items).map((o) => o.key)).toEqual(["p-mama:250g"]);
  });

  it("drops a bag format already in the order", () => {
    const items = [{ product_id: "p-mama", size_kg: 0.25 }];
    expect(orderAddOptions([mama], variants, items).map((o) => o.key)).toEqual(["p-mama:kg"]);
  });

  it("counts a 1 kg line as bulk", () => {
    const items = [{ product_id: "p-mama", size_kg: 1 }];
    expect(orderAddOptions([mama], variants, items).map((o) => o.key)).toEqual(["p-mama:250g"]);
  });
});

describe("orderAddItemRow", () => {
  it("saves one 250 g bag like a client order: kg quantity, price per kg, size and variant", () => {
    const [, bag] = orderAddOptions([mama], variants, []);
    expect(orderAddItemRow("o1", bag)).toEqual({
      order_id: "o1",
      product_id: "p-mama",
      product_name: "Colombie - Mama Sierra",
      product_sku: "010",
      quantity: 0.25,
      price_per_kg: 38,
      size_label: "250g",
      size_kg: 0.25,
      product_variant_id: "v-mama-250",
    });
  });

  it("saves bulk as 1 kg at the kilo price, without a size", () => {
    const [kg] = orderAddOptions([mama], variants, []);
    expect(orderAddItemRow("o1", kg)).toEqual({
      order_id: "o1",
      product_id: "p-mama",
      product_name: "Colombie - Mama Sierra",
      product_sku: "010",
      quantity: 1,
      price_per_kg: 31.7,
      size_label: null,
      size_kg: null,
      product_variant_id: null,
    });
  });
});
