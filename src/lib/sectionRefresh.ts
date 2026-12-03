/** What each admin section reloads when its "Actualiser" button is pressed. */
export type RefreshTarget = "orders" | "clients" | "products" | "stock" | "tiers" | "delivery" | "team";

/** A view that reloads its own data quietly; resolves false on failure (data kept). */
export type RefreshHandle = { refresh: () => Promise<boolean> };

const TARGETS: Record<string, RefreshTarget[]> = {
  orders: ["orders", "clients"],
  roaster: ["orders", "clients"],
  packaging: ["orders", "clients"],
  invoicing: ["orders", "clients"],
  revenue: ["orders", "clients"],
  clients: ["clients"],
  products: ["products"],
  stock: ["stock"],
  pricing: ["tiers"],
  delivery: ["delivery"],
  team: ["team"],
};

/** Targets for a section, or null when the section has no refresh (Profil, unknown). */
export function sectionRefreshTargets(section: string): RefreshTarget[] | null {
  return Object.prototype.hasOwnProperty.call(TARGETS, section) ? TARGETS[section] : null;
}

/** Runs the targets in parallel; true only if every one succeeds (a throw counts as failure). */
export async function runRefresh(
  targets: RefreshTarget[],
  run: Record<RefreshTarget, () => Promise<boolean>>,
): Promise<boolean> {
  const results = await Promise.all(
    targets.map((t) => run[t]().then((ok) => ok === true, () => false)),
  );
  return results.every(Boolean);
}

/** React-query keys Stock reloads; "stock-history" also matches ["stock-history", id] (prefix). */
export const stockKeys: readonly string[] = ["stock", "roasting-inputs", "roasting-lines", "stock-history"];

/** Outcome of a silent load from its error value: any error is a failure. */
export function silentResult(error: unknown): boolean {
  return error === null || error === undefined;
}
