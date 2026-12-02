# Swipe to Delete an Order Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a phone, an admin can swipe an order card in Commandes (or open the order), tap "Supprimer", confirm, and the order is deleted in one all-or-nothing step.

**Architecture:**
- **Delete:** a single `orders` delete with `.select("id")`. Production foreign keys do the cleanup and the existing stock trigger runs as before.
- **Swipe:** a new `SwipeableOrderCard` wraps the existing card markup.
- **Confirmation:** a new `OrderDeleteConfirm` shows a bottom sheet on phones and the dialog elsewhere. `AdminDashboard` owns which order is open.

**Tech Stack:** React 18, TypeScript, Tailwind, shadcn (Sheet, AlertDialog), @tanstack/react-query, Supabase JS, vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-01-swipe-delete-order-design.md`

## Global Constraints

- **Who and what can be deleted:** admins only (RLS policy "Admins can delete all orders"), orders of any status. Stock rules unchanged. No migration.
- **Sellsy:** never touched.
- **Confirmation copy (verbatim):**
  - Title: `Supprimer la commande ?`
  - Detail line: `#{ID8} · {client_name ?? "ce client"} · €{total_price.toFixed(2)}`, where `{ID8}` is the first 8 characters of the id, uppercased.
  - Irreversible line: `Cette action est irréversible.`
  - Invoice line, only when `sellsy_invoice_id` is set: `⚠ Sa facture reste dans Sellsy.`
  - Buttons: `Supprimer` (`Suppression…` while deleting) and `Annuler`.
- **Swipe copy and labels:**
  - Revealed action: `Supprimer`, with a Trash2 icon.
  - Button in the opened order: `Supprimer la commande`.
  - Success toast: `Commande supprimée`.
  - Error toast title: `Échec de la suppression` (existing).
- **Swipe numbers:** the action is at least 88 px wide (`ACTION_WIDTH = 88`). The card stays open when dragged more than 60 px (`OPEN_THRESHOLD = 60`). Swiping left only.
- **Phone confirmation buttons:** full width, `min-h-12` (48 px), and clear of the home bar with `pb-[calc(1rem+env(safe-area-inset-bottom))]`.
- **Testing:** never delete a real order. SQL checks run in `BEGIN … ROLLBACK` only.

## Review Focus

1. **A delete that removes 0 rows** (already gone, or RLS denied) must keep the order in the list and show the error toast. Test in Task 1.
2. **A touch that is mostly vertical** must not move the card, and must not stop the page from scrolling. Test in Task 2, plus `touch-action: pan-y` on the card.
3. **The tap that ends a swipe, or the tap that closes an open card,** must not open the order. Test in Task 2.
4. **The confirmation can't be closed, and Supprimer can't be tapped twice, while a delete is running.** Test in Task 3.
5. **Deleting the order that is currently open** must close it. Wiring in Task 3, with a test.

---

### Task 1: All-or-nothing delete

**Files:**
- Create: `src/services/orders.ts`
- Modify: `src/pages/AdminDashboard.tsx`:
  - the `AdminOrder` type (~line 136): add `sellsy_invoice_id: string | null`;
  - `loadOrders` select (~line 469) and its mapper: load `sellsy_invoice_id`;
  - `deleteOrder` (~lines 1027-1052): replace the six requests.
- Test: `src/test/order-delete.test.ts`
- Test: `supabase/tests/order_delete_cascade.test.sql`

**Interfaces:**
- Produces: `deleteOrderById(id: string): Promise<void>` in `src/services/orders.ts`. It runs `supabase.from("orders").delete().eq("id", id).select("id")`. It throws the Supabase error if there is one. If no row came back, it throws `new Error("Commande introuvable ou suppression non autorisée")`.
- Produces: `AdminOrder.sellsy_invoice_id: string | null`.

- [ ] **Step 1: Write failing tests in `src/test/order-delete.test.ts`.** Mock `@/integrations/supabase/client` the way `src/test/mandate-service.test.ts` does.
  - `"deletes only the orders row, once"`: `from` is called once, with `"orders"`. `eq` gets `("id", "o1")`. `select` gets `"id"`.
  - `"throws when no row was deleted"`: data `[]` rejects with `/introuvable/`.
  - `"throws the supabase error"`: error `{ message: "denied" }` rejects with `"denied"`.
