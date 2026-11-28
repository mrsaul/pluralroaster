# SEPA Mandate Alert Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the client and the owner when a client's SEPA mandate in Sellsy isn't active, without blocking orders.

**Architecture:**
- **Store:** an hourly pg_cron job calls a new edge function, `sellsy-mandates`. It stores every company's mandate state in `company_mandates`. Screens read that table.
- **Order check:** `notify-new-order` re-checks one company live, with a 3 s timeout, before it writes the email line. If the check fails, it falls back to the stored row.
- **Shared rules:** the status rules live in one pure module under `supabase/functions/_shared/`. The edge functions and the vitest suite both use it.

**Tech Stack:** Supabase Postgres (RLS, pg_cron, pg_net, Vault), Deno edge functions, Sellsy API v2 (client_credentials OAuth), React/TS/Vite/Tailwind/shadcn, vitest.

**Spec:** `docs/superpowers/specs/2026-11-28-sepa-mandate-alert-design.md`

## Global Constraints

- **Production approval:** every production step (deploy, migration, cron, Vercel promote) needs the owner's explicit OK in chat. These steps are marked **⛔ OWNER OK**.
- **Sellsy writes:** only two are allowed: sending the GoCardless signing email, and creating the mandate request it needs. Never create a second request while one is pending.
- **Test client:** all live tests use **SAUL TEST** only (company `bd967aff-abfd-4659-8cdf-9f34931f70c3`, Sellsy 208). Orders send real emails.
- **Personal data:** the probe returns field names, status values and counts only. It never returns names, emails or IBANs.
- **Copy, verbatim:**
  - Client banner, missing: `⚠ Mandat de prélèvement non signé` / `Il est obligatoire pour régler vos factures.` / button `Recevoir le lien de signature`
  - Client banner, pending: `Votre mandat de prélèvement est en cours de validation.` (no button)
  - Button after use: `Lien demandé aujourd'hui`
  - Toast, primary: `Lien envoyé à {recipient}`. `{recipient}` is the contact's first name, or else the masked email `j•••@domaine.fr`.
  - Toast, fallback: `Demande envoyée, vous recevrez le lien par email très vite`
  - Admin email line: `⚠ Mandat de prélèvement non signé`, followed by ` — {detail}`. `{detail}` is `aucun mandat` / `en attente de confirmation` / `client non lié à Sellsy` / `statut non vérifié`.
  - Admin email subject suffix: ` — ⚠ mandat non signé`
  - Push body suffix: ` · ⚠ Mandat non signé`
  - Client email line: `Rappel : votre mandat de prélèvement SEPA n'est pas encore signé. Il est obligatoire pour régler vos factures.`
  - Owner fallback email subject: `Client {name} demande le lien de signature du mandat`
  - Admin badges: `Mandat non signé` (missing), `Mandat en attente` (pending), `Mandat inconnu` (unknown)
  - Filter chip: `Mandat non signé`
  - Exempt switch: `Dispensé de mandat`
- **Request limit:** one link request per company per 24 h.
- **Order-path timeout:** 3000 ms.
- **Cron schedule:** `7 * * * *` (hourly, minute 7).

## Review Focus

1. **Sellsy returns a status string we don't recognise.** It must become `unknown`, never `missing`. Otherwise a client who signed gets a false banner. Tested in Task 1.
2. **Sellsy is down, or returns 206/404, during the hourly sync.** No stored row may be overwritten, and the error is recorded. Tested in Task 4 (`applySyncResult` keeps the previous rows on error).
3. **Sellsy hangs while an order comes in.** Both emails still go out after at most about 3 s, using the stored state. Tested in Task 6 (`resolveOrderMandateState` with a never-resolving fetch).
4. **A client taps the button twice, or on two devices.** The second tap within 24 h sends nothing and returns `already_requested`. Tested in Task 5 (SQL claim function) and Task 7 (button state).
5. **A client or staff user reads or edits another company's mandate row.** RLS blocks it, and only the service role writes. Tested in Task 2.

---

### Task 1: Shared mandate rules

**Files:**
- Create: `supabase/functions/_shared/mandate-state.ts`
- Test: `src/test/mandate-state.test.ts` (vitest already imports `_shared` modules, see `src/test/order-vat-shared.test.ts`)

