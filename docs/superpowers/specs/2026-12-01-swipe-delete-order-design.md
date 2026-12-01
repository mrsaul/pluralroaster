# Swipe to delete an order on mobile: short design

Date: 2026-12-01
Status: draft, awaiting owner approval
Size: small change

## Why

On a phone, the admin can't delete an order. The bin icon exists only in the
desktop orders table. The owner wants to swipe an order and delete it for good,
and it has to be very comfortable on a phone.

## Goals

- Commandes (cards shown below the `lg` width): swipe a card left, tap
  "Supprimer", then confirm.
- Opened order: a "Supprimer la commande" button at the bottom, so deleting
  doesn't depend on discovering the swipe.
- Deleting is all-or-nothing on phone and desktop.

## Non-goals

- Deleting or cancelling anything in Sellsy.
- Undo, archive, deleting several orders at once, or a swipe-right action.
- Changing who can delete (admins only), which orders can be deleted (any
  status), or the stock rules.
- Swiping on the Torréfaction, Conditionnement or client screens.

## Anti-goals

- An order deleted by a swipe alone, without a confirmation.
- A swipe or a page scroll that opens the order by accident.
- The swipe getting in the way of scrolling, or of the "Valider" button.
- An order left without its items after a failed delete.

## Approaches

1. **Swipe left, tap "Supprimer", confirm in a bottom sheet (chosen by the
   owner).** Same gesture as the cart, with large buttons. Nothing is deleted
   until it is confirmed. The cost is one extra tap.
2. **A long swipe deletes, with a 5-second undo.** Faster, but a stray swipe
   while scrolling could delete a real order, and it can't be recovered after
   5 seconds.
3. **A bin icon on every card.** Always visible, but it clutters the list, sits
   close to "Valider", and isn't the swipe the owner asked for.

## Behaviour

### Swipe

- Swiping left reveals a red "Supprimer" area (bin icon and label) at least
  88 px wide and as tall as the card. Past 60 px the card stays open; under
  that it springs back.
- Only one card is open at a time. Tapping the open card or scrolling the list
  closes it. The tap that closes a card doesn't open the order.
- Movement that is mostly vertical scrolls the page (`touch-action: pan-y`).
  A swipe never opens the order, including when the finger lifts.
- Swiping right does nothing. "Valider" keeps working as it does today.
- While a card is closed, its "Supprimer" button can't be reached by keyboard
  or screen reader. The button in the opened order is the accessible route.

### Confirmation

On phones this is a bottom sheet. Wider screens keep the current dialog. Both
show the same information:

```
Supprimer la commande ?
#A1B2C3D4 · Café X · €340.00
Cette action est irréversible.
⚠ Sa facture reste dans Sellsy.        (only if the order has an invoice)
[ Supprimer ]
[ Annuler   ]
```

- On phones, both buttons are full width, at least 48 px tall, and clear of the
  home bar at the bottom of the screen.
- The ⚠ line shows when `orders.sellsy_invoice_id` is set. The orders list
  query must load that column, which it doesn't today. Don't use
  `orders.sellsy_id`, which is empty on every order.
- While deleting, both buttons are disabled, the first one reads "Suppression…",
  and the sheet can't be closed.
- **Success:** the order disappears from the list, the opened order closes if it
  was open, and a toast says "Commande supprimée".
- **Failure:** the order stays in the list with its items, the confirmation
  stays open so the admin can retry, and the existing error toast appears.
- **No row deleted:** if the delete returns no row (already gone, or not
  allowed), that counts as a failure, not a success.

### Deleting, on phone and desktop

Today's code makes six separate requests, ignores the errors from the first
five, and removes the items before the order. Replace them with **one** delete
of the `orders` row that returns its id. Production foreign keys already handle
the rest, in the same transaction:

| Table | On delete |
|---|---|
| `order_items`, `order_status_history` | deleted with the order |
| `roasted_stock_history`, `shopify_orders`, `orders.reordered_from` | kept, link cleared |

- This doesn't change how stock works. The existing BEFORE DELETE trigger gives
  coffee back for a bagged order that isn't delivered, and never for a
  delivered one. It reads `roasted_stock_history`, so the app must no longer
  try to delete those rows first.
- No migration is needed.
- After a successful delete, refresh the stock and roasting data, because a
  restored order changes both.

## Testing

- **Component tests:** swipe open and spring back; vertical movement doesn't
  open the card; a swipe or the tap that closes a card doesn't open the order;
  only one card open at a time; "Valider" still works; the ⚠ line appears only
  with an invoice; the sheet can't be closed while deleting.
- **Delete tests:** one request, on `orders` only. An error or zero deleted rows
  keeps the order in the list and shows the error.
- **SQL test** in a transaction that is rolled back: deleting a bagged order
  restores its stock once; deleting a delivered one restores nothing; items and
  status history are gone; stock history is kept.
- **By hand:** at 375 px wide, with touch, using test data. Never delete a real
  order to test.

## Release

Frontend only. Pushing and deploying need the owner's OK.

## Left to the builder

- File and component names. Reuse the cart's swipe feel, but don't change
  `SwipeableCartRow`.
- Animation details, using the app's existing colours and spacing.
