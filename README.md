# The Breakroom: QR ordering


**Current setup (Dec 2026): one screen, /owner.** Brabim or Sushant take every order at the counter: pick items from the menu, type the customer's name, then mark it Paid QR, Paid cash, or save it to pay later (it shows under Open bills, grouped by name). Each order records who entered it and who marked it paid. The customer menu and kitchen screens were removed; their old links open /owner. The notes below describe the earlier three-screen version.

Three screens. Customers scan the cafe QR code, enter their name, order from their phone, and can call staff, ask for water or request the bill. The kitchen sees orders live (new, cooking, ready, served) plus staff and water requests, with a beep. The owner sees sales and bill requests, marks bills paid by customer name, edits the menu and prices, and prints the QR code.

The menu comes from the chalkboard and lives in `breakroom-menu.json`. A few items whose prices were unreadable start hidden: set their price in the owner screen and tick "On menu".

## Run it

```
npm install
OWNER_PIN=4821 npm start
```

Or double-click `start.bat`: it opens the kitchen and owner pages in separate tabs. The plain address (http://localhost:3000) goes to the customer menu, so customers never see staff links.

| Screen | URL |
|---|---|
| Customer menu | /menu (opened by scanning the QR code; asks the customer name first) |
| Kitchen | /kitchen (kitchen PIN, tap "Enable sound" once) |
| Owner | /owner (PIN needed) |

## Phones on the same Wi-Fi

Find your laptop's IP (`ipconfig`), then open http://YOUR-IP:3000 on phones. QR codes (Owner → QR codes → Print) automatically point to this PC's Wi-Fi address. If that address changes, reprint them, or set `PUBLIC_URL` to a fixed address.

## Put it online (Cloudflare Tunnel)

```
cloudflared tunnel --url http://localhost:3000
```
Or route a hostname such as order.kagajapatra.com to port 3000 in your existing tunnel, then start with `PUBLIC_URL=https://order.kagajapatra.com`.

## Notes
- All records are kept in `records.xlsx` in this folder (orders, items sold, expenses, daily and monthly summary), updated a few seconds after each change. If it is open in Excel the update waits until you close it. Owner → Export to Excel downloads the same file any time.
- Data is saved in `data.json`. Delete it to reset to the Breakroom menu.
- The kitchen page needs the kitchen PIN (default 2580, set KITCHEN_PIN or edit start.bat). The owner PIN also opens it.
- Windows PowerShell: `$env:OWNER_PIN="4821"; npm start`

## Online on Render (free)

1. Make a free Neon database (neon.tech) and copy its connection string (`postgresql://...`).
2. On render.com: New > Blueprint, pick this repository. Fill in `DATABASE_URL` (the Neon string), `OWNER_PIN` and `KITCHEN_PIN`.
3. The app gets a fixed address like `https://breakroom.onrender.com`. QR codes on the Owner page use it automatically, so print them from the online Owner page.
4. Free Render sleeps after 15 idle minutes. The app keeps itself awake by visiting its own `/healthz` every 10 minutes (uses `RENDER_EXTERNAL_URL`, which Render sets).
5. Records: use Owner > Export to Excel (the records.xlsx file on Render is temporary).
