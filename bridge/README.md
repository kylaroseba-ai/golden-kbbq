# GKB Bridge — step-by-step setup at Taft

The **GKB Bridge** is a small program on the Taft laptop. While the laptop is on, it:

- prints receipts, shift reports and handover slips on the **LogicOwl receipt printer** (192.168.1.102);
- opens the **cash drawer** only for **cash** payments, or for **Open drawer** (manager PIN + reason). Reprints never open it;
- reads fingerprint scans from the **ZKTeco** time clock (192.168.1.17) every minute;
- tells the app it's alive. If it stops, the app shows **"Printer offline"**.

Sales are always recorded in the system even if the Bridge or printer is down — receipts wait and print when it's back, and the BIR booklet is the backup.

Plan about **2 to 2½ hours**. At Taft, start around **8:00–8:30 AM** and be **out of the counter area by 10:30–10:45 AM** (Taft opens at 11:00).

---

## Before you leave home

Tick each one:

- [ ] **Router login** — the PLDT router's admin username and password (usually on a sticker under or behind the router; otherwise ask PLDT).
- [ ] **Laptop's Windows password** — and the account must be an **administrator** (it usually is the main account).
- [ ] **ZKTeco Comm Key** — the number set on the time clock. You type it **only into the installer on the laptop**. Never send it in chat, text or email.
- [ ] **₱1 coin** (plus a few coins for change) — for the cash drawer test.
- [ ] **Your phone**, signed in to the TEST site: `feat-taft-golive.golden-kbbq.pages.dev`.
- [ ] **The TEST login** "Manager Taft test" (`manager.taft.test@example.com`) — copy its password from `TEST_ACCOUNTS.local` on your Mac into your phone's notes. You'll use it on the laptop and the iPad.
- [ ] **The Bridge files** — the `GKB-Bridge.zip` on a **USB stick**, or download them on the laptop from GitHub (see *Getting the Bridge files from GitHub* below). Email won't work: Gmail blocks this zip.
- [ ] *(Optional)* an empty **USB stick** for the time-clock file test (step 9).
- [ ] Tell JD: **no test bills for the Taft branch on TEST tomorrow during opening hours.**

---

## Step 0 — Get the laptop ready (5 min)

1. Plug the laptop into its **charger**.
2. Click the **Wi-Fi icon** (bottom-right of the screen, next to the clock). Make sure it's connected to **PLDTHOMEFIBRwZu2t** — the same Wi-Fi the time clock uses.
3. Open **Google Chrome** (or Edge). Check the internet works (open any website).

---

## Step 1 — Router: keep the printer and time clock on fixed addresses (15–30 min)

**Why:** the Bridge looks for the printer at **192.168.1.102** and the time clock at **192.168.1.17**. After a power outage the router could give them different addresses, and printing/scans would stop. A *reservation* tells the router to always give them the same address.

**1a. Find the two MAC addresses** (a MAC address looks like `AA:BB:CC:11:22:33`):

- **Printer:** turn the printer **off**. Hold down the **FEED** button and turn it back **on**; let go after a second. It prints a **self-test page** — look for **MAC** (and **IP** should say 192.168.1.102). Keep the page.
- **Time clock:** on the ZKTeco press **M/OK** → (admin fingerprint: Paulo or Love) → **Comm.** → **Wireless Network** → choose **PLDTHOMEFIBRwZu2t** → **Details** (or **System Info → Device Info**). Note the **MAC**. If you can't find it there, skip it — you'll see it in the router's list in step 1b.

**1b. Open the router page:**

1. In Chrome, type **`192.168.1.1`** in the address bar and press **Enter**.
2. Sign in with the **router login**.
3. Find the list of connected devices. It's usually under one of: **Status → LAN** / **DHCP Clients** / **Connected Devices** / **Device List** / **Network → LAN**.
4. Find the rows with **192.168.1.102** (printer) and **192.168.1.17** (time clock). Check their MAC addresses match what you noted (or note them here).

**1c. Add the reservations:**

1. Go to the DHCP settings. Look for: **LAN → DHCP Server** / **DHCP Binding** / **Static IP** / **Address Reservation** / **IP-MAC Binding**.
2. Click **Add** (or **New**) and enter:
   - MAC of the **time clock** → IP **192.168.1.17**
