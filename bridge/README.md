# GKB Bridge — Taft laptop

The Bridge is a small program on the Taft laptop (Windows 11, ASUS TUF). While the laptop is on it:

- prints receipts, shift reports and the Cash Endorsement Form on the **LogicOwl OJ-8030** (LAN, 192.168.1.102:9100);
- opens the **cash drawer** (wired to the printer) only for **cash payments**, or for **Open drawer** with a manager PIN and a reason. Reprints never open it. A drawer kick that waited more than 2 minutes (printer or laptop was off) is dropped; the receipt still prints;
- pulls fingerprint scans from the **ZKTeco WL20** (192.168.1.17:4370, Comm Key) every minute;
- tells the app it's alive every 30 s. The app shows **"Printer offline"** on billing and the shift page if it stops.

Nothing in the restaurant depends on it to record sales: if the Bridge or printer is down, sales are still recorded, receipts wait and print when it's back, and the BIR booklet is the backup.

## On-site setup (Thu Dec 10)

**Before:** bring the PLDT router's admin login.

1. **Router:** reserve the addresses so they never change — ZKTeco **192.168.1.17**, printer **192.168.1.102** (DHCP reservation by MAC address).
2. **Python:** on the laptop, install Python 3.12 from python.org (tick *Add python.exe to PATH*).
3. **Bridge key:** sign in to the app on the laptop with a **manager email** → Setup → **Bridge** → *Create Bridge key*. Copy it (shown once).
4. **Install:** copy this `bridge` folder to the laptop, open PowerShell **as administrator** in it, and run:

   ```
   Set-ExecutionPolicy -Scope Process Bypass; .\install.ps1
   ```

   Paste the Bridge key; keep the suggested printer/ZKTeco addresses; type the **Comm Key** (stays on the laptop). Say **y** to the test print, the time-clock read and *keep the laptop awake*.
5. **Check in the app** (Setup → Bridge): Status *Online*, Printer *ok*, Time clock *ok*. Press **Test print**.
6. **Drawer:** do a ₱1 cash test sale → receipt prints and the drawer opens. A GCash sale → receipt only. Reprint → no drawer. **Open drawer** on the Cashier shift page → asks for reason + manager PIN, drawer opens, and it's listed on the shift report. If the drawer doesn't open, edit `C:\GKBBridge\config.ini` → `drawer_pin = 5`, then restart the task (Task Scheduler → GKB Bridge → End, Run).
7. **Time clock** (Setup → Bridge → ZKTeco time clock): enter each person's number — 4 Jessie, 5 Annalyn, 7 Robin, 8 Mary Rose, 9 Jenny, 10 Norjay, 16 Elbe, 12 Zion (admin, not timed). Ignore list: **1, 2** (Paulo, Love). A staff member scans → it appears under *Scans* within a minute as *Recorded*.
8. Check the ZKTeco's clock is right (the Bridge reports the difference as `zk_clock_drift_s`).

## Useful commands (PowerShell in C:\GKBBridge)

```
.\venv\Scripts\python.exe gkb_bridge.py --test-print    # print a slip straight to the printer
.\venv\Scripts\python.exe gkb_bridge.py --test-drawer   # open the drawer
.\venv\Scripts\python.exe gkb_bridge.py --test-zk       # read the time clock (sends nothing)
Get-Content .\logs\bridge.log -Tail 30                  # what it has been doing
```

## Backup for the time clock

If the Bridge can't reach the ZKTeco: on the device, export attendance to a USB stick, then in the app Setup → Bridge → *Bring in scans from a USB file*. Scans already in are skipped.

## Development

`python -m unittest test_bridge.py` (no printer, time clock or internet needed: a fake printer listens on localhost).
