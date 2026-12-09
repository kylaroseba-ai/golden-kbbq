"""GKB Bridge — runs on the Taft laptop (Windows) during service.

* Prints receipts, shift reports and endorsement forms on the LogicOwl OJ-8030 (ESC/POS over LAN, port 9100) and kicks
  the cash drawer wired to it — only when the system says so (cash payments, or Open drawer with a manager PIN).
* Pulls fingerprint scans from the ZKTeco WL20 (port 4370, Comm Key) every minute and sends them to the system,
  which applies the time-clock rules (duplicates, unknown numbers, admins, odd scans).
* Says it's alive every 30 s so the app can warn the cashier when printing is down.

Config: C:\\GKBBridge\\config.ini (written by install.ps1). The Comm Key and the Bridge key stay on the laptop.

    python gkb_bridge.py              run (the installer starts this at boot)
    python gkb_bridge.py --test-print print a test slip directly (no system needed)
    python gkb_bridge.py --test-zk    read the time clock and show the last scans (nothing is sent)
    python gkb_bridge.py --once       one round of everything, then exit
"""
from __future__ import annotations

import argparse
import base64
import configparser
import datetime as dt
import json
import logging
import logging.handlers
import os
import socket
import sys
import time
from pathlib import Path

VERSION = "1.0.2"
HOME = Path(os.environ.get("GKB_BRIDGE_HOME", Path(__file__).resolve().parent))
MANILA = dt.timezone(dt.timedelta(hours=8))
log = logging.getLogger("gkb-bridge")


# ───────────────────────── ESC/POS ─────────────────────────
ESC, GS = b"\x1b", b"\x1d"
INIT = ESC + b"@"
CUT = GS + b"V" + b"\x42" + b"\x03"          # feed 3 lines and partial cut
ALIGN = {"l": 0, "c": 1, "r": 2}
ASCII_MAP = {"₱": "P", "—": "-", "–": "-", "·": "-", "×": "x", "¢": "c", "“": '"', "”": '"', "‘": "'", "’": "'", "…": "...", "→": "->",
             "ñ": "n", "Ñ": "N", "é": "e"}


def to_ascii(s: str) -> str:
    """The printer's built-in code page has no ₱ or Korean; replace what we can, drop the rest."""
    s = "".join(ASCII_MAP.get(ch, ch) for ch in s)
    return s.encode("ascii", "ignore").decode("ascii")


def drawer_kick(pin: int = 2) -> bytes:
    """ESC p m t1 t2 — pulse the drawer connector (pin 2 → m=0, pin 5 → m=1)."""
    return ESC + b"p" + bytes([0 if pin == 2 else 1, 25, 250])


def render(payload: dict, open_drawer: bool = False, drawer_pin: int = 2) -> bytes:
    """Lines from the system ({t, a, b, h}) → ESC/POS bytes. Drawer-only jobs have no lines and no cut."""
    lines = payload.get("lines") or []
    out = bytearray(INIT)
    if open_drawer:
        out += drawer_kick(drawer_pin)   # first, so the drawer opens while the receipt prints
    if not lines:
        return bytes(out)
    for ln in lines:
        out += ESC + b"a" + bytes([ALIGN.get(ln.get("a", "l"), 0)])
        out += ESC + b"E" + bytes([1 if ln.get("b") else 0])
        out += GS + b"!" + bytes([0x01 if ln.get("h") else 0x00])
        out += to_ascii(str(ln.get("t", ""))).encode("ascii") + b"\n"
    out += ESC + b"E\x00" + GS + b"!\x00" + ESC + b"a\x00" + b"\n\n" + CUT
    return bytes(out)