3. **Add** again:
   - MAC of the **printer** → IP **192.168.1.102**
4. Click **Save** / **Apply**. **Do not restart the router** — it's not needed.

> **Stuck?** Menu names differ between PLDT router models. Take a photo of the router's menu and send it to Claude. If you can't sign in at all, **skip this step** — everything still works today; it just protects against a future address change.

---

## Step 2 — Install Python on the laptop (10 min)

1. In Chrome go to **python.org/downloads/windows**.
2. Under **Stable Releases**, find **Python 3.12.x** and click **Windows installer (64-bit)**. It downloads a file like `python-3.12.8-amd64.exe`.
3. Open the downloaded file.
4. On the first screen, **tick the box at the bottom: "Add python.exe to PATH"**. ⚠️ Don't miss this.
5. Click **Install Now**. If Windows asks "Do you want to allow this app to make changes?" click **Yes**.
6. Wait until it says **Setup was successful**, then click **Close**.

**Check it worked:** click **Start**, type **PowerShell**, open **Windows PowerShell**, type `py --version` and press **Enter**. It should say `Python 3.12.x`. Close that window.

---

## Step 3 — Put the Bridge files on the laptop (5 min)

1. Plug in the USB stick (or download `GKB-Bridge.zip` from your email).
2. Copy **`GKB-Bridge.zip`** to the laptop's **Desktop**.
3. **Right-click** the zip → **Extract All…** → **Extract**. You now have a folder on the Desktop called **`GKB-Bridge`**. Inside it you should see `install.ps1`, `gkb_bridge.py`, `requirements.txt` and this README.

---

## Step 4 — Create the Bridge key in the app (5 min)

The Bridge key is like a password for the Bridge. It's shown **only once**, so do steps 4 and 5 back to back.

