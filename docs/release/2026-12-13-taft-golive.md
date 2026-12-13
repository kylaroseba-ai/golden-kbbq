# Taft go-live release — Sunday, Dec 13, 2026 (8 PM onward)

Live system: Supabase **PROD** `uhtakdvizeoquyvovusn` (Pro plan) · website on Cloudflare Pages, branch `main` → **goldenkoreanbbq.com**.
Code to release: branch `feat/taft-golive` (tested on TEST: 116 automated tests, TEST site at the same commit).

**Rule for tonight:** each step starts only after Kyla's OK for that step. Nothing on PROD is changed before that.
After every database step the Supabase CLI is linked back to TEST.

| # | Step | What it changes | Who | How it's checked |
|---|---|---|---|---|
| 0 | **Read PROD** (no changes) | nothing — reads which migrations, branches, people, devices, Edge Functions and nightly jobs PROD has | Claude | a short report: what's there, what's missing |
| 1 | **Domain** | Cloudflare Pages → golden-kbbq → Custom domains → add `goldenkoreanbbq.com` (and `www`). DNS can take up to an hour, so it goes first. | Kyla (Cloudflare dashboard), Claude guides | the domain shows "Active" |
| 2 | **Backup** | a full copy of PROD's database saved on this laptop (not in git), on top of Supabase Pro's daily backup | Claude | file size and table count |
| 3 | **Database update** | PROD gets migrations 0107 → 0181 (everything built since the last release: Bridge, breaks, split bill, take-out, payroll, dashboard…) and the nightly jobs (booking alerts, expiry digest, 4:10 AM forgotten time-outs) | Claude | `migration list` shows 0181 on PROD; a check query on the new functions |
| 4 | **Taft setup** | branch details, tables, inventory items, recipes, menu and prices, discounts (Senior/PWD ₱463.58), suppliers (PJC), staff names (Robinson Perez, Loubert Buensalido), drinks to Dispatch, Enoki as meat | Claude (`taft_setup.sql`, made from the Dec 12 workbook) | item, menu, table and staff counts |
| 5 | **Opening stock** | the Dec 12 CLOSING count, dated Dec 12, exactly as in the list Kyla approved | Claude (`taft_opening_stock.sql`) | Live stock spot check: pork belly 8.62 kg, beef shortplate 620 g, Samgyupsal 7.20 kg |
| 6 | **Settings** | Taft: time-clock start **Dec 14**, ignore numbers **1, 2, 13**, ZKTeco numbers (4 Jessie, 5 Annalyn, 7 Robinson, 8 Mary Rose, 9 Jenny, 10 Norjay, 16 Loubert); 10-min timer grace; store copy on; SMS off; reservation fee ₱1,000 for 10+ kept. Candon online booking stays off. | Claude | Setup screens show them |
| 7 | **Edge Functions** | deploy `invite-user`, `register-device`, `send-messages`, `push-fanout`, `public-booking` to PROD; run the message cron. **Secrets** (email, Turnstile, push keys) are entered by Kyla in the Supabase dashboard — Claude never sees them. | Claude deploys · Kyla enters secrets | function list; a test invite email arrives |
| 8 | **Website release** | pull request `feat/taft-golive` → `main`, merged after Kyla's OK; Cloudflare builds the live site | Claude opens the PR · Kyla OKs the merge | goldenkoreanbbq.com shows the new version label (no "TEST") |
| 9 | **People** | invite **Zion** (zmdvillanueva@gmail.com) as manager + admin; check JD's and Kyla's logins; staff PINs are set in Setup → People (tonight or Monday 9:00) | Kyla / JD in the app | Zion's invite sent; JD signs in |
| 10 | **Schedule** | import Dec 14–20 from the schedule Excel (ELBE → Loubert; Raden and JD/Zion skipped) | Kyla in the app (or Claude guides) | Team → Weekly schedule shows the week |
| 11 | **Final check** (no sales) | sign in on goldenkoreanbbq.com; floor shows Taft's 20 tables; menu prices and discounts; Live stock; Day sheet and reports open; booking page loads | Claude + Kyla | all screens load without errors |

## Monday, Dec 14 at Taft (8:30–9:45)

1. Laptop: install the latest Bridge files from GitHub (Bridge 1.0.4), run the installer with the **live** Bridge key from Setup → Bridge (printing goes **on**). Revoke the TEST Bridge.
2. Test print and cash-drawer kick from the cashier iPad on goldenkoreanbbq.com.
3. Register devices (Setup → Devices): cashier iPad (Cashier), JD's tablet (Kitchen / Dispatch), each server's own phone (Server).
4. Staff PINs if not done Sunday; hand them out one by one.
5. Check the ZKTeco scans arrive (Setup → Bridge → Scans).

## If something goes wrong tonight

- A database step fails: stop, nothing else runs; PROD is restored from step 2's backup if needed.
- The website build fails: the live site keeps the previous build; fix and rebuild.
- Monday can still run on Loyverse for the morning while anything left is fixed.