**Interfaces:**
- Produces:
  - `type MandateState = "signed" | "pending" | "missing" | "unknown"`
  - `normalizeSellsyStatus(raw: string | null | undefined): MandateState`
  - `bestMandateState(states: MandateState[]): MandateState`: the order is signed > pending > missing > unknown; an empty array gives `"missing"`.
  - `mandateCountsAsSigned(state: MandateState, exempt: boolean): boolean`
  - `mandateAlertDetail(state: MandateState, reason?: "unlinked" | "unchecked"): string | null`: returns `null` for signed. For the others: `"aucun mandat"`, `"en attente de confirmation"`, `"client non lié à Sellsy"` (unknown + unlinked) or `"statut non vérifié"` (unknown + unchecked).
  - `maskEmail(email: string): string`

- [ ] **Step 1: Write failing tests.** `normalizeSellsyStatus` matches case-insensitively and ignores accents. It accepts both the Sellsy UI labels and their likely API codes:
  - `"Actif"`, `"active"` → signed
  - `"Soumis"`, `"submitted"`, `"En cours de soumission"`, `"pending_submission"`, `"En attente de confirmation client"`, `"pending_customer_approval"` → pending
  - `"Échec"`, `"failed"`, `"Annulé"`, `"cancelled"`, `"Expiré"`, `"expired"` → missing
  - `"weird_new_status"`, `""`, `null` → **unknown**

  The other tests:
  - `bestMandateState(["missing","signed","pending"])` gives `"signed"`, and `bestMandateState([])` gives `"missing"`.
  - `mandateCountsAsSigned("missing", true)` is `true`, and `mandateCountsAsSigned("pending", false)` is `false`.
  - `maskEmail("juan@pluralcafe.fr")` is `"j•••@pluralcafe.fr"`.
- [ ] **Step 2:** Run `npx vitest run src/test/mandate-state.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the module.** It has no imports, so Deno and Vite both load it. The status map is a single `Record<string, MandateState>` keyed by the normalized string, so the probe (Task 3) can add codes in one place.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(mandate): shared mandate state rules`.

### Task 2: Database — tables, RLS, cron plumbing

**Files:**
- Create: `supabase/migrations/20261128000000_sepa_mandates.sql`
- Create: `supabase/migrations/20261128000001_mandate_sync_cron.sql` (schedule only; applied in Task 9)
- Test: `supabase/tests/sepa_mandates.test.sql` (pattern: `supabase/tests/stock_at_bagging.test.sql`; ends with `SELECT 'ALL MANDATE TESTS PASSED'`)
- Modify: `src/integrations/supabase/types.ts` (hand-edit, same as `current_user_has_password`)

**Interfaces:**
- Produces:
  - `companies.mandate_exempt boolean NOT NULL DEFAULT false`
  - table `company_mandates`:
    - `company_id uuid PK REFERENCES companies ON DELETE CASCADE`
    - `state text NOT NULL CHECK (state IN ('signed','pending','missing','unknown'))`
    - `reason text NULL CHECK (reason IN ('unlinked','unchecked'))`
    - `sellsy_status text`
    - `sellsy_mandate_id text`
    - `checked_at timestamptz`
    - `last_error text`
    - `link_requested_at timestamptz`
    - `updated_at timestamptz DEFAULT now()`
  - table `mandate_sync_runs`:
    - `id bigserial PK`
    - `started_at timestamptz DEFAULT now()`
    - `finished_at timestamptz`
    - `ok boolean`
    - `companies_checked int`
    - `error text`
  - RPC `claim_mandate_link_request(p_company_id uuid) RETURNS boolean`:
    - SECURITY DEFINER, service_role only.
    - It sets `link_requested_at = now()` only when that is null or older than 24 h, inserting the row (state `unknown`, reason `unchecked`) if it is missing.
    - It returns whether it claimed.
  - RPC `mandate_cron_secret_ok(p_secret text) RETURNS boolean`: copy of `kitchen_cron_secret_ok` reading the Vault secret `mandate_cron_secret`.
  - function `mandate_run_sync()`:
    - Copy of `kitchen_send_cutoff_reminders`.
    - It reads the Vault secrets `mandate_sync_url` / `mandate_cron_secret`, then posts `{"mode":"sync"}` with header `x-mandate-cron-secret`.
  - Second migration: `cron.schedule('mandate-sync', '7 * * * *', 'select public.mandate_run_sync()')`, wrapped like the kitchen one.

