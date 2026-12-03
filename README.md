# Uncanned Stock

Stock tracking for Uncanned's 250 ml cans (Mango Blaze, Orange Swirl, Ginger Lemon), counted in individual cans.

**Stock = cans received in batches − cans shipped out + cans returned**

## Run it

Needs Node.js 22.13 or newer. There are no native modules: the database is Node's built-in SQLite.

```bash
npm install
npm start            # http://localhost:3410
npm test             # API tests (33)
```

On the first visit the app asks you to create the admin account (name + PIN). Then go to **Settings → People** to add the warehouse staff with their own PINs. To log in, staff tap their name and type their PIN. Sessions last 120 days, so it's a one-time step on each phone.

### Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3410` | Port to listen on |
| `DATA_DIR` | `./data` | Where `inventory.db` and `backups/` live. **This must be on permanent storage.** |
| `COOKIE_SECURE` | — | Set to `1` to force secure cookies. Not needed behind a proxy that sends `X-Forwarded-Proto: https`. |

## Putting it online

Everyone must reach **the same server** to see the same numbers. Either:

- **This PC + Cloudflare Tunnel** (as with the other Uncanned tools): run `npm start` and point a hostname such as `stock.uncanned.in` at `http://localhost:3410`.
- **Railway**: deploy this folder, add a **volume** and set `DATA_DIR` to the volume's mount path. Without a volume, every redeploy wipes the data.

## Backups

- The server copies the database every day to `DATA_DIR/backups/` and keeps the last 30 days.
- The admin can download a full copy anytime from **Settings → Data**.
- To restore: stop the app, replace `DATA_DIR/inventory.db` with a backup file, then start the app again.

## Keeping the data in git

The database itself is never committed: it holds login PINs in hashed form, and a short PIN can be guessed from its hash. Instead, the stock data is exported to a readable file:

```bash
npm run export-data      # writes seed/data.json: batches, shipments, returns, counts, PR items, change log
git add seed/data.json && git commit -m "Data snapshot" && git push
```

The file contains no users, PINs or logins; each entry records who entered it by name only.

To load it into a **new** install (e.g. after deploying): open the app, create the admin, then run `npm run import-data`, with `DATA_DIR` set to that server's data folder. Entries are linked to people with the same name, otherwise to the admin. The import refuses to run on a database that already has entries, so nothing gets doubled.

The snapshot is only as fresh as the last export, so the daily backups still matter.

## First-day setup tips

- **Existing stock**: enter what's already in the warehouse as a batch (one per real batch if you know them, otherwise one batch named `OPENING`).
- **Low-stock levels, near-expiry warning days, the "this is a lot, are you sure?" limits and the staff edit window** are all in Settings.

## How the rules work

- **Shipments** can be entered as loose cans or as 3/6/12/24-packs. A pack is either one flavour or assorted; for an assorted pack she enters what's inside one pack and the app multiplies. The cans in an assorted pack must add up to the pack size.
- **Going below zero**: staff are blocked. The admin sees a warning and can save anyway, for example to fix earlier data.
- **Large quantities** (over the limits in Settings) and **repeated batch numbers** ask for confirmation.
- **Edits and deletes**: the admin can change any entry. Staff can change their own entries for 48 hours (adjustable). Every add, edit and delete is logged with who, when and what changed (the entry's "Change record" and **Change log**). Deleted entries are hidden but never erased; the admin can see them in History with "Show deleted".
- **Stock count**: she enters the physical count, and the app saves it next to what the app thought it should be and shows the difference. It doesn't change stock. If cans really are missing, record a "Damaged / expired / write-off" shipment.
- **Batch "left" numbers are estimates.** Shipments don't record a batch, so the app assumes the earliest-expiring batch goes out first. Near-expiry warnings only show for batches with cans estimated left.
- **Exports** are CSV files that open in Excel: History (with the current filters), Monthly summary, Batches, Stock counts and Change log.

## PR items (UNcubes, tote bags, keychains…)

A second, separate stock book in pieces, opened with the **Cans | PR items** switch at the top of the home screen. Each phone remembers the last choice.

- **Adding items**: anyone, including warehouse staff, can add an item from **Items → + Add a new item**, entering how many they have right now. In **Add stock**, "＋ Add a new item…" at the bottom of the item list adds one without leaving the form. Names that differ only by plural, spaces or capitals ("Tote bag" / "tote-bags") are refused, so the list doesn't fill with duplicates.
- **Only the admin** can rename an item, set its low-stock level or switch it off. Switched-off items stay in history and reports but can't be used in new entries.
- **Entries**: Add stock (with supplier and invoice), Send out (purpose, party, several items per entry, e.g. a whole influencer kit), Return, and Count stock. The rules are the same as for cans: staff can't go below zero, big entries (over 200 pieces, adjustable in Settings) ask first, every save is confirmed, and every change goes in the change log.
- **Purposes** are grouped into PR & marketing / Trade & customers / Internal & other, so you can see how much goes to marketing. Edit the list in `src/config.js` (`MERCH_PURPOSE_GROUPS`).
- **Exports**: history (one row per item, easy to pivot in Excel), current stock, monthly summary (with out-by-purpose columns) and counts.

## Code map

```
server.js          app setup, security headers, start-up
src/config.js      flavours, channels, pack sizes, default settings
src/db.js          SQLite schema and settings storage
src/stock.js       stock maths, batch estimate, monthly summary, input validation
src/routes.js      the JSON API, safety checks, audit log, CSV exports
src/auth.js        PIN login (scrypt hashes), sessions, lock-out after 5 wrong PINs
src/merch.js       PR items: item list, entries, counts, summary, exports
src/backup.js      daily database copy
public/            the app (plain HTML/CSS/JS, no build step)
test/              API tests (cans + PR items)
```
