# "Actualiser" in every admin section: short design

Date: 2026-12-03
Status: draft, awaiting owner approval
Size: small change

## Why

When the roaster or the packaging assistant changes something, the admin
screens don't show it until the app is reloaded. Only Commandes has an
"Actualiser" button. The owner wants that button in every section, so they can
reload what's on screen and see what their team changed.

## Goals

- **Where:** one "Actualiser" button per admin section, in the same place
  everywhere.
  - **Phone:** in the sticky header, where the Commandes button is now. The ＋
    stays in Commandes.
  - **Computer:** next to the section title, labelled
    `⟳ Actualiser · il y a X min`, like Commandes today.
- **What it reloads:** exactly the data that section shows.
- **While loading:** the icon spins and the button is disabled. On failure,
  show the toast `Échec de l'actualisation`, and keep the data that was already
  on screen.

## Non-goals

- Fetching invoice status from Sellsy. Facturation reloads only PluralPro's own
  data.
- Live updates without a button, and pull-to-refresh. Both are possible later.
- The Cuisine space and the separate Roaster and Packaging staff screens.
  *(My call: the owner asked about admin sections. It's easy to add later.)*

## Anti-goals

- A refresh that wipes out something being typed or edited: an open dialog, a
  half-filled form, the open order panel, the swipe-open card, a search, or a
  filter.
- The page jumping back to the top, or the section changing.
- Two buttons in one section. Commandes keeps its single button.

## Approaches

1. **One "Actualiser" button in every section header (chosen by the owner).**
   Predictable and the same everywhere, and nothing moves unless asked.
2. **Live updates with no button.** Lists shift while you read, and it only
   covers orders.
3. **Pull down to refresh on phones.** Hidden until you know about it, and does
   nothing on a computer.

## What each section reloads

| Section | Reloads |
|---|---|
| Commandes, Torréfaction, Conditionnement, Facturation, Chiffre d'affaires | orders (`loadOrders`) and clients (`loadClients`), because the order badges and the Facturation client data come from clients |
| Clients | clients (`loadClients`) |
| Produits | products (`loadProducts`) |
| Stock | react-query keys `["stock"]`, `["roasting-inputs"]`, `["roasting-lines"]`, `["stock-history"]` (prefix) |
| Tarifs | `PricingTiersView`'s `loadTiers` |
| Dates de livraison | `DeliveryDatesManager`'s `load` |
| Équipe | `UserManagementView`'s `loadUsers` and `loadCafes` |
| Profil | **no button** *(my call: only the owner's own settings, which the team doesn't change, and a reload could overwrite a half-typed edit)* |

- **How the self-loading sections reload:** each of those three components gets
  an optional `refreshToken: number` prop, and its existing loader runs again
  when the number changes. Don't remount the components, because that would
  close their open dialogs.
- **Freshness label:** "il y a X min" comes from the time of the section's
  last successful reload. The existing `dataLastUpdated` covers the order-based
  sections.

## Testing

- Each button calls the right loaders.
- A failing reload shows the toast and keeps the data on screen.
- The button is disabled while loading.
- On a phone: the button is in the header of every section except Profil, and
  Commandes still has exactly one.
- An open dialog in Tarifs, Dates de livraison or Équipe stays open through a
  refresh.

## Release

Screens only, no database change. Pushing and deploying need the owner's OK.

## Left to the builder

- The shared button component and its exact markup, reusing the current
  Commandes button.