- [ ] **Step 2:** Run `npx vitest run src/test/order-delete.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `deleteOrderById`, then rewrite `deleteOrder` in AdminDashboard.**
  - `deleteOrder` calls `deleteOrderById(orderToDelete.id)`.
  - On success:
    - remove the order from `adminOrders`;
    - if `selectedOrder?.id` matches, set it to `null`;
    - invalidate the react-query keys `["stock"]`, `["roasting-inputs"]` and `["roasting-lines"]` (with `useQueryClient`);
    - show the toast `Commande supprimée`;
    - clear `orderToDelete`.
  - On failure: keep `orderToDelete` set and show the existing error toast.
  - Also add `sellsy_invoice_id` to the select and to the mapper.
- [ ] **Step 4:** Run `npx vitest run src/test/order-delete.test.ts`. Expected: 3 passed.
- [ ] **Step 5: Write the SQL check `supabase/tests/order_delete_cascade.test.sql`.** Inside `BEGIN … ROLLBACK`:
  1. Insert an order with one item, one `order_status_history` row and one `roasted_stock_history` row linked to it.
  2. `DELETE FROM public.orders WHERE id = …`.
  3. `RAISE EXCEPTION 'FAIL: …'` unless items and status history are gone, and the stock history row still exists with `order_id IS NULL`.
  4. End with `SELECT 'ALL ORDER DELETE TESTS PASSED'`.

  Stock restore on delete is already covered by `supabase/tests/stock_at_bagging.test.sql` (lines 279 and 350), so don't repeat it. Run the whole file through the Supabase MCP `execute_sql` on project `wkffugaijomivqahnxom`. It must end with ROLLBACK; never COMMIT. Expected last row: `ALL ORDER DELETE TESTS PASSED`.
- [ ] **Step 6:** Run `npx vitest run`. Expected: all pass (baseline 574 + 3).
- [ ] **Step 7:** Commit with the message `fix(orders): delete an order in one all-or-nothing request`.

### Task 2: Swipeable order card

**Files:**
- Create: `src/components/orders/SwipeableOrderCard.tsx`
- Test: `src/test/swipeable-order-card.test.tsx`

**Interfaces:**
- Produces: `SwipeableOrderCard(props: { open: boolean; onOpenChange: (open: boolean) => void; onOpenOrder: () => void; onDelete: () => void; children: React.ReactNode; className?: string })`.
  - It is controlled: the parent passes `open` so that only one card can be open at a time.
  - `children` is the existing card content.
  - `onOpenOrder` fires on a plain tap, but only when the card is closed and no drag happened.
  - `onDelete` fires when the revealed `Supprimer` button is tapped. The card closes too.
- Behaviour:
  - Touch handlers lock to a direction on the first move of 8 px or more. If |dy| ≥ |dx|, it's a vertical scroll: no translation, and the page scrolls.
  - The card translates between −`ACTION_WIDTH` and 0.
  - On release, it stays open past −60 px and springs back otherwise (200 ms ease).
  - The foreground has `style={{ touchAction: "pan-y" }}`.
  - The action button is `aria-hidden` and has `tabIndex={-1}` while `open` is false.
  - Once a touch has dragged, the click that follows is swallowed.
  - A tap on the card while it's open closes it (`onOpenChange(false)`) and does not call `onOpenOrder`.
- Export `ACTION_WIDTH = 88` and `OPEN_THRESHOLD = 60` from the component file.

- [ ] **Step 1: Write failing tests.** Use `fireEvent.touchStart` / `touchMove` / `touchEnd` with `touches: [{ clientX, clientY }]`.
  - `"swipe left past 60px asks to open"`: move from x 300 to x 220, then end. `onOpenChange` is called with `true`.
  - `"short swipe springs back"`: from 300 to 260 (−40). `onOpenChange` is never called with `true`.
  - `"vertical move does not open"`: from (300,100) to (290,200). `onOpenChange` is not called with `true`.
  - `"tap opens the order"`: a click with no touch movement calls `onOpenOrder` once.
  - `"click after a swipe does not open the order"`: swipe from 300 to 220, end, then click. `onOpenOrder` is not called.
  - `"tap on an open card closes it without opening the order"`: render with `open`, click. `onOpenChange(false)` is called and `onOpenOrder` is not.
  - `"Supprimer button deletes and closes"`: render with `open`, click `getByRole("button", { name: "Supprimer" })`. `onDelete` and `onOpenChange(false)` are both called.
  - `"closed card hides the action from assistive tech"`: render with `open={false}`. `queryByRole("button", { name: "Supprimer" })` is null.
  - `"children's own buttons still work"`: a child `<button>Valider</button>` with its own `onClick` that calls `e.stopPropagation()`. Clicking it fires its handler, and `onOpenOrder` is not called.
- [ ] **Step 2:** Run `npx vitest run src/test/swipeable-order-card.test.tsx`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement the component.** Reuse the look of the cart row's action area: `bg-brand-coral` with `text-brand-ink`, the Trash2 icon above the label `Supprimer`, and the card's own rounded corners clipped with `overflow-hidden rounded-xl`. Don't modify `SwipeableCartRow`.
- [ ] **Step 4:** Run the same command. Expected: 9 passed.
- [ ] **Step 5:** Commit with the message `feat(orders): swipeable order card with a revealed Supprimer action`.

### Task 3: Confirmation and wiring in Commandes

**Files:**
- Create: `src/components/orders/OrderDeleteConfirm.tsx`
- Modify: `src/pages/AdminDashboard.tsx`:
  - the mobile cards (~lines 1669-1730) are wrapped in `SwipeableOrderCard`;
  - add a `swipedOrderId` state;
  - add a `Supprimer la commande` button at the end of the mobile order Sheet (~line 2273 onward) and at the end of the desktop order Dialog;
  - replace the delete AlertDialog (~lines 3030-3050) with `OrderDeleteConfirm`.
- Test: `src/test/order-delete-confirm.test.tsx`

**Interfaces:**
- Consumes: from Task 1, `AdminOrder.sellsy_invoice_id` and the rewritten `deleteOrder()`. From Task 2, `SwipeableOrderCard`.
- Produces: `OrderDeleteConfirm(props: { order: { id: string; client_name: string | null; total_price: number; sellsy_invoice_id: string | null } | null; mobile: boolean; deleting: boolean; onCancel: () => void; onConfirm: () => void })`.
  - It is open when `order` is not null.
  - With `mobile`, it renders `<Sheet>` with `<SheetContent side="bottom">`, full-width `min-h-12` buttons and a safe-area bottom padding. Otherwise it renders the existing AlertDialog style.
  - While `deleting`, both buttons are disabled, the confirm label reads `Suppression…`, and `onOpenChange(false)` is ignored, so Escape, a tap outside, or a drag down can't close it.

- [ ] **Step 1: Write failing tests**, for both `mobile` true and false.
  - `"shows id, client and total"`: the text `#ABCDEF12 · Café X · €340.00` is present, for an order with id `abcdef12-…`, client `Café X` and total 340.
  - `"shows the Sellsy line only with an invoice"`: present with `sellsy_invoice_id: "123"`, absent with null.
  - `"confirm and cancel call back"`: the `Supprimer` button calls `onConfirm`, and `Annuler` calls `onCancel`.
  - `"locked while deleting"`: with `deleting`, the buttons are disabled, the text `Suppression…` shows, and pressing Escape doesn't call `onCancel`.
  - `"renders nothing without an order"`: `order={null}`, and `queryByText("Supprimer la commande ?")` is null.
