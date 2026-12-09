# Cotton Gin Order Split

A buying tool for The Cotton Gin. Open a vendor's **Restocking List** PDF from the inventory system and it becomes a
store-by-store order split: stock, last sale and the order line for every item, for Corolla, Nags Head, Lighthouse,
Duck and Sanctuary Vineyards. Export the finished order as a PDF (or Excel) with only the lines being ordered, or print a paper worksheet
(More → Paper worksheet) with every item and empty boxes to write quantities in by hand.

## Works with no signal

Everything runs on the device: reading the PDF, the split, saving and exporting. Nothing is uploaded.

Install it once while online, then use the installed app:

- **iPad:** open the site in Safari, tap Share → Add to Home Screen.
- **MacBook:** open the site in Chrome and use the Install button on the start screen (or Install in Chrome's menu).

Use one browser per device. Each browser keeps its own saved splits, so a split saved in Chrome does not appear in
Safari. If the app is opened in Safari on a Mac, the start screen says so and points back to Chrome.

Splits save automatically inside the installed app on that device. **Close**, at the top left of a split, returns to
the start screen. Use **More → Save draft file** to keep a copy
of one split or AirDrop it to another buyer.

## Order files folder (MacBook, Chrome)

A browser download can never replace a file, so exporting twice leaves two copies in Downloads. In Chrome on a MacBook
the first export asks where order files should go. Once a folder is chosen (More → Order files folder changes it),
Export PDF and Excel save there, and exporting the same order again on the same day replaces that day's file. A file
from an earlier day is kept and the new one is named "… revised <date>". On an iPad the share sheet is used as before;
saving to the same place in Files offers Replace.

### An order for a new vendor

On the start screen, **Vendor not in Counterpoint yet? Start a new vendor order** opens an order with no inventory
report. Type the vendor's name; the vendor number shows as **NEW** until Counterpoint assigns one. The order starts with
10 blank lines for new items (item number **NEW**, description, vendor item, retail, cost, a quantity per store), and
**Add another item** adds more. There is no report behind the order, so the grid has no on-hand, sales or first-sold
columns: each item is one row of boxes with its note underneath. Lines left blank are not exported. Vendor details typed for a new vendor are kept with
that order only. Export warns when an ordered new item has no description or cost, and when a new vendor has no address,
phone or e-mail filled in, because whoever sets the vendor up in Counterpoint needs them.

### A folder for each show

With an order files folder in use, **Export PDF** and **Excel** ask where to save: the main folder, or a show's folder
inside it. The list shows the folders that are in the order files folder, whether they were made here with **New show
folder…** or in Finder. The folder picked last stays selected for new orders until another show or the main folder is
picked. An order that has been exported before goes back to its own folder, so a later edit lands beside the original.

## Backup

Saved splits live only on the device they were written on. A backup file holds every split and vendor setting on
that device. To restore, choose **Open a draft or backup file**; splits on the device that are newer than the backup
are kept.

The backup box on the start screen is a single line while everything is backed up; **Details** opens it. It opens by
itself and turns amber when something needs a click.

- **MacBook (Chrome): automatic.** On the start screen choose **Turn on automatic backup** once and pick a folder
  (one inside iCloud Drive or Documents). After that the app rewrites a backup file in that folder a couple of seconds
  after every save, with no clicks. It keeps one file per day, named `Order Split backup <date> <device code>.json`,
  and removes its own files beyond the newest 14. If the app can no longer write to the folder, the start screen turns
  amber and the sheet's saved line says the backup needs attention.
- **iPad: one tap.** Safari on iPad cannot write to a folder by itself. **Back up now** on the start screen (or More →
  Back up all splits) opens the share sheet; save the file to Files or iCloud Drive. The start screen says how many
  splits have changed since the last backup.

## Ship-to and new items

Ship-to is chosen by street address and prints as "The Cotton Gin" over that address, with no store initial or store
name. **Add item** starts a new line with NEW as its item number.

## Moving between boxes

In an order box, the arrow keys move to the box beside, above or below, the way a spreadsheet does. Return moves
down and Shift+Return moves up. In a note, retail or cost box, the Up and Down arrows move to the same box on the next
item. Tab steps through every box in order.

## Retail price

The Retail box on each item can be changed when a cost increase calls for a new retail. A changed price shows in
yellow, replaces the report's price on the exports, and is listed under "Retail price changes" at the end of the order
PDF and the Excel export so it can be updated in Counterpoint.

## Vendor details and buying rules

**Vendor details & buying rules** (order details bar, or the More menu) holds the vendor's address, phone, fax, e-mail
and rep, plus a case pack and an order minimum. They are remembered on the device for that vendor, saved with the
split, and printed on the order PDF, the Excel export and the paper worksheet.

- **Case pack:** a line's Qty shows a green check when it is a full multiple of the pack and a red X when it is not. One item can have its own pack: use the Pack picker at the right end of its Order row.
- **Order minimum:** the totals bar shows whether the order has reached it.
- Exporting an order with off-pack lines or under the minimum asks first.
- With a case pack and **Suggest quantities** on, once all but one of Corolla, Nags Head, Lighthouse and Duck have a
  number (type 0 for a store that gets none), the last empty box shows the two amounts that fill the case, such as
  "2 or 8" for a pack of 6. Sanctuary is taken as none unless a number is typed there.
- **Suggest quantities** (toolbar) shows a grey suggested number in each empty order box, and **Use** in the Qty box
  fills the line. The link beside the checkbox sets the rule, which is kept on the device: which sales to go by (the
  higher of this year and last year, last year, this year so far, or the average), what percent of it to order (80 for
  a slow year), whether to take off stock on hand and on order, and whether to round a line to a full case.

Before a trip, make sure the report PDFs are stored on the device (in Files, set iCloud Drive folders to Keep Downloaded).

## Updating

Every release must change two version strings together: `VERSION` at the top of `app.js` and `CACHE` at the top of `sw.js`.
Installed copies only notice an update when `sw.js` changes, so a push that leaves `CACHE` alone never reaches them.

When a new version is published, the app shows "New version ready: reload" the next time it opens online.
