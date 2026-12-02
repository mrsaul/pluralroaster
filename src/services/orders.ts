import { supabase } from "@/integrations/supabase/client";

/**
 * Deletes one order in a single request. Production foreign keys remove its items and
 * status history and clear links from stock history, Shopify orders and reorders; the
 * BEFORE DELETE stock trigger gives coffee back for a bagged, undelivered order.
 * Throws when Supabase errors or when no row was deleted (already gone or not allowed).
 */
export async function deleteOrderById(id: string): Promise<void> {
  const { data, error } = await supabase.from("orders").delete().eq("id", id).select("id");
  if (error) throw new Error(error.message);
  if (!data || data.length === 0) throw new Error("Commande introuvable ou suppression non autorisée");
}

/** List and open-order state after a successful delete. */
export function afterOrderDeleted<T extends { id: string }>(
  orders: T[],
  selectedId: string | null,
  deletedId: string,
): { orders: T[]; selectedId: string | null } {
  return {
    orders: orders.filter((o) => o.id !== deletedId),
    selectedId: selectedId === deletedId ? null : selectedId,
  };
}