- [ ] **Step 2:** Run `npx vitest run src/test/order-delete-confirm.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement `OrderDeleteConfirm`.**
- [ ] **Step 4: Wire it into AdminDashboard.**
  - Each mobile card goes inside `<SwipeableOrderCard open={swipedOrderId === order.id} onOpenChange={(o) => setSwipedOrderId(o ? order.id : null)} onOpenOrder={() => setSelectedOrder(order)} onDelete={() => setOrderToDelete(order)}>`.
  - Remove the card's own `onClick` that opened the order. The "Valider" button keeps its `e.stopPropagation()`.
  - Reset `swipedOrderId` to null when the list scrolls (`onScroll` on the list's scroll container, or a `scroll` listener on `window` while a card is open) and when the order filter or search changes.
  - Opened order, mobile Sheet and desktop Dialog: add an outline button `Supprimer la commande` (destructive text, Trash2 icon, full width on mobile) as the last element. It calls `setOrderToDelete(selectedOrder)`.
  - Replace the AlertDialog with `<OrderDeleteConfirm order={orderToDelete} mobile={isMobile} deleting={deletingOrder} onCancel={() => setOrderToDelete(null)} onConfirm={() => void deleteOrder()} />`.
- [ ] **Step 5: Add one wiring test in `src/test/order-delete-confirm.test.tsx`.** Test `deleteOrder`'s effect on `selectedOrder` through a small pure helper: export `afterOrderDeleted(orders, selectedId, deletedId): { orders, selectedId }` from `src/services/orders.ts` and use it in AdminDashboard. Test case: deleting the selected order returns `selectedId: null` and removes that order from the list. *(Review Focus 5.)*
- [ ] **Step 6:** Run `npx vitest run`. Expected: all pass. Then `npx tsc --noEmit -p tsconfig.app.json 2>&1 | grep -c "error TS"`. Expected: 128 (no new errors).
- [ ] **Step 7: Check it by hand in the browser preview.**
  - Use launch config `pluralroaster-worktree`, pointing its cwd to `~/dev/pr-swipe-delete`, with wkff env vars. Load the anon key with the MCP tool `get_publishable_keys`.
  - Set the viewport to 375×812 (mobile preset).
  - Swipe a card with `computer left_click_drag`: the red action shows. Tap the card to close it. Open the action, tap `Supprimer`: the bottom sheet shows. Press `Annuler`. **Do not confirm a delete on real data.**
  - Take a screenshot as proof.
- [ ] **Step 8:** Commit with the message `feat(orders): swipe to delete on mobile with a bottom-sheet confirmation`.

### Task 4: Release (⛔ OWNER OK before pushing)

- [ ] **Step 1:** Final whole-branch review (most capable model).
- [ ] **Step 2: ⛔ Owner OK.** Fast-forward `main`, push, and deploy with the Vercel recipe: `git archive`, copy `.vercel/project.json`, `vercel --prod --skip-domain --yes`, `vercel inspect`, `vercel promote`.
- [ ] **Step 3:** Crawl the pluralpro.fr chunks: `Sa facture reste dans Sellsy` must be present, `wkffugaijomivqahnxom` present, and `rxuspzkpdbvydsxjsvul` absent.
- [ ] **Step 4:** The owner tries it on their phone on a test order they create. Delete only that test order.