1. On the **laptop**, in Chrome, open **`feat-taft-golive.golden-kbbq.pages.dev`**.
2. Cloudflare asks for your **email** → enter **your real email** → open your email → type the **code** it sent. (This is only the lock on the TEST site.)
3. On the Golden Korean BBQ sign-in screen, use the **TEST account "Manager Taft test"**: email **`manager.taft.test@example.com`**, password from **`TEST_ACCOUNTS.local`** (in the project folder on your Mac — copy it to your phone's notes before you leave). Your own email has no account on TEST; it works on the live system from Sunday.
4. Check the branch at the top says **Taft**.
5. Go to **Setup** → tab **Bridge**.
6. Leave the name **"Taft laptop (GKB Bridge)"** and click **Create Bridge key** → **OK**.
7. A box appears with a long key. Click **Copy**. **Keep this Chrome tab open.**
8. On the same page, scroll down to **ZKTeco time clock** → **Bring in scans from (date)**. It should show **Dec 10, 2026** (already set for TEST). If it's empty, pick **today's date** and click **Save**.
   *Why:* the time clock keeps months of old scans. This makes sure only today's scans come into the system.

> Don't paste the key into chat, email or notes. It goes only into the installer in step 5.

---

## Step 5 — Run the installer (15–20 min)

**5a. Open PowerShell as administrator:**

1. Click **Start**, type **PowerShell**.
2. **Right-click** **Windows PowerShell** → **Run as administrator** → **Yes**.
3. A blue/black window opens. Type this and press **Enter** (goes to the folder):

   ```
   cd $HOME\Desktop\GKB-Bridge
   ```

4. Then type this and press **Enter** (allows the installer to run this one time):

   ```
   Set-ExecutionPolicy -Scope Process Bypass
   ```

   If it asks *"Do you want to change the execution policy?"* type **Y** and **Enter**.

5. Start the installer — type this and press **Enter**:

   ```
   .\install.ps1
   ```

**5b. It installs the libraries** (1–3 minutes, needs internet). Wait.

**5c. Answer the questions.** For each one, the answer in **[brackets]** is used if you just press **Enter**:

| It asks | You do |
|---|---|
| **Bridge key** | **Right-click** inside the window once (that pastes the key you copied). Press **Enter**. |
| **Receipt printer IP [192.168.1.102]** | Press **Enter** |
| **Receipt printer port [9100]** | Press **Enter** |
| **Cash drawer pin (2 or 5) [2]** | Press **Enter** |
| **ZKTeco IP [192.168.1.17]** | Press **Enter** |
| **ZKTeco port [4370]** | Press **Enter** |
| **ZKTeco Comm Key** | Type the Comm Key (nothing shows while you type — that's normal). Press **Enter**. |
| **Print a test slip now? (y/n) [y]** | Press **Enter** → a slip **"GKB BRIDGE TEST PRINT"** should come out of the printer. |
| **Read the time clock now? (y/n) [y]** | Press **Enter** → it shows how many scans the time clock has and the last few. |
| **Keep the laptop awake when plugged in…? [y]** | Press **Enter** (the Bridge stops if the laptop sleeps). |

**5d. Done** when you see in green: **"GKB Bridge is running."** You can close the window.

**If something goes wrong:**

- *"Python is not installed"* → close PowerShell, open it again as administrator (step 5a), and retry. If it still says so, reinstall Python and make sure **Add python.exe to PATH** is ticked.
- *Test slip doesn't print* → is the printer on, with paper, and the network cable plugged in? Check the self-test page says IP **192.168.1.102**.
- *Time clock read fails* (error about connecting or "unauthenticated") → the Comm Key may be wrong, or the time clock isn't on the Wi-Fi. Run the installer again (step 5a, 5) and re-enter the Comm Key.
- Take a photo of the error and send it to Claude.

---

## Step 6 — Check it in the app (2 min)

1. Back in Chrome (the tab from step 4), press **F5** to refresh **Setup → Bridge**.
2. Within a minute it should show:
   - **Status: Online**
   - **Printer: ok**
   - **Time clock: ok**
3. Click **Test print** → a slip prints.

---

## Step 7 — Test on the cashier iPad: open a table, bill out, cash drawer (20 min) — before the cashier sets up

Do these tests on the **cashier iPad**, the way the cashier will work from Monday. The **laptop only runs the Bridge** — leave it on.
These are **TEST** sales — they don't touch Loyverse.

**How it works:** the iPad sends the bill to the system; the Bridge on the laptop picks it up and prints it on the receipt printer (and opens the drawer for cash). The iPad doesn't talk to the printer itself.

**7·0. Open the TEST site on the iPad (don't touch Loyverse):**

1. On the iPad, press the **Home** button (or swipe up) to leave Loyverse. **Don't close or sign out of Loyverse.**
2. Open **Safari**.
3. Type **`feat-taft-golive.golden-kbbq.pages.dev`** in the address bar → **Go**.
4. Cloudflare asks for your **email** → enter **your real email** → type the **code** from your email.
5. Sign in with the same TEST account: **`manager.taft.test@example.com`** and its password (from your notes).
6. Check the branch at the top says **Taft**.

**7a. Cash sale → drawer opens:**

1. **Tables & POS** → tap a free table (e.g. **T20**).
2. Choose **Lunch / sets** (no refills), leave 1 guest, tap **Open table**.
3. Tab **Order** → under **Extra**, tap **Radish** → type price **1** → **Send order**.
4. Tab **Bill** → **Bill out** → payment **Cash**, amount **1** → **Settle ₱1.00**.
5. ✅ The receipt **prints** and the **drawer opens**. Put the ₱1 in the drawer and close it.

**7b. GCash sale → no drawer:**

1. Another free table (e.g. **T19**) → **Lunch / sets** → **Open table**.
2. **Order** → **Extra** → **Radish** → price **1** → **Send order**.
3. **Bill** → **Bill out** → change payment to **GCash**, amount **1**, reference **1234** → **Settle**.
4. ✅ The receipt **prints**, the drawer **stays closed**.

**7c. Reprint → no drawer:**

1. On that receipt screen, tap **Reprint**.
2. ✅ A receipt marked **\*\*\* REPRINT \*\*\*** prints, the drawer **stays closed**.

**7d. Open drawer (no sale):**

1. **Cashier shift** → if no shift is open: leave the fields, click **Open shift**.
2. Click **Open drawer** → reason: `Test` → **OK**.
3. ✅ The drawer **opens**. Close it.
4. Close the test shift: **Close shift…** → enter **1** next to **₱1** → **Close shift · handover slip**. (This keeps TEST tidy.)

**If the drawer never opens** (but receipts print) — fix it on the **laptop**:

1. On the laptop, open **File Explorer** → go to **`C:\GKBBridge`** → right-click **config.ini** → **Open with → Notepad**. *(If it won't save: see the permission tip in step 10a.)*
2. Change `drawer_pin = 2` to `drawer_pin = 5` → **File → Save**.
3. **Start** → type **Task Scheduler** → open it → **Task Scheduler Library** → right-click **GKB Bridge** → **End**, then right-click again → **Run**.
4. Repeat test **7a** on the iPad.

**Take the ₱1 test money back out of the drawer** when you're done.

**7e. Put the iPad back for service:**

1. In the TEST site, tap **More** → **Sign out** (or the **Sign out** button at the top).
2. Close the Safari tab: tap the **tabs** button → swipe the tab away.
3. Press **Home** and open **Loyverse** again, so the cashier sees it as usual.

---

## Step 8 — Time clock numbers (10 min) — while staff arrive

1. On the **laptop** (in Chrome, where you made the Bridge key): **Setup → Bridge** → scroll to **ZKTeco time clock**.
2. Type each person's number in the box next to their name, then click somewhere else (it saves by itself — you'll see "Saved"):

   | Name | Number |
   |---|---|
   | Jessie Dayawon | 4 |
   | Annalyn Roxas | 5 |
   | Robin | 7 |
   | Mary Rose Guevarra | 8 |
   | Jenny | 9 |
   | Norjay Magboo | 10 |
   | Elbe | 16 |
   | Zion | 12 *(admin — scans are kept but she isn't timed)* |

3. **Numbers to ignore:** type `1, 2` (Paulo, Love) → **Save**.
4. When a staff member **times in on the ZKTeco as usual**, wait **1–2 minutes**, press **F5**, and look at **Scans in the last 3 days**:
   - **Recorded** (green) ✅
   - **Needs checking** (red) → read the note (e.g. "Check-in, but already timed in"). That's the system catching an odd scan — fine for today.
   - **Unknown number** → that number isn't entered yet; add it in the list above.

---

## Step 9 — *(Optional)* USB file from the time clock (10 min)

1. Plug the empty USB stick into the **ZKTeco** (USB port on the side or bottom).
2. On the ZKTeco: **M/OK** → admin fingerprint → **USB Manager** (or **Data Mgt. → USB**) → **Download** → **Attendance Data** (*AttLog*). Wait for "Download success".
3. Take the stick to the laptop. You'll find a file like **`1_attlog.dat`**.
4. **Setup → Bridge → Bring in scans from a USB file** → choose that file.
5. It should say *"N scans from … to …"* → click **Bring in**. The message will say most were **before the start date (skipped)** or already in — that's fine; it proves the file can be read.
6. If it says **"No scans found"**, send a photo of the file name to Claude (don't send the file itself).

---

## Step 10 — Pause printing before the restaurant opens (by 10:45) ⚠️

Until go-live (Mon Dec 14) the Bridge is connected to **TEST**. If anyone tests a Taft bill on TEST during service, it would **print at Taft and could open the drawer**. So we **pause printing** — the Bridge keeps running and keeps bringing in **time-clock scans all day** (a real attendance test on a busy day), but it **won't print or open the drawer**.

**10a. Switch printing off** (on the **laptop**):

1. Open **File Explorer** (the folder icon on the taskbar).
2. In the address bar at the top, type **`C:\GKBBridge`** and press **Enter**.
3. Right-click **config.ini** → **Open with** → **Notepad**. *(If Windows says you need permission, open **Notepad** from Start with **right-click → Run as administrator**, then **File → Open** → `C:\GKBBridge\config.ini` — set the file type box to **All files** to see it.)*
4. Find the line **`printing = on`** and change it to **`printing = off`**.
5. **File → Save**, then close Notepad.

**10b. Restart the Bridge so it reads the change:**

1. **Start** → type **Task Scheduler** → open it.
2. Click **Task Scheduler Library** (left side).
3. Find **GKB Bridge** → right-click → **End**.
4. Right-click it again → **Run**.

**10c. Check:**

1. In Chrome on the laptop, **Setup → Bridge** → press **F5**.
2. It should say **Status: Online**, **Printer: paused**, **Time clock: ok**.
3. On the billing and shift pages a grey note says **"Printing is paused"** — that's expected.

**10d. During the day** (from your phone, any time): **Setup → Bridge → Scans in the last 3 days** shows each time-in, break and time-out as staff scan. Odd scans show as **Needs checking** — note anything strange for Claude.

Before you leave, tell the staff: **keep the laptop plugged in and switched on** (don't shut it down or close the lid).

On **Sunday, Dec 13** we reinstall with the live (PROD) key, and printing goes back **on** for Monday.

---

## Sunday, Dec 13 — switch the Bridge to the live system

Taft is closed, so take your time. Do this **after** the live site (goldenkoreanbbq.com) is set up.

1. **Get the latest files** on the laptop (Bridge 1.0.4 or newer — see *Getting the Bridge files from GitHub* below) and put the **bridge** folder on the Desktop as **GKB-Bridge** (replace the old one).
2. On the laptop, open **goldenkoreanbbq.com** in Chrome and sign in with **your own** login (not the TEST account).
3. **Setup → Bridge → ZKTeco time clock** (on the live site):
   - **Bring in scans from (date):** **Dec 14, 2026** → **Save**.
   - **Numbers to ignore:** `1, 2, 13` → **Save**.
   - Staff numbers: same table as step 8.
4. **Setup → Bridge → Create Bridge key** → **Copy**.
5. Run the installer again exactly as in **step 5** (PowerShell as administrator → `cd $HOME\Desktop\GKB-Bridge` → `Set-ExecutionPolicy -Scope Process Bypass` → `.\install.ps1`). Paste the **new live key**, keep the addresses, type the Comm Key. It writes a fresh settings file with **printing = on**.
6. **Check on the live site:** **Setup → Bridge** shows **Online · Printer: ok · Time clock: ok** → **Test print**.
7. *(Optional)* On the TEST site, **Setup → Devices** → **Revoke** the old "Taft laptop (GKB Bridge)".

---

## Getting the Bridge files from GitHub

1. On the laptop, open **github.com** in Chrome and sign in.
2. Go to **github.com/kylaroseba-ai/golden-kbbq** → branch button (top-left) → **feat/taft-golive** (after go-live: **main**).
3. Green **Code** button → **Download ZIP** → open Downloads → right-click the zip → **Extract All…** → **Extract**.
4. Inside the extracted folder, open **golden-kbbq-…** → copy the **bridge** folder to the **Desktop** → rename it **GKB-Bridge**.
5. Afterwards, delete the extra download from Downloads.

To update **only the program** (e.g. a fix), open `bridge/gkb_bridge.py` on GitHub → **Download raw file**, then in PowerShell (administrator):

```
Copy-Item $HOME\Downloads\gkb_bridge.py C:\GKBBridge\gkb_bridge.py -Force
```

(If Chrome named it `gkb_bridge (1).py`, use that name in quotes.) Then Task Scheduler → **GKB Bridge** → **End** → **Run**.

---

## Useful commands (PowerShell in C:\GKBBridge)

```
.\venv\Scripts\python.exe gkb_bridge.py --test-print    # print a slip straight to the printer
.\venv\Scripts\python.exe gkb_bridge.py --test-drawer   # open the drawer
.\venv\Scripts\python.exe gkb_bridge.py --test-zk       # read the time clock (sends nothing)
.\venv\Scripts\python.exe gkb_bridge.py --zk-check      # what the time clock reports and the newest scans it can read
Get-Content .\logs\bridge.log -Tail 30                  # what the Bridge has been doing
```

## Removing the Bridge

Run `uninstall.ps1` (PowerShell as administrator), then revoke it in the app: **Setup → Devices**.

## Development

`python -m unittest test_bridge.py` — no printer, time clock or internet needed (a fake printer listens on localhost).
