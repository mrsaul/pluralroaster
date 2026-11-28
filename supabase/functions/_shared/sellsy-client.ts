// Shared Sellsy client helpers (edge functions). Proven code copied from sellsy-sync/index.ts.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version, x-mandate-cron-secret",
};

const SELLSY_DEFAULT_API_BASE_URL = "https://api.sellsy.com";
const SELLSY_TOKEN_URL = "https://login.sellsy.com/oauth2/access-tokens";
const DEFAULT_TIMEOUT_MS = 15000;

export class SellsyTimeoutError extends Error {
  constructor(path: string, timeoutMs: number) {
    super(`Sellsy request timed out after ${timeoutMs}ms: ${path}`);
    this.name = "SellsyTimeoutError";
  }
}

export function errorResponse(status: number, error: string) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function requireEnv(value: string | undefined | null, name: string) {
  if (!value) throw new Error(`${name} is not configured`);
  return value;
}

function getRequestBearerToken(req: Request) {
  const authHeader = req.headers.get("Authorization");
  if (!authHeader?.startsWith("Bearer ")) throw errorResponse(401, "Unauthorized");
  return authHeader;
}

function createUserScopedSupabaseClient(authHeader: string) {
  const url = requireEnv(Deno.env.get("SUPABASE_URL"), "SUPABASE_URL");
  const anon = requireEnv(
    Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_PUBLISHABLE_KEY"),
    "SUPABASE_PUBLISHABLE_KEY",
  );
  return createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
}

/** Throws a 401/403 Response unless the caller is an authenticated admin. */
export async function requireAdmin(req: Request): Promise<{ userId: string }> {
  const authHeader = getRequestBearerToken(req);
  const supabase = createUserScopedSupabaseClient(authHeader);
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.id) throw errorResponse(401, "Unauthorized");

  const { data: roleRows, error: roleError } = await supabase
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id)
    .eq("role", "admin")
    .limit(1);
  if (roleError) throw new Error(`Role lookup failed: ${roleError.message}`);
  if (!roleRows?.length) throw errorResponse(403, "Forbidden");

  return { userId: user.id };
}

/** Throws a 401 Response unless the caller has a valid JWT (any role). */
export async function requireUser(req: Request): Promise<{ userId: string; email: string | null }> {
  const authHeader = getRequestBearerToken(req);
  const supabase = createUserScopedSupabaseClient(authHeader);
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user?.id) throw errorResponse(401, "Unauthorized");
  return { userId: user.id, email: user.email ?? null };
}

export function getSellsyApiBaseUrl() {
  const configured = Deno.env.get("SELLSY_API_BASE_URL");
  if (!configured) return SELLSY_DEFAULT_API_BASE_URL;
  try {
    const parsed = new URL(configured);
    const hostname = parsed.hostname.toLowerCase();
    if (hostname === "api.sellsy.com" || hostname.endsWith(".sellsy.com")) {
      return `${parsed.origin}${parsed.pathname === "/" ? "" : parsed.pathname}`;
    }
  } catch {
    return SELLSY_DEFAULT_API_BASE_URL;
  }
  return SELLSY_DEFAULT_API_BASE_URL;
}

export async function getSellsyToken(timeoutMs = DEFAULT_TIMEOUT_MS): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  let text: string;
  try {
    response = await fetch(SELLSY_TOKEN_URL, {
    signal: controller.signal,
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: requireEnv(Deno.env.get("SELLSY_CLIENT_ID"), "SELLSY_CLIENT_ID"),
      client_secret: requireEnv(Deno.env.get("SELLSY_CLIENT_SECRET"), "SELLSY_CLIENT_SECRET"),
    }),
    });
    text = await response.text();
  } catch (err) {
    if (controller.signal.aborted) throw new SellsyTimeoutError("token", timeoutMs);
    throw err;
  } finally {
    clearTimeout(timer);
  }
  let token: string | null = null;
  try {
    const parsed = text ? JSON.parse(text) : {};
    token = typeof parsed?.access_token === "string" ? parsed.access_token : null;
  } catch { /* handled below */ }
  if (!response.ok || !token) {
    // Status only: never echo the response body.
    throw new Error(`Sellsy token request failed [${response.status}]`);
  }
  return token;
}

export async function sellsyFetch(
  path: string,
  token: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<{ status: number; ok: boolean; json: unknown }> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, ...rest } = init ?? {};
  const endpoint = new URL(path, getSellsyApiBaseUrl()).toString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, {
      ...rest,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
        ...(rest.headers ?? {}),
      },
    });
    const text = await response.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      json = { raw_text_length: text.length };
    }
    return { status: response.status, ok: response.ok, json };
  } catch (err) {
    if (controller.signal.aborted) throw new SellsyTimeoutError(path, timeoutMs);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