- [ ] **Step 1: Write the SQL test.** Inside `BEGIN … ROLLBACK`, after the migration body:
  1. Insert rows for two companies.
  2. As `authenticated`, with the JWT claims of a contact of company A: `select` returns only A's row. An `insert` or `update` raises an error, or affects 0 rows.
  3. As an admin's claims: both rows are visible.
  4. `claim_mandate_link_request(A)` returns true, then false. After `update … set link_requested_at = now() - interval '25 hours'` it returns true again.
  5. Read results via `set_config`/`current_setting`, as in the staff-password test.
- [ ] **Step 2: Write the migration.** RLS:
  - `SELECT` is allowed for `has_role(auth.uid(),'admin'::app_role)`, or `company_id IN (select company_id from contacts where user_id = auth.uid())`.
  - Roaster and packaging users see no rows.
  - There are no INSERT/UPDATE/DELETE policies.
  - `mandate_sync_runs`: SELECT for admins only.
  - `companies.mandate_exempt` is updatable by admins through the existing companies update policy. Verify that policy covers it.
- [ ] **Step 3:** Run the test via MCP `execute_sql` with the migration and the test concatenated inside one transaction that ends in `ROLLBACK`. Expected: the last row reads `ALL MANDATE TESTS PASSED`. Nothing persists.
- [ ] **Step 4:** Add the two tables, the column and the RPCs to `types.ts`.
- [ ] **Step 5:** Commit with `feat(mandate): company_mandates table, RLS and cron plumbing`.

### Task 3: Sellsy client and read-only probe — ⛔ OWNER OK to deploy

**Files:**
- Create: `supabase/functions/_shared/sellsy-client.ts`
- Create: `supabase/functions/sellsy-mandates/index.ts` (mode `probe` only in this task)

**Interfaces:**
- Produces:
  - `getSellsyToken(): Promise<string>`: same token URL and env vars as `sellsy-sync/index.ts:356-375`.
  - `sellsyFetch(path: string, token: string, init?: RequestInit & { timeoutMs?: number }): Promise<{ status: number; ok: boolean; json: unknown }>`: uses `AbortController`; on timeout it throws `SellsyTimeoutError`.
  - `requireAdmin(req: Request): Promise<{ userId: string }>`: same check as `sellsy-sync/index.ts:152-180`; throws a 401/403 `Response`.
  - Mode `probe` (admin only). It returns `{ list_status, search_status, fields: string[], nested_fields: Record<string,string[]>, status_values: Record<string, number>, count, company_208: { search_status, count, statuses }, company_208_main_contact: { has_contact: boolean, field_names: string[] }, email_capability: {…} }`:
    - `list_status`, `fields`, `nested_fields` and `status_values` come from `GET /v2/mandates?limit=100`. `fields` are the top-level keys; `nested_fields` are the key names one level down.
    - `company_208` comes from `POST /v2/mandates/search` filtered on company 208.
    - `company_208_main_contact` comes from `GET /v2/companies/208`: whether a main contact exists, and the key names only.
    - `email_capability`: the HTTP status of the documented read endpoints for email templates or the mandate-request context. It makes no send.

