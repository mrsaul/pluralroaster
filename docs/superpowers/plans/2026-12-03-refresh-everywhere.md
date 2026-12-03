# "Actualiser" in Every Admin Section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every admin section except Profil has an "Actualiser" button that reloads exactly that section's data. The reload doesn't blank the screen or close what is open.

**Architecture:**
- A shared `RefreshButton` awaits a `() => Promise<boolean>`. It spins and is disabled while waiting, and on `false` it shows the toast `Échec de l'actualisation`.
- `AdminDashboard` maps each section to its reloads, using a pure table in `src/lib/sectionRefresh.ts`.
- Existing loaders get a **silent** mode: no loading flag (the list stays on screen), no error state that replaces the list, no toast of their own, and they return success as a boolean.
- The three self-loading views (Tarifs, Dates de livraison, Équipe) expose `refresh(): Promise<boolean>` through a ref.

**Plan decision (deviates from the spec's mechanism):** the spec suggested a `refreshToken: number` prop. A token can't tell the button when the reload ends or whether it failed. The spec requires a spinner until done and an error toast on failure, so the plan uses a ref handle instead. That keeps the components mounted, so their open dialogs stay open, as the spec requires.

**Tech Stack:** React 18, TypeScript, Tailwind, shadcn, @tanstack/react-query, Supabase JS, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-03-refresh-everywhere-design.md`

## Global Constraints

- **Labels and copy:**
  - Button label and aria-label: `Actualiser`.
  - Failure toast title: `Échec de l'actualisation`, destructive, no description.
  - Freshness on desktop: `Actualiser · il y a X min`, using `formatDistanceToNow(date, { addSuffix: true, locale: fr })` like Commandes today.
- **Which sections:** every section except `profile`, which gets no button.
- **On a phone:** the button sits in the sticky header (`lg:hidden`), in the same slot as Commandes. In Commandes it stays next to the ＋, with exactly one refresh button.
- **On a computer:**
  - Commandes keeps its button where it is, now a `RefreshButton`.
  - The other sections get a right-aligned bar above their content (`hidden lg:flex justify-end mb-4`) holding the button. *Plan decision: there is no shared desktop section title to sit next to.*
- **Silent reloads:**
  - Never set `loadingOrders`, `loadingClients`, `loadingProducts` or a view's `loading`.
  - Never set `clientError` or `productError`.
  - On error, keep the current data.
- **No database change. No change to Cuisine or to the staff dashboards.**

## Review Focus

1. **Blank or jumping screen.** A refresh must not swap a list for "Chargement…" (`loadingOrders ? …` at AdminDashboard ~1686 and ~1783) or reset the scroll. Covered by the silent mode, with a test in Task 2.
2. **Closed dialog.** An open dialog in Tarifs, Dates de livraison or Équipe must stay open through a refresh. Test in Task 3.
3. **Double taps.** Tapping twice while loading starts only one reload. Test in Task 1.
4. **Hidden failures.** A failing loader must surface as the button's toast, not be swallowed by the loader's own catch. Covered by the loaders returning `false`, with a test in Task 2.
5. **Stale stock history.** Stock must refresh its history as well, using prefix invalidation of `["stock-history"]`. Test in Task 2.

---

### Task 1: RefreshButton and the section table

**Files:**
- Create: `src/components/RefreshButton.tsx`
- Create: `src/lib/sectionRefresh.ts`
- Test: `src/test/refresh-button.test.tsx`
- Test: `src/test/section-refresh.test.ts`

**Interfaces:**
- Produces: `RefreshButton(props: { onRefresh: () => Promise<boolean>; lastUpdated?: Date | null; variant: "icon" | "full"; className?: string })`.
  - `icon` is the 36 px square header button (`w-9 h-9 rounded-xl`, current Commandes look).
  - `full` is the outline `Button size="sm"` with the `Actualiser` text and the optional freshness span.
  - It shows `RefreshCw` with `animate-spin` while running, and `disabled` plus `aria-busy` while running.
  - A click while running is ignored.
  - On `false` or a thrown error: `toast({ title: "Échec de l'actualisation", variant: "destructive" })`.
- Produces: `type RefreshTarget = "orders" | "clients" | "products" | "stock" | "tiers" | "delivery" | "team"`.
- Produces: `sectionRefreshTargets(section: string): RefreshTarget[] | null`. It returns `null` for `"profile"` and for unknown sections. Otherwise:

  | Section | Targets |
  |---|---|
  | `orders`, `roaster`, `packaging`, `invoicing`, `revenue` | `["orders","clients"]` |
  | `clients` | `["clients"]` |
  | `products` | `["products"]` |
  | `stock` | `["stock"]` |
  | `pricing` | `["tiers"]` |
  | `delivery` | `["delivery"]` |
  | `team` | `["team"]` |

- Produces: `runRefresh(targets: RefreshTarget[], run: Record<RefreshTarget, () => Promise<boolean>>): Promise<boolean>`. It runs all targets in parallel and returns true only if every one returns true. A target that throws counts as false.

- [ ] **Step 1: Write the failing tests.**
  - `section-refresh.test.ts`:
    - one assertion per row of the table above;
    - `sectionRefreshTargets("profile")` is `null`;
    - `runRefresh(["orders","clients"], …)` calls exactly those two functions;
    - any `false` returns `false`, and a throw returns `false`.
  - `refresh-button.test.tsx`:
    - **"shows Actualiser and calls onRefresh once on a double click while running":** use a deferred promise. Click twice, and `onRefresh` is called once. While pending, the button is `disabled` and has `aria-busy="true"`.
    - **"failure shows the toast":** mock `@/hooks/use-toast`; `onRefresh` resolves `false`, and the toast is called with the title `Échec de l'actualisation`.
    - **"success shows no toast."**
    - **"full variant shows freshness":** with `lastUpdated` 3 minutes ago, the text contains `il y a 3 minutes`.
- [ ] **Step 2:** Run `npx vitest run src/test/section-refresh.test.ts src/test/refresh-button.test.tsx`. Expected: FAIL, modules missing.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** Run the same command. Expected: all pass.
- [ ] **Step 5:** Commit with the message `feat(admin): RefreshButton and per-section refresh targets`.

### Task 2: Silent loaders and wiring in AdminDashboard

**Files:**
- Modify: `src/pages/AdminDashboard.tsx`:
  - `loadOrders` (~473), `loadClients` (~942), `loadProducts` (~1060);
  - the mobile sticky header (~1530-1570);
  - the Commandes desktop button (~1642);
  - a desktop refresh bar above each other section (~1920-2290).
- Test: `src/test/admin-refresh-loaders.test.ts`

**Interfaces:**
- Consumes: Task 1.
- Produces: `loadOrders(opts?: { silent?: boolean }): Promise<boolean>`. The same signature applies to `loadClients` and `loadProducts`.
  - Without `silent`, behaviour is unchanged.
  - With `silent`: no loading flag, no `clientError`/`productError`, no toast. Return `false` on error and keep the data. Return `true` on success. `loadOrders` still sets `dataLastUpdated` on success.
- Produces: `refreshSection(): Promise<boolean>`. It reads `activeSection`, gets `sectionRefreshTargets`, and calls `runRefresh` with:
  - `orders`, `clients`, `products`: the silent loaders;
  - `stock`: `Promise.all` of `queryClient.invalidateQueries({ queryKey: [k] })` for `"stock"`, `"roasting-inputs"`, `"roasting-lines"` and `"stock-history"` (the default prefix match covers `["stock-history", id]`), then `true`, or `false` if it throws;
  - `tiers`, `delivery`, `team`: `ref.current?.refresh() ?? Promise.resolve(true)` (refs from Task 3).
- Produces: a `lastRefreshed` state of type `Partial<Record<AdminSection, Date>>`, set when `refreshSection` succeeds. Order-based sections show `dataLastUpdated`; the others show `lastRefreshed[section]`.

- [ ] **Step 1: Write failing tests** for an extracted, testable pair in `src/lib/sectionRefresh.ts`:
  - `stockKeys: readonly string[] = ["stock", "roasting-inputs", "roasting-lines", "stock-history"]` — assert it contains `"stock-history"`;
  - `silentResult(error: unknown): boolean` — returns `false` for any error and `true` for `null`/`undefined`.

  In `admin-refresh-loaders.test.ts`, assert those two. Then render `AdminDashboard` the way `src/test/admin-mobile-cards.test.tsx` does and check:
  - **"mobile header has one Actualiser in Commandes":** `getAllByRole("button", { name: "Actualiser" })` has length 1 in the `lg:hidden` header.
  - **"Profil has no Actualiser in the mobile header":** switch the section with the existing `sessionStorage` key `ADMIN_SECTION_KEY` set to `"profile"` before render.
  - **"a silent orders refresh keeps the list on screen":** the supabase mock returns orders first, then an error. After clicking Actualiser, the first order's client name is still visible and the toast `Échec de l'actualisation` is called.
- [ ] **Step 2:** Run `npx vitest run src/test/admin-refresh-loaders.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Silent options and return values on the three loaders. Existing callers pass nothing and ignore the boolean.
  - In the mobile header, replace the Commandes-only refresh button with `{sectionRefreshTargets(activeSection) && <RefreshButton variant="icon" onRefresh={refreshSection} />}`. Keep the ＋ only for `orders`.
  - The Commandes desktop button becomes `<RefreshButton variant="full" onRefresh={refreshSection} lastUpdated={dataLastUpdated} />`.
  - Add one desktop bar per non-orders section (not profile), rendered once above the `activeSection` blocks: `activeSection !== "orders" && sectionRefreshTargets(activeSection)`.
- [ ] **Step 4:** Run the same test. Expected: PASS. Then run `npx vitest run`. Expected: no new failures. The 2 known date-bound checkout failures may remain if they aren't fixed yet.
- [ ] **Step 5:** Commit with the message `feat(admin): Actualiser in every section header with silent reloads`.

### Task 3: Refresh handles for Tarifs, Dates de livraison, Équipe

**Files:**
- Modify: `src/components/PricingTiersView.tsx` (`loadTiers` ~119)
- Modify: `src/components/DeliveryDatesManager.tsx` (`load` ~25)
- Modify: `src/components/UserManagementView.tsx` (`loadUsers`, `loadCafes` ~105-144)
- Modify: `src/pages/AdminDashboard.tsx`: pass refs to the three views (~2274, 2277, 2283).
- Test: `src/test/view-refresh-handles.test.tsx`

**Interfaces:**
- Produces: `export type RefreshHandle = { refresh: () => Promise<boolean> }` in `src/lib/sectionRefresh.ts`.
- Each of the three components becomes `forwardRef<RefreshHandle, Props>` with `useImperativeHandle(ref, () => ({ refresh }))`. `refresh` runs its loader(s) in silent mode: no `loading` toggle and no own toast, returning `false` on error and keeping the data. Équipe runs `loadUsers` and `loadCafes` together.
- `DeliveryDatesManager.load` currently leaves `loading` true on error; leave the non-silent path unchanged.

- [ ] **Step 1: Write failing tests**, one per view. Mock supabase to return data, then make the second call fail.
  - **"refresh keeps an open dialog open":** open the view's add or edit dialog by clicking its existing button (for example `Nouveau palier` in PricingTiersView; check the real label), call `ref.current.refresh()` inside `act`, and the dialog title is still present.
  - **"refresh returns false on error and keeps rows":** after the failing refresh, the first row's text is still visible and `refresh()` resolved `false`.
  - **"refresh returns true on success."**
- [ ] **Step 2:** Run `npx vitest run src/test/view-refresh-handles.test.tsx`. Expected: FAIL, because the ref has no `refresh`.
- [ ] **Step 3:** Implement the three handles and pass `tiersRef`, `deliveryRef` and `teamRef` from AdminDashboard. These are the refs Task 2's `refreshSection` uses.
- [ ] **Step 4:** Run the same test, then `npx vitest run` and `npx tsc --noEmit -p tsconfig.app.json 2>&1 | grep -c "error TS"`. Expected: the tests pass, and the tsc count stays at 128.
- [ ] **Step 5: Check by hand in the browser preview.** Use launch config `pluralroaster-worktree` with its cwd pointed at `~/dev/pr-refresh`, wkff env, and the owner signed in.
  - At 375×812, visit each section and press ⟳: the icon spins, the list stays, and there's no jump to the top.
  - In Tarifs, open the add dialog, then press ⟳ in the header: the dialog stays open.
  - At desktop width, the bar shows `Actualiser · il y a …` after a refresh.
  - Take a screenshot as proof.
- [ ] **Step 6:** Commit with the message `feat(admin): refresh handles for Tarifs, Dates de livraison and Équipe`.

### Task 4: Release (⛔ OWNER OK)

- [ ] **Step 1:** Final whole-branch review (most capable model).
- [ ] **Step 2: ⛔ Owner OK.** Fast-forward `main`, push, and deploy with the Vercel recipe: `git archive`, copy `.vercel/project.json`, `vercel --prod --skip-domain --yes`, `inspect`, `promote`.
- [ ] **Step 3:** Crawl the pluralpro.fr chunks: `Échec de l'actualisation` must be present, `wkffugaijomivqahnxom` present, and `rxuspzkpdbvydsxjsvul` absent.
