# Sellsy invoice "Objet du document": short design

Date: 2026-12-03
Status: approved by the owner on 2026-12-03
Size: small change

## Why

When the admin approves an order, or sends it from Facturation, the Sellsy
draft invoice gets the "Objet du document" `Commande #C673B6A5`. The owner wants
that line to tell the client:

- the day they placed the order;
- the order number in the app;
- that this invoice matches the order they placed in the PluralPro app.

## Goals

The subject sent to Sellsy becomes:

```
Commande du 1 décembre 2026 · N° #C673B6A5
Passée sur l'app PluralPro — cette facture correspond à votre commande.
```

- The date is when the order was placed (`orders.created_at`), shown in French
  and in Paris time.
- The number is the first 8 characters of the order id, uppercased, the same as
  today.
- If Sellsy doesn't keep the line break (checked on one SAUL TEST draft), use
  one line instead:
  `Commande du 1 décembre 2026 · N° #C673B6A5 — passée sur l'app PluralPro`.

## Non-goals

- Changing drafts that are already in Sellsy.
- Changing the invoice note, the invoice lines, or the emails.

## Anti-goals

- A wrong date: UTC instead of Paris time, or the delivery date instead of the
  order date.
- Breaking invoice creation. Sellsy must still accept the subject.

## Approaches

The only sensible way is to change the text that both buttons already send,
built in one place: `invokeSellsyCreateOrder` in `AdminDashboard.tsx`. Building
the text in the `sellsy-sync` server function instead would need a server
release for a wording change.

## Release

Screens only. One draft invoice for SAUL TEST is used to check the line break;
the owner deletes it in Sellsy afterwards. Deploying needs the owner's OK.