- [ ] **Step 1:** Implement `sellsy-client.ts`, plus `sellsy-mandates/index.ts` with only the `probe` mode and CORS. Strip every value that isn't a status string, a number or a key name.
- [ ] **Step 2:** ⛔ **OWNER OK.** Deploy `sellsy-mandates` with MCP `deploy_edge_function` (verify_jwt false; the function checks admin itself). The owner, signed in at pluralpro.fr as admin, runs `await supabase.functions.invoke('sellsy-mandates',{body:{mode:'probe'}})` in the browser console. Alternatively the builder calls it in the browser pane on the owner's session.
- [ ] **Step 3: Record the findings** in a "Probe findings" section appended to the spec:
  - whether the scope is OK, or 403 (if 403, the owner ticks `payments.read` in Sellsy's API settings and Step 2 is re-run);
  - the field holding status and the field holding the related company;
  - the status values seen;
  - the exact search filter shape that works;
  - the main-contact field;
  - whether a signing-email send endpoint exists, and whether it needs a mandate request first.

  Add any new status codes to the map in Task 1, with a test line each.
- [ ] **Step 4:** Commit with `feat(mandate): Sellsy client and read-only mandate probe`.

### Task 4: Hourly sync and single-company check

**Files:**
- Create: `supabase/functions/_shared/sellsy-mandates.ts`
- Modify: `supabase/functions/sellsy-mandates/index.ts` (add modes `sync` and `check`)
- Test: `src/test/sellsy-mandates.test.ts`

**Interfaces:**
- Consumes: Task 1 (`normalizeSellsyStatus`, `bestMandateState`), Task 3 (`sellsyFetch`, `getSellsyToken`, `requireAdmin`), and the Task 3 probe findings for field names.
- Produces:
  - `extractMandateCompanyId(m: unknown): string | null` and `extractMandateStatus(m: unknown): string | null`: they read the fields named in the probe findings.
  - `type CompanyLink = { companyId: string; sellsyId: string | null }`
  - `type MandateRow = { company_id: string; state: MandateState; reason: "unlinked" | "unchecked" | null; sellsy_status: string | null; sellsy_mandate_id: string | null; checked_at: string }`
  - `buildMandateRows(companies: CompanyLink[], mandates: unknown[], now: string): MandateRow[]`:
    - unlinked companies → `unknown` + `unlinked`;
    - linked companies with no mandate → `missing`;
    - several mandates → `bestMandateState`; `sellsy_status` and `sellsy_mandate_id` are those of the winning mandate.
  - `fetchCompanyMandates(token: string, sellsyCompanyId: string, timeoutMs: number): Promise<unknown[]>`
  - `fetchAllMandates(token: string): Promise<unknown[]>`: pages until it gets fewer than the page size. It throws on any non-200, including 206 and 404.
  - Mode `sync`:
    - Auth: header `x-mandate-cron-secret` (checked via `mandate_cron_secret_ok`) **or** `requireAdmin`.
    - It inserts a `mandate_sync_runs` row. On success it upserts all rows (without touching `link_requested_at`) and sets `ok=true, companies_checked`. On any throw it sets `ok=false, error` and writes no `company_mandates` rows.
  - Mode `check` `{ company_id }`: admin only; refreshes one company the same way. On error it updates only `last_error` on that row. Returns the row.

- [ ] **Step 1: Write failing tests.** Use fixture mandates shaped like the probe findings.
  - 3 companies: A linked with mandates `[Échec, Actif]`, B linked with none, C unlinked. Expected rows: A signed (raw `Actif`), B missing, C unknown/unlinked.
  - An unrecognised status gives `unknown`, reason `null`.
  - `fetchAllMandates` with a stubbed `fetch` returning 206 rejects. *(Review Focus 2: the handler's catch path is what keeps the old rows.)*
- [ ] **Step 2:** Run `npx vitest run src/test/sellsy-mandates.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `_shared/sellsy-mandates.ts`, then the two modes. Keep the handler thin: it fetches, calls `buildMandateRows`, and writes.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(mandate): hourly sync and single-company check`.

### Task 5: "Recevoir le lien de signature" request

**Files:**
- Modify: `supabase/functions/sellsy-mandates/index.ts` (mode `request-link`)
- Modify: `supabase/functions/_shared/sellsy-mandates.ts` (add `sendMandateRequest`)
- Test: `src/test/sellsy-mandates.test.ts` (add cases)

**Interfaces:**
- Consumes: Task 2 (`claim_mandate_link_request`), Task 4 (`fetchCompanyMandates`), Task 1 (`maskEmail`, `normalizeSellsyStatus`).
- Produces:
  - `sendMandateRequest(token, sellsyCompanyId, mainContactId, existingPendingMandateId: string | null): Promise<{ sent: true } | { sent: false; reason: "unsupported" | "error" }>`. Built exactly to the probe findings:
    - If a pending mandate exists, it resends for that one.
    - Otherwise it creates the request (if Sellsy needs it), then sends.
    - If the probe found no send endpoint, it always returns `{ sent: false, reason: "unsupported" }`.
  - Mode `request-link`. Auth: any signed-in client. The company is resolved server-side from `contacts.user_id = caller`; the body never supplies it. Returns `{ result: "sent", recipient: string } | { result: "owner_notified" } | { result: "already_requested" } | { result: "not_needed" }`:
    - `not_needed` when the stored state is signed, or the company is exempt.
    - Otherwise it calls `claim_mandate_link_request` and returns `already_requested` if that returns false.
    - It loads the Sellsy main contact. If there is one and `sendMandateRequest` sends, it returns `sent` with the recipient (first name, else `maskEmail`).
    - Otherwise it emails `ADMIN_EMAIL` through Resend, with the fallback subject and a body naming the company, who asked (the caller's name and email) and why (`pas de contact principal dans Sellsy` / `envoi automatique indisponible`). Then it returns `owner_notified`.

- [ ] **Step 1: Write failing tests** for a pure helper, `chooseLinkPath({ stateSigned, exempt, claimed, mainContact, sendResult })`, which returns the result kind. Cover: signed → not_needed; exempt → not_needed; not claimed → already_requested; no main contact → owner_notified; send unsupported → owner_notified; send ok → sent.
- [ ] **Step 2:** Run vitest. Expected: FAIL.
- [ ] **Step 3:** Implement the helper and the mode.
- [ ] **Step 4:** Run vitest. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(mandate): client can request the signing link`.

### Task 6: Alert in the new-order email, the push and the client email

**Files:**
- Create: `supabase/functions/_shared/order-mandate.ts`
- Modify: `supabase/functions/notify-new-order/index.ts:158-232`
- Test: `src/test/order-mandate.test.ts`

**Interfaces:**
- Consumes: Task 1, Task 4 (`fetchCompanyMandates`, `buildMandateRows`), Task 3 (`getSellsyToken`).
- Produces:
  - `resolveOrderMandateState(opts: { stored: MandateRow | null; exempt: boolean; sellsyId: string | null; fetchLive: () => Promise<unknown[]>; timeoutMs: number }): Promise<{ state: MandateState; reason: "unlinked" | "unchecked" | null; fresh: MandateRow | null }>`:
    - Exempt → `signed`, with no fetch.
    - No `sellsyId` → `unknown`/`unlinked`.
    - Otherwise it races `fetchLive` against `timeoutMs`. If the fetch wins, it returns the fresh row. On timeout or error it returns the stored row, or `unknown`/`unchecked` if there is none.
  - `mandateEmailParts(state, reason): { adminLine: string | null; subjectSuffix: string; pushSuffix: string; clientLine: string | null }`: the copy comes verbatim from Global Constraints, and everything is empty or null for signed. `clientLine` is set only for missing and pending.

- [ ] **Step 1: Write failing tests.**
  - A `fetchLive` that never resolves, with `timeoutMs: 50`, returns the stored state within 200 ms *(Review Focus 3)*.
  - A `fetchLive` that rejects falls back to the stored state.
  - Exempt never calls `fetchLive`.
  - `mandateEmailParts("pending", null).adminLine` equals `⚠ Mandat de prélèvement non signé — en attente de confirmation`, and `clientLine` is the exact client sentence.
  - `mandateEmailParts("unknown","unlinked").clientLine` is `null`.
- [ ] **Step 2:** Run vitest. Expected: FAIL.
- [ ] **Step 3: Implement**, then wire into `notify-new-order`:
  - Fetch `companies.sellsy_id, mandate_exempt` and the `company_mandates` row alongside the existing queries.
  - Call `resolveOrderMandateState` with `timeoutMs: 3000`, and upsert `fresh` if present.
  - Insert `adminLine` as a red paragraph (`color:#b42318;font-weight:600`) under the header, and append `subjectSuffix` to the admin subject.
  - Insert `clientLine` before the closing paragraph of the client email.
  - Append `pushSuffix` to the push body.
  - Wrap the whole mandate block in try/catch: any failure is logged and the emails go out unchanged.
- [ ] **Step 4:** Run vitest. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(mandate): flag unsigned mandates in new-order emails and push`.

### Task 7: Client banner on catalog and checkout

**Files:**
- Create: `src/services/mandate.ts` (`getMyMandate`, `requestMandateLink`)
- Create: `src/hooks/useMandate.ts`
- Create: `src/components/MandateBanner.tsx`
- Modify: `src/pages/CatalogPage.tsx`, `src/pages/CheckoutPage.tsx` (render the banner at the top of content)
- Test: `src/test/mandate-banner.test.tsx`

**Interfaces:**
- Consumes: Task 2 (table), Task 5 (`request-link` result kinds), Task 1 (`MandateState`).
- Produces:
  - `getMyMandate(): Promise<{ state: MandateState; exempt: boolean; linkRequestedAt: string | null } | null>`: reads the caller's company row (RLS limits it) plus `companies.mandate_exempt`.
  - `useMandate()`: a react-query hook with key `["my-mandate"]` and staleTime 5 min.
  - `requestMandateLink(): Promise<{ result: "sent" | "owner_notified" | "already_requested" | "not_needed"; recipient?: string }>`: invokes `sellsy-mandates` `{ mode: "request-link" }`.
  - `<MandateBanner />`: no props; it reads the hook.

- [ ] **Step 1: Write failing tests.** Mock the service:
  - missing → the title, the sentence and the button are shown;
  - pending → only the pending sentence, no button;
  - signed, unknown, exempt or null → renders nothing;
  - `linkRequestedAt` within 24 h → the button is disabled with the label `Lien demandé aujourd'hui`;
  - clicking the button with a `sent` result → the toast `Lien envoyé à Marie`, and the button switches to the requested label.
- [ ] **Step 2:** Run `npx vitest run src/test/mandate-banner.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use the existing shadcn `Alert` and the project's warning tone (load the `plural-design-system` skill for tokens). It must work at phone width, so the button wraps under the text.
- [ ] **Step 4:** Run vitest. Expected: PASS.
- [ ] **Step 5:** Commit with `feat(mandate): client banner on catalog and checkout`.

### Task 8: Admin badges, filter, client detail

**Files:**
- Create: `src/components/MandateBadge.tsx` (`<MandateBadge state reason exempt />`; renders nothing for signed or exempt)
- Modify: `src/lib/adminClients.ts` (add `mandate_state`, `mandate_reason`, `mandate_exempt`, `mandate_checked_at`, `mandate_sellsy_status` to `AppClient`, from a joined `company_mandates`)
- Modify: `src/components/AdminClientDetail.tsx` (`AppClient` type, plus a mandate section)
- Modify: `src/components/AdminClientsSection.tsx` (badge on card and row, plus the `Mandat non signé` filter chip)
- Modify: `src/pages/AdminDashboard.tsx` (load mandate state for the orders' `company_id`s, plus a badge on the order card and row and in the order detail)
- Modify: `src/services/mandate.ts` (add `checkMandateNow(companyId)` and `setMandateExempt(companyId, exempt)`)
- Test: `src/test/admin-mandate.test.tsx`

**Interfaces:**
- Consumes: Tasks 1, 2 and 4 (mode `check`).
- Produces: `isMandateFlagged(client: Pick<AppClient,"mandate_state"|"mandate_exempt">): boolean`, which is true when `!mandateCountsAsSigned(state ?? "unknown", exempt)`. It is used by both the filter and the badges.

- [ ] **Step 1: Write failing tests.**
  - The filter chip on: shows missing, pending and unknown clients; hides signed and exempt ones.
  - The badge labels per state match Global Constraints.
  - The client detail shows `vérifié il y a X min` from `mandate_checked_at`. Clicking `Vérifier maintenant` calls `checkMandateNow`; toggling `Dispensé de mandat` calls `setMandateExempt`.
- [ ] **Step 2:** Run `npx vitest run src/test/admin-mandate.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement. The client detail also shows the last sync failure from the newest `mandate_sync_runs` row, when `ok=false`: `Dernière vérification échouée`.
- [ ] **Step 4:** Run the full `npx vitest run`. Expected: all new tests pass, and there are no new failures compared with `origin/main`.
- [ ] **Step 5:** Commit with `feat(mandate): admin badges, filter and client mandate section`.

### Task 9: Release — ⛔ OWNER OK at each step

- [ ] **Step 1:** Final whole-branch review. Run `npx vitest run` and `npx tsc --noEmit`; the tsc error count must not exceed the baseline from `origin/main`.
- [ ] **Step 2:** ⛔ Apply `20261128000000_sepa_mandates.sql` with MCP `apply_migration`. Then the owner creates the Vault secrets in the SQL editor:
  - `mandate_sync_url` = `https://wkffugaijomivqahnxom.supabase.co/functions/v1/sellsy-mandates`
  - `mandate_cron_secret` = a random value
- [ ] **Step 3:** ⛔ Deploy `sellsy-mandates` (all modes; remove `probe`) and `notify-new-order`.
- [ ] **Step 4:** ⛔ Run `sync` once as admin. The owner compares the list of states other than signed with Sellsy's mandate screen. Fix any mapping error before going on.
- [ ] **Step 5:** ⛔ Test on SAUL TEST:
  1. Place one order and check the admin email line, the subject and the push.
  2. Check the client email line, which goes to the owner's own address.
  3. Tap the banner button and check that the Sellsy link, or the fallback email, arrives.

  Afterwards, delete the test order. That deletion restores stock if the order was bagged; it shouldn't be.
- [ ] **Step 6:** ⛔ Apply `20261128000001_mandate_sync_cron.sql`. Confirm `cron.job` lists `mandate-sync`, and that after the next :07 a `mandate_sync_runs` row has `ok=true`.
- [ ] **Step 7:** ⛔ Merge to main, push, and deploy the frontend with the Vercel recipe. Check the pluralpro.fr chunks for `Mandat de prélèvement non signé`.