class Printer:
    def __init__(self, host: str, port: int = 9100, timeout: float = 8.0, drawer_pin: int = 2):
        self.host, self.port, self.timeout, self.drawer_pin = host, port, timeout, drawer_pin

    def send(self, data: bytes) -> None:
        with socket.create_connection((self.host, self.port), timeout=self.timeout) as s:
            s.sendall(data)

    def status(self) -> tuple[str, str | None]:
        """'ok' or 'error' with a reason. Asks for the paper sensor (DLE EOT 4); printers that don't answer are 'ok' if reachable."""
        try:
            with socket.create_connection((self.host, self.port), timeout=3) as s:
                s.settimeout(2)
                s.sendall(b"\x10\x04\x04")
                try:
                    b = s.recv(1)
                except socket.timeout:
                    return "ok", None
                if b and b[0] & 0x60:
                    return "error", "Paper out"
                if b and b[0] & 0x0C:
                    return "ok", "Paper low"
                return "ok", None
        except OSError as e:
            return "error", f"Can't reach the printer at {self.host}:{self.port} ({e.__class__.__name__})"


# ───────────────────────── System (Supabase) ─────────────────────────
class System:
    def __init__(self, bridge_key: str):
        import requests  # noqa: F401  (checked at start-up)
        k = json.loads(base64.b64decode(bridge_key.strip()).decode())
        self.url, self.anon, self.email, self.password = k["u"].rstrip("/"), k["k"], k["e"], k["p"]
        self.token = self.refresh_token = None
        self.expires = 0.0

    def _post(self, path: str, body: dict, auth: bool = True):
        import requests
        h = {"apikey": self.anon, "Content-Type": "application/json"}
        if auth:
            self._ensure_token()
            h["Authorization"] = f"Bearer {self.token}"
        r = requests.post(self.url + path, headers=h, data=json.dumps(body), timeout=20)
        if r.status_code >= 400:
            try:
                msg = r.json().get("message") or r.text
            except ValueError:
                msg = r.text
            raise RuntimeError(f"{r.status_code}: {msg}")
        return r.json() if r.text else None

    def _ensure_token(self):
        if self.token and time.time() < self.expires - 60:
            return
        if self.refresh_token:
            try:
                return self._take(self._post("/auth/v1/token?grant_type=refresh_token", {"refresh_token": self.refresh_token}, auth=False))
            except Exception:  # noqa: BLE001
                log.warning("Token refresh failed; signing in again")
        self._take(self._post("/auth/v1/token?grant_type=password", {"email": self.email, "password": self.password}, auth=False))

    def _take(self, t: dict):
        self.token, self.refresh_token = t["access_token"], t["refresh_token"]
        self.expires = time.time() + int(t.get("expires_in", 3600))

    def rpc(self, name: str, args: dict | None = None):
        return self._post(f"/rest/v1/rpc/{name}", args or {})


# ───────────────────────── ZKTeco ─────────────────────────
def zk_number(user_id) -> int | None:
    try:
        return int(str(user_id).strip())
    except ValueError:
        return None


def scans_since(records, since: dt.datetime | None) -> list[dict]:
    """pyzk Attendance records → [{zk_number, scanned_at, punch}] newer than `since` (device time is Manila time)."""
    out = []
    for a in records:
        n = zk_number(a.user_id)
        ts = a.timestamp if a.timestamp.tzinfo else a.timestamp.replace(tzinfo=MANILA)
        if n is None or (since and ts <= since):
            continue
        out.append({"zk_number": n, "scanned_at": ts.isoformat(), "punch": int(a.punch) if a.punch is not None else None})
    out.sort(key=lambda s: s["scanned_at"])
    return out


def scan_window_start(last_scan: str | None, import_from: dt.datetime | None, now: dt.datetime) -> dt.datetime:
    """Which scans to send (BRIDGE-1c). The time clock keeps months of history; we never send it all.
    Normally: from 10 minutes before the last scan sent. On the very first run: from the start of today (Manila).
    Never before the branch's start date set in the app (Setup -> Bridge)."""
    if last_scan:
        start = dt.datetime.fromisoformat(last_scan) - dt.timedelta(minutes=10)
    else:
        start = now.astimezone(MANILA).replace(hour=0, minute=0, second=0, microsecond=0)
    if import_from and import_from > start:
        start = import_from
    return start


