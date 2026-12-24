# hmp-inventory (stand-in for fh-inventory)

Foundations' `hmp-banking`, `hmp-shops`, `hmp-business`, `hmp-interact` and `hmp-characters` ask a resource named `hmp-inventory`
for items and money. This folder keeps that name and answers with `fh-inventory`, so there is **one** bag and none of those
resources has to be edited.

## Install

1. Stop the server and back up `resources/` and the database.
2. Move Foundations' own `resources/hmp-inventory` folder out of `resources/`.
3. Copy this folder to `resources/hmp-inventory`, next to `fh-inventory`.
4. Start the server.

Do it before players own things: what Foundations' `hmp-inventory` saved in MySQL (items and carried Galleons) is not copied.
Bank accounts are not touched: they belong to `hmp-banking`.

Do not run both. Two inventories would each save and restore the same Galleons.

After a Foundations update, put this folder back in place of the new `hmp-inventory`. It answers as version 0.13.0; for a later
Foundations, change `version` in `package.json` to the one the other resources ask for.

## What it does

| Foundations | In the bag |
| --- | --- |
| bank withdrawal | Galleons are added |
| bank deposit | Galleons are taken |
| purchase in a shop | Galleons are taken, the item is added |
| sale to a shop | the item is taken, Galleons are added |

If a step is refused (not enough money, too heavy), Foundations puts everything back. The account balance stays at the bank: only
cash is in the bag.

`items.register(def)` passes items on to `fh-inventory`. Not provided: `containers`, `transfers`, `ui`, and items that rename a
game item (`nativeId`).
