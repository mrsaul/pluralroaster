import { supabase } from "@/integrations/supabase/client";
import type { MandateState } from "../../supabase/functions/_shared/mandate-state";

export interface MyMandate {
  state: MandateState;
  exempt: boolean;
  linkRequestedAt: string | null;
}

export interface RequestLinkResult {
  result: "sent" | "owner_notified" | "already_requested" | "not_needed";
  recipient?: string;
}

/**
 * Mandate of the signed-in user's own company. Resolves the company through
 * `contacts` instead of relying on RLS alone (admins can read every row).
 * Returns null without a contact; "unknown" when no mandate row exists yet.
 */
export async function getMyMandate(): Promise<MyMandate | null> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: contact, error: contactError } = await supabase
    .from("contacts")
    .select("company_id")
    .eq("user_id", user.id)
    .not("company_id", "is", null)
    .order("is_primary", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (contactError) throw contactError;
  if (!contact?.company_id) return null;
  const companyId = contact.company_id;

  const [mandateRes, companyRes] = await Promise.all([
    supabase
      .from("company_mandates")
      .select("state, link_requested_at")
      .eq("company_id", companyId)
      .maybeSingle(),
    supabase.from("companies").select("mandate_exempt").eq("id", companyId).maybeSingle(),
  ]);
  if (mandateRes.error) throw mandateRes.error;
  if (companyRes.error) throw companyRes.error;

  // Fail closed: without the companies row we cannot tell if the company is exempt.
  if (!companyRes.data) return { state: "unknown", exempt: false, linkRequestedAt: null };
  const exempt = companyRes.data.mandate_exempt === true;
  if (!mandateRes.data) return { state: "unknown", exempt, linkRequestedAt: null };
  return {
    state: mandateRes.data.state as MandateState,
    exempt,
    linkRequestedAt: mandateRes.data.link_requested_at ?? null,
  };
}

export async function requestMandateLink(): Promise<RequestLinkResult> {
  const { data, error } = await supabase.functions.invoke("sellsy-mandates", {
    body: { mode: "request-link" },
  });
  if (error) throw error;
  if (!data || typeof data.result !== "string") throw new Error("invalid response");
  return data as RequestLinkResult;
}

/** Admin: re-check one company's mandate in Sellsy right now. Returns the refreshed row. */
export async function checkMandateNow(companyId: string) {
  const { data, error } = await supabase.functions.invoke("sellsy-mandates", {
    body: { mode: "check", company_id: companyId },
  });
  if (error) throw error;
  return data;
}

/** Admin: exempt (or un-exempt) a company from the mandate requirement. */
export async function setMandateExempt(companyId: string, exempt: boolean): Promise<void> {
  const { error } = await supabase.from("companies").update({ mandate_exempt: exempt }).eq("id", companyId);
  if (error) throw error;
}