class TimeClock:
    def __init__(self, host: str, port: int, comm_key: int):
        self.host, self.port, self.comm_key = host, port, comm_key

    def read(self):
        from zk import ZK  # pyzk
        zk = ZK(self.host, port=self.port, timeout=10, password=self.comm_key, force_udp=False, ommit_ping=True)
        conn = zk.connect()
        try:
            records = conn.get_attendance()
            device_time = conn.get_time()
        finally:
            conn.disconnect()
        return records, device_time


# ───────────────────────── Bridge ─────────────────────────
class Bridge:
    def __init__(self, cfg: configparser.ConfigParser):
        self.cfg = cfg
        p = cfg["printer"]
        self.printer = Printer(p.get("host"), p.getint("port", 9100), drawer_pin=p.getint("drawer_pin", 2))
        # BRIDGE-1b: printing = off pauses printing and the drawer; scans keep coming in. Jobs wait in the system.
        self.printing = p.getboolean("printing", fallback=True)
        z = cfg["zkteco"] if cfg.has_section("zkteco") else None
        self.clock = TimeClock(z.get("host"), z.getint("port", 4370), z.getint("comm_key", 0)) if z and z.get("host") else None
        self.system = System(cfg["system"]["bridge_key"])
        self.state_file = HOME / "state.json"
        self.state = json.loads(self.state_file.read_text()) if self.state_file.exists() else {}
        self.info = {"version": VERSION, "host": socket.gethostname()}
        self.import_from: dt.datetime | None = None   # the branch's scan start date, from the heartbeat (BRIDGE-1c)

    def save_state(self):
        self.state_file.write_text(json.dumps(self.state))

    def print_jobs(self) -> int:
        jobs = self.system.rpc("bridge_next_jobs", {"p_limit": 5}) or []
        for j in jobs:
            try:
                self.printer.send(render(j.get("payload") or {}, bool(j.get("open_drawer")), self.printer.drawer_pin))
                self.system.rpc("bridge_job_done", {"p_job_id": j["id"], "p_ok": True, "p_drawer_opened": bool(j.get("open_drawer"))})
                log.info("Printed %s %s%s", j["kind"], j["id"], " + drawer" if j.get("open_drawer") else "")
            except OSError as e:
                msg = f"Printer not reachable ({e.__class__.__name__})"
                log.warning("Job %s failed: %s", j["id"], msg)
                self.system.rpc("bridge_job_done", {"p_job_id": j["id"], "p_ok": False, "p_error": msg})
        return len(jobs)

    def pull_scans(self) -> dict | None:
        if not self.clock:
            self.info.update(zk="not set up")
            return None
        try:
            records, device_time = self.clock.read()
        except Exception as e:  # noqa: BLE001 — the time clock library raises plain exceptions
            self.info.update(zk="error", zk_error=f"{e.__class__.__name__}: {e}"[:200])
            log.warning("Time clock: %s", e)
            return None
        now = dt.datetime.now(MANILA)
        dtime = device_time.replace(tzinfo=MANILA) if device_time and not device_time.tzinfo else device_time
        self.info.update(zk="ok", zk_error=None, zk_last_pull=now.isoformat(),
                         zk_clock_drift_s=round((dtime - now).total_seconds()) if dtime else None)
        scans = scans_since(records, scan_window_start(self.state.get("last_scan"), self.import_from, now))
        if not scans:
            return {"new": 0}
        result = {"new": 0, "recorded": 0, "flagged": 0, "unknown": 0}
        for i in range(0, len(scans), 200):   # the system skips scans it already has
            r = self.system.rpc("import_scans", {"p_scans": scans[i:i + 200], "p_source": "bridge"}) or {}
            for k in result:
                result[k] += int(r.get(k, 0))
        self.state["last_scan"] = scans[-1]["scanned_at"]
        self.save_state()
        log.info("Scans: %s", result)
        return result

    def heartbeat(self):
        status, err = ("paused", "Printing is switched off in C:\\GKBBridge\\config.ini") if not self.printing else self.printer.status()
        self.info.update(printer=status, printer_error=err)
        r = self.system.rpc("bridge_heartbeat", {"p_info": self.info}) or {}
        f = r.get("zk_import_from")
        self.import_from = dt.datetime.fromisoformat(f.replace("Z", "+00:00")) if f else None

    def run(self, once: bool = False):
        log.info("GKB Bridge %s starting (printer %s%s, time clock %s)", VERSION, self.printer.host,
                 "" if self.printing else " — PRINTING PAUSED", self.clock.host if self.clock else "—")
        timers = {"beat": 0.0, "jobs": 0.0, "scans": 0.0}
        every = {"jobs": self.cfg.getfloat("timing", "print_every_s", fallback=2), "beat": 30, "scans": self.cfg.getfloat("timing", "scan_every_s", fallback=60)}
        backoff = 1
        while True:
            try:
                now = time.monotonic()
                if now >= timers["beat"]:   # first, so the scan start date is known before the first pull
                    self.heartbeat(); timers["beat"] = now + every["beat"]
                if now >= timers["jobs"]:
                    if self.printing:
                        self.print_jobs()
                    timers["jobs"] = now + every["jobs"]
                if now >= timers["scans"]:
                    self.pull_scans(); timers["scans"] = now + every["scans"]
                backoff = 1
                if once:
                    return
                time.sleep(0.5)
            except KeyboardInterrupt:
                log.info("Stopped")
                return
            except Exception as e:  # noqa: BLE001 — keep running through network blips
                log.warning("Problem: %s (retrying in %ss)", e, backoff)
                if once:
                    raise
                time.sleep(backoff)
                backoff = min(backoff * 2, 60)


