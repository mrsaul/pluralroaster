# Sellsy Invoice Subject Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Sellsy draft invoice's "Objet du document" should state the order date, the app order number, and that the order was placed in the PluralPro app.

**Architecture:**
- A pure helper, `buildInvoiceSubject`, builds the text.
- `invokeSellsyCreateOrder` in `AdminDashboard.tsx` sends it. Both "Valider" and the Facturation send already go through it.
- One SAUL TEST draft decides whether the text has two lines or one.

**Tech Stack:** TypeScript, `Intl.DateTimeFormat`, vitest, Supabase edge function `sellsy-sync` (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-03-invoice-subject-design.md`

## Global Constraints

- **Two-line text (exact):** `Commande du {date} · N° #{ID8}\nPassée sur l'app PluralPro — cette facture correspond à votre commande.`
- **One-line text (exact):** `Commande du {date} · N° #{ID8} — passée sur l'app PluralPro`
- **`{date}`:** `orders.created_at` formatted with `Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" })`, for example `1 décembre 2026`.
- **`{ID8}`:** `id.slice(0, 8).toUpperCase()`.
- **No change** to `sellsy-sync`, existing Sellsy drafts, notes, lines or emails.

## Review Focus

1. **An order placed late in the evening in Paris** (for example 00:30 Paris = 23:30 UTC the day before) must show the Paris date. Test in Task 1.
2. **An invalid or missing `created_at`** must not throw and block the invoice. It falls back to the old subject `Commande #{ID8}`. Test in Task 1.

---

### Task 1: Build the subject

**Files:**
- Create: `src/lib/invoiceSubject.ts`
- Modify: `src/pages/AdminDashboard.tsx` (`invokeSellsyCreateOrder`, ~line 631: `subject:`)
- Test: `src/test/invoice-subject.test.ts`

**Interfaces:**
- Produces: `buildInvoiceSubject(order: { id: string; created_at: string | null }, layout: "two-lines" | "one-line"): string`.
- Produces: `export const INVOICE_SUBJECT_LAYOUT: "two-lines" | "one-line"`. It starts as `"two-lines"` and Task 2 may flip it.

- [ ] **Step 1: Write failing tests.**
  - `"two lines with Paris date and number"`: `{ id: "c673b6a5-…", created_at: "2026-12-01T09:00:00Z" }` gives exactly `Commande du 1 décembre 2026 · N° #C673B6A5\nPassée sur l'app PluralPro — cette facture correspond à votre commande.`
  - `"one line"`: the same order gives `Commande du 1 décembre 2026 · N° #C673B6A5 — passée sur l'app PluralPro`.
  - `"late evening uses Paris date"`: `created_at: "2026-11-30T23:30:00Z"` contains `Commande du 1 décembre 2026`.
  - `"summer time"`: `created_at: "2026-07-14T22:30:00Z"` contains `15 juillet 2026`.
  - `"missing or bad date falls back"`: `null` and `"nope"` both give `Commande #C673B6A5`.
- [ ] **Step 2:** Run `npx vitest run src/test/invoice-subject.test.ts`. Expected: FAIL, module missing.
- [ ] **Step 3:** Implement the helper, and in `invokeSellsyCreateOrder` replace the subject with `buildInvoiceSubject(order, INVOICE_SUBJECT_LAYOUT)`.
- [ ] **Step 4:** Run the same command. Expected: PASS. Then run `npx vitest run`, which must be all green, and `npx tsc --noEmit -p tsconfig.app.json 2>&1 | grep -c "error TS"`, which must stay at the baseline.
- [ ] **Step 5:** Commit with the message `feat(invoicing): Sellsy subject states the order date and that it came from the app`.

### Task 2: Line-break check on one SAUL TEST draft

- [ ] **Step 1:** Insert one SAUL TEST order with the note `TEST objet facture — à supprimer`. The notification emails go to the owner's own address.
- [ ] **Step 2:** From the owner's signed-in session in the browser pane, call `sellsy-sync` with `{ mode: "create-invoice", order_id, subject: buildInvoiceSubject(order, "two-lines") }`. This creates a **draft** in Sellsy.
- [ ] **Step 3:** The owner opens the draft in Sellsy and says whether the "Objet du document" shows two lines. If it doesn't, set `INVOICE_SUBJECT_LAYOUT = "one-line"`, update the test that pins the constant, and commit.
- [ ] **Step 4:** The owner deletes the draft in Sellsy. Then delete the test order, which was never packed, so stock is unaffected.

### Task 3: Release (⛔ OWNER OK)

- [ ] **Step 1:** Final review of the branch (most capable model).
- [ ] **Step 2: ⛔ Owner OK.** Fast-forward `main`, push, deploy with the Vercel recipe, and promote.
- [ ] **Step 3:** Crawl the pluralpro.fr chunks: `Passée sur l'app PluralPro` or `passée sur l'app PluralPro` must be present, and `wkffugaijomivqahnxom` present.
