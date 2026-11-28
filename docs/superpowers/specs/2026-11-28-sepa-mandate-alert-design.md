# SEPA mandate alert — design

Date: 2026-11-28
Status: draft, awaiting owner approval (builder check done)

## Why

Every Plural Café client must sign a SEPA direct debit mandate ("Mandat de
prélèvement"). Mandates are handled by Sellsy's GoCardless module. Some clients
keep placing orders in PluralPro without ever signing, and nobody notices until
invoicing. Sellsy already knows who has signed. PluralPro should surface that
to both sides: the client, so they sign, and the owner, so they can chase.

## Goals

- **Client:** while their mandate isn't active, a banner on the catalog and the
  checkout:
  `⚠ Mandat de prélèvement non signé` / `Il est obligatoire pour régler vos
  factures.` / `[ Recevoir le lien de signature ]`.
- **Client:** one reminder line in their order confirmation email.
- **Owner:** `⚠ Mandat de prélèvement non signé` in the existing "new order"
  admin email and in the push notification.
- **Owner:** a "Mandat non signé" badge on orders in Commandes and on the client
  card, plus a "Mandat non signé" filter in Clients.

## Non-goals

- Blocking orders. The owner chose **warn, don't block** (option A).
- Creating or managing mandates in PluralPro. Sellsy/GoCardless stay the source
  of truth.
- Recurring reminder emails to clients. The banner and the confirmation line
  are the only client nudges.

## Anti-goals (failure even if it "works")

- A banner shown to a client who **has** signed. False alarms make clients and
  the owner ignore the warning. Stale data must be refreshed before the order
  alert.
- Ordering slowed down or broken when Sellsy is slow or down. The Sellsy
  mandate API is an open beta.
- Any write to Sellsy beyond what the signing link needs. Two writes are
  allowed:
  - asking Sellsy to send its own GoCardless signing email;
  - creating the mandate request that the email needs, if Sellsy requires one
    (owner approved, 2026-11-28).

  Nothing else is written to Sellsy.

## Constraints

- **Sellsy API v2 mandates:**
  - Endpoints: `GET /v2/mandates` and `POST /v2/mandates/search` (body
    `{"filters":{"related_objects":[…]}}`).
  - Requirements: the GoCardless module and the scope `payments.read`.
  - Errors: 206 when GoCardless is unreachable, 404 when it isn't configured.
  - Response fields are **undocumented**.
  - Statuses in the Sellsy UI: En cours de soumission, Soumis, Actif, En attente
    de confirmation client, Échec, Annulé, Expiré.
- **Sellsy credentials:** they are client_credentials OAuth in the
  `sellsy-sync` edge function (`SELLSY_CLIENT_ID` / `SELLSY_CLIENT_SECRET`).
  Token code exists there.
- **Linking clients:** companies link to Sellsy by `companies.sellsy_id` (the
  id the invoice code uses as `related company`). 61 of 76 companies are linked;
  1 unlinked company ordered in the last 90 days.
- **Scheduling:** `pg_cron` and `pg_net` are installed. Existing job
  `monthly-sheets-export` shows the pattern for calling an edge function on a
  schedule.
- **Testing and release:**
  - Real emails go out on order insert (admin and client). Never test with a
    real client.
  - Production deploys and DB changes need the owner's explicit OK.
  - Sellsy tests never create official documents.

## Approaches considered

1. **Hourly sync plus a fresh check per order (chosen).**
   - An hourly job stores every client's mandate status, and screens read the
     stored copy, so they stay fast.
   - When an order arrives, that one client is re-checked live, so the alert in
     the admin email is current.
   - If Sellsy fails, the app keeps the last stored status. A missing status
     never counts as signed.
2. **Live Sellsy call on every page and order.**
   - Always exact.
   - Every catalog load and order would wait on a beta API, so a Sellsy hiccup
     slows ordering. This breaks the second anti-goal.
3. **Sellsy webhook on mandate change.**
   - The most elegant.
   - We could not confirm that Sellsy emits a mandate event, so it's not
     buildable on known facts. It can be added later on top of option 1 to make
     the sync near-instant.

## Design

### Mandate states

The rules are in one pure function shared by the sync and the order check.
Sellsy statuses map to four states:

| State | Sellsy statuses | Counts as signed? |
|---|---|---|
| `signed` | Actif | yes |
| `pending` | En cours de soumission, Soumis, En attente de confirmation client | no |
| `missing` | no mandate, Échec, Annulé, Expiré | no |
| `unknown` | company not linked to Sellsy, or never successfully checked | no |

- **Several mandates for one company:** the best one wins, in the order signed >
  pending > missing.
- **Exempt clients:** a per-client admin switch "Dispensé de mandat"
  (`companies.mandate_exempt`, default false) makes a company count as signed
  everywhere. *(Builder's call: it covers clients who pay another way, without
  code changes.)*

### What each side sees, per state

| State | Client banner | Admin badge / email line |
|---|---|---|
| `signed` / exempt | none | none |
| `missing` | full banner with the button | "Mandat non signé" |
| `pending` | softer banner, no button: `Votre mandat de prélèvement est en cours de validation.` | "Mandat en attente" (still counts as not signed in emails and filter) |
| `unknown` | none (we can't send them a link) | "Mandat inconnu", with the reason (not linked to Sellsy / not checked yet) |

*(Builder's call: the pending banner and the client-side silence for
`unknown`.)*

### Storage

New table `company_mandates`:

- **Columns:** `company_id` (PK, FK companies), `state`, `sellsy_status` (raw
  text), `sellsy_mandate_id`, `checked_at`, `last_error`.
- **Access (RLS):** a client reads only the row of their own company; admins
  read all rows; only the service role writes.

New table `mandate_sync_runs` (or one row in an existing settings table):

- Records the last sync time, the outcome, and any error.
- The admin client card shows "vérifié il y a X min".

### Hourly sync

- **Function:** a new action in `sellsy-sync` (reusing its token code), or a
  small `sellsy-mandates` function. Either way it pages through
  `POST /v2/mandates/search` and maps each mandate's related company to
  `companies.sellsy_id`.
- **Writes:** it upserts `company_mandates` for every linked company. Linked
  companies with no mandate become `missing`; unlinked companies become
  `unknown`.
- **Schedule:** `pg_cron` every hour. Use the pattern that is in the repo,
  `supabase/migrations/20261027000005_kitchen_reminders.sql` and
  `20261028000008_kitchen_cron_secret_check.sql`: a Vault secret plus a
  cron-secret header. It is needed because every `sellsy-sync` mode currently
  requires an admin login. (`monthly-sheets-export` only exists in the database,
  not in the repo.)
- **On Sellsy error** (206/404/5xx/timeout): overwrite nothing. Record the
  error in the sync run so the admin can see "Dernière vérification échouée".

### Fresh check when an order arrives

- **Check:** `notify-new-order` checks that one company in Sellsy, with a hard
  timeout of about 3 s.
- **Result:** on success it updates the stored row and uses it. On failure or
  timeout it uses the stored row.
- **Emails:** they are always sent. The check can never block or delay them
  beyond the timeout.

### Emails and push

- **Admin email:**
  - A red line under the header: `⚠ Mandat de prélèvement non signé`, plus the
    state detail ("aucun mandat" / "en attente de confirmation" / "client non
    lié à Sellsy").
  - The subject gets ` — ⚠ mandat non signé` so it shows in the inbox list.
    *(Builder's call.)*
- **Push:** the body gets `⚠ Mandat non signé`.
- **Client confirmation email:**
  - For `missing` only (pending clients already see the softer banner; ruling 2026-11-28): `Rappel : votre mandat de prélèvement
    SEPA n'est pas encore signé. Il est obligatoire pour régler vos factures.`
  - The lines are in French even though those emails are currently in English,
    because the owner wrote them in French. *(Builder's call.)*

### "Recevoir le lien de signature" button

- **Recipient** (owner decision): the client's **main contact in Sellsy**,
  not whoever tapped the button. The person ordering is often a barista; the
  signer is the manager or accountant.
- **Primary:** an edge function asks Sellsy to send its own GoCardless signing
  email (email template context `gocardless_mandate_request`, scope
  `emails.write`) to that contact.
  - **If Sellsy needs a mandate request first** (owner approved): create it in
    the same call, then send the email.
  - **Never create a second request** while one is already pending; resend the
    existing one instead.
  - **If the client has no main contact in Sellsy:** do not guess an address;
    use the fallback below.
- **Fallback** (Sellsy can't send it via the API, or there's no main
  contact): the function emails the owner `Client X demande le lien de
  signature du mandat`, naming who asked and that no Sellsy main contact was
  found if that's the reason. The owner sends the link from Sellsy in one
  click.
- **Client message:** a toast in both cases.
  - Primary: "Lien envoyé à <prénom ou email masqué du contact principal>",
    so a barista knows who to ask.
  - Fallback: "Demande envoyée, vous recevrez le lien par email très vite".
  - *(Builder's call: how the recipient is shown.)*
- **Limit:** once per company per 24 h. The button shows "Lien demandé
  aujourd'hui" after that.

### Admin screens

- **Commandes:** badge on the order card and in the order detail, from the
  stored state of the order's company.
- **Clients list:** badge on the client card and a filter chip "Mandat non
  signé" (state ≠ signed and not exempt).
- **Client detail:**
  - The state, the raw Sellsy status, and "vérifié il y a X min".
  - A "Vérifier maintenant" button (single-company check).
  - The "Dispensé de mandat" switch.

## Step 0: read-only probe (before any build)

Two unknowns can change the build, so they get checked first. This needs the
owner's OK because it deploys code to production, although that code only
reads.

1. **Scope and data shape:**
   - Deploy a temporary admin-only action that calls `/v2/mandates` and returns
     only field names, status values and counts. It returns no client names or
     IBANs.
   - This confirms `payments.read`. If the scope is missing, the owner ticks it
     in Sellsy's API app settings.
   - It also fixes the exact field mapping.
2. **Signing email via API:**
   - Check whether Sellsy can send the `gocardless_mandate_request` email via
     the API, and whether a mandate request must be created first.
   - Test only on **SAUL TEST** (Sellsy 208), whose contact email is the
     owner's own (saulsuazaarango@gmail.com).
   - First confirm which address Sellsy holds as 208's main contact.
     SAUL TEST stays linked to Sellsy for this; it is no longer part of the
     planned test clean-up.
   - If Sellsy can't send it, build the fallback.

Remove the probe after use.

## Release order

1. Migration (tables, RLS, `mandate_exempt`).
2. Edge functions (sync, order check, link request).
3. First manual sync. The owner checks the "Mandat non signé" list against
   Sellsy.
4. Cron job.
5. Frontend.

Each production step needs the owner's OK.

## Testing

- **Unit tests:** the status → state function and the "best mandate wins" rule.
- **SQL test** (`BEGIN … ROLLBACK`): RLS lets a client read only their own row.
- **Vitest:** banner visibility per state, and the exempt behaviour.
- **Order-path test** against SAUL TEST only (real emails go out). It
  checks the email line and push text, and that a Sellsy timeout still sends
  both emails.

## Left to the builder

- Exact Sellsy field names and pagination, after the probe.
- Whether the sync is a new `sellsy-sync` action or its own function.
- Component placement and styling, following the existing PluralPro design
  system.
- Copy tweaks that keep the meaning above.

## Probe findings (2026-11-28, production, read-only)

- **Scope:** `payments.read` works. `GET /v2/mandates` returns 200.
- **Count:** 29 mandates in all. Pagination is `{limit, offset, count, total}` with `?limit=100&offset=`.
- **Mandate fields:** `id`, `identifier`, `reference`, `status`, `is_default`, `next_possible_charge_date`, `bank_account_last_2_digits`, `related`.
  - `related` is an array of `{id, name, type}`. On every mandate it holds one item with `type: "company"`, and `id` is the Sellsy company id, so it matches `companies.sellsy_id`.
- **Status values seen:** `active` (23) and `pending_submission` (6). Other codes, such as `submitted`, `pending_customer_approval`, `failed`, `cancelled` and `expired`, follow GoCardless naming and are already in the map. Anything else maps to `unknown`.
- **Search filter:** `POST /v2/mandates/search` with `{"filters":{"related_objects":[{"type":"company","id":<sellsy id>}]}}` works; tested on a known company, count 1. `filters.company_id` is silently ignored and returns everything, so never use it.
- **Main contact:** Sellsy companies have `main_contact_id`, as well as `invoicing_contact_id` and `dunning_contact_id`. We use `main_contact_id`, following the owner's decision. Contacts are read with `GET /v2/contacts/{id}`.
- **Signing email, two steps:**
  1. `POST /v2/email/system-templates/gocardless_mandate_request` with `{"related":[{"type":"company","id":N}],"contact":{"id":C,"type":"contact"}}` returns the rendered `{subject, content}` and sends nothing. Without `contact` it returns 400.
  2. `POST /v2/email/send` with `{subject, content, to:[…], related:[…]}` sends it.
  - The send step is documented as "available upon request only" and returns 403 when no email account is connected. **It is not tested yet**, because SAUL TEST (208) has no main contact in Sellsy.
  - So the link request always tries render and then send. Any non-2xx at either step falls back to the owner email.
- **No mandate-creation endpoint exists.** The GoCardless invitation email carries the signing link itself, so the "create a request first" path is not needed.
- **Render test, after SAUL TEST got a main contact** (email = owner's): six body shapes for the render endpoint all returned 400 (company+contact in `related`, contact only, `contact` typed people/contact/company, `individual`). Nothing was created or sent.
  - **Decision for this release:** the button always uses the owner-email fallback.
  - **To enable automatic sending later:** Sellsy support must explain the render body for `gocardless_mandate_request` and enable `/v2/email/send` for the account.