def load_config() -> configparser.ConfigParser:
    cfg = configparser.ConfigParser()
    path = HOME / "config.ini"
    if not cfg.read(path):
        sys.exit(f"No config at {path}. Run install.ps1 first.")
    return cfg


def setup_logging():
    (HOME / "logs").mkdir(exist_ok=True)
    h = logging.handlers.RotatingFileHandler(HOME / "logs" / "bridge.log", maxBytes=2_000_000, backupCount=5, encoding="utf-8")
    h.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    handlers: list[logging.Handler] = [h]
    if sys.stderr is not None:   # pythonw (the background task) has no console
        handlers.append(logging.StreamHandler())
    logging.basicConfig(level=logging.INFO, handlers=handlers)


def main():
    ap = argparse.ArgumentParser(description="GKB Bridge")
    ap.add_argument("--test-print", action="store_true")
    ap.add_argument("--test-drawer", action="store_true")
    ap.add_argument("--test-zk", action="store_true")
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args()
    setup_logging()
    cfg = load_config()
    p = cfg["printer"]
    printer = Printer(p.get("host"), p.getint("port", 9100), drawer_pin=p.getint("drawer_pin", 2))
    if a.test_print or a.test_drawer:
        payload = {"lines": [{"t": "GKB BRIDGE TEST PRINT", "a": "c", "b": True, "h": True}, {"t": "-" * 48},
                             {"t": f"Printer {printer.host}:{printer.port}"}, {"t": dt.datetime.now(MANILA).strftime("%b %d %Y %I:%M %p")},
                             {"t": "If you can read this, printing works."}]} if a.test_print else {"lines": []}
        printer.send(render(payload, open_drawer=a.test_drawer, drawer_pin=printer.drawer_pin))
        print("Sent. Status:", printer.status())
        return
    if a.test_zk:
        z = cfg["zkteco"]
        records, device_time = TimeClock(z.get("host"), z.getint("port", 4370), z.getint("comm_key", 0)).read()
        print(f"Time clock {z.get('host')}: {len(records)} scans stored, device time {device_time}")
        for s in scans_since(records, None)[-10:]:
            print("  ", s)
        return
    Bridge(cfg).run(once=a.once)


if __name__ == "__main__":
    main()
