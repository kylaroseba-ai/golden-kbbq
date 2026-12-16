"""Tests for the GKB Bridge (run: python -m unittest bridge/test_bridge.py). No printer, time clock or internet needed."""
import datetime as dt
import socket
import threading
import types
import unittest

import gkb_bridge as gb


class FakePrinter:
    """A TCP server on localhost that records what a 'printer' receives."""
    def __init__(self):
        self.sock = socket.socket(); self.sock.bind(("127.0.0.1", 0)); self.sock.listen(5)
        self.port = self.sock.getsockname()[1]; self.received = []
        threading.Thread(target=self._serve, daemon=True).start()

    def _serve(self):
        while True:
            try:
                c, _ = self.sock.accept()
            except OSError:
                return
            data = b""
            c.settimeout(0.5)
            try:
                while True:
                    b = c.recv(4096)
                    if not b:
                        break
                    data += b
                    if data == b"\x10\x04\x04":   # status question: paper OK
                        c.sendall(b"\x12"); data = b""
            except socket.timeout:
                pass
            if data:
                self.received.append(data)
            c.close()


class StubSystem:
    def __init__(self, jobs):
        self.jobs, self.calls = jobs, []

    def rpc(self, name, args=None):
        self.calls.append((name, args))
        return self.jobs if name == "bridge_next_jobs" else {"ok": True}


RECEIPT = {"lines": [{"t": "ORDER SUMMARY", "a": "c", "b": True}, {"t": "TOTAL ₱ 1,298.00 — 감사합니다", "b": True, "h": True}]}


class RenderTests(unittest.TestCase):
    def test_receipt_bytes(self):
        b = gb.render(RECEIPT)
        self.assertTrue(b.startswith(gb.INIT))
        self.assertIn(b"TOTAL P 1,298.00 - \n", b)          # peso sign and dash replaced, Korean dropped
        self.assertTrue(b.endswith(gb.CUT))
        self.assertNotIn(gb.drawer_kick(2), b)

    def test_drawer_only_when_asked(self):
        self.assertIn(gb.drawer_kick(2), gb.render(RECEIPT, open_drawer=True))
        self.assertIn(gb.drawer_kick(5), gb.render(RECEIPT, open_drawer=True, drawer_pin=5))
        only = gb.render({"lines": []}, open_drawer=True)
        self.assertEqual(only, gb.INIT + gb.drawer_kick(2))   # Open drawer: no paper, no cut

    def test_scans_since(self):
        A = types.SimpleNamespace
        recs = [A(user_id="7", timestamp=dt.datetime(2026, 12, 10, 10, 0), punch=0),
                A(user_id="7", timestamp=dt.datetime(2026, 12, 10, 9, 0), punch=0),
                A(user_id="abc", timestamp=dt.datetime(2026, 12, 10, 11, 0), punch=1)]
        out = gb.scans_since(recs, dt.datetime(2026, 12, 10, 9, 30, tzinfo=gb.MANILA))
        self.assertEqual(out, [{"zk_number": 7, "scanned_at": "2026-12-10T10:00:00+08:00", "punch": 0}])


class AttlogTests(unittest.TestCase):
    """BRIDGE-1d: decode the WL20's attendance list ourselves when it reports 0 records."""
    T1, T2 = dt.datetime(2026, 12, 10, 9, 52, 7), dt.datetime(2026, 12, 10, 10, 14, 30)

    def test_time_roundtrip(self):
        self.assertEqual(gb.decode_zk_time(gb.encode_zk_time(self.T2)), self.T2)

    def test_40_byte_records(self):
        rec = lambda uid, t, p: gb.struct.pack("<H24sB4sB8s", uid, str(uid).encode(), 1, gb.encode_zk_time(t), p, b"")
        recs, size = gb.parse_attlog(rec(4, self.T1, 0) + rec(5, self.T2, 0))
        self.assertEqual(size, 40)
        self.assertEqual([(r.user_id, r.timestamp, r.punch) for r in recs], [("4", self.T1, 0), ("5", self.T2, 0)])

    def test_16_byte_records(self):
        rec = lambda uid, t, p: gb.struct.pack("<I4sBB2sI", uid, gb.encode_zk_time(t), 1, p, b"\x00\x00", 0)
        recs, size = gb.parse_attlog(rec(4, self.T1, 2) + rec(5, self.T2, 3))
        self.assertEqual(size, 16)
        self.assertEqual([(r.user_id, r.punch) for r in recs], [("4", 2), ("5", 3)])

    def test_8_byte_records_use_the_user_list(self):
        rec = lambda uid, t, p: gb.struct.pack("<HB4sB", uid, 1, gb.encode_zk_time(t), p)
        recs, size = gb.parse_attlog(rec(1, self.T1, 0) + rec(2, self.T2, 1), users={1: "4", 2: "5"})
        self.assertEqual(size, 8)
        self.assertEqual([r.user_id for r in recs], ["4", "5"])

    def test_garbage_gives_nothing(self):
        self.assertEqual(gb.parse_attlog(b"\xff" * 40), ([], 0))
        self.assertEqual(gb.parse_attlog(b""), ([], 0))

    def test_records_feed_scans_since(self):
        rec = lambda uid, t, p: gb.struct.pack("<H24sB4sB8s", uid, str(uid).encode(), 1, gb.encode_zk_time(t), p, b"")
        recs, _ = gb.parse_attlog(rec(5, self.T2, 0))
        self.assertEqual(gb.scans_since(recs, None), [{"zk_number": 5, "scanned_at": "2026-12-10T10:14:30+08:00", "punch": 0}])


class WL20Tests(unittest.TestCase):
    """Taft's WL20 (firmware 6.60): 22-byte records, reports 0 records, sends at most 32 KB per request."""
    SAMPLE = bytes.fromhex("02003200000000000000000001fe71b12e0000000000010031000000000000000000019f72b12e000000000001003100")

    def test_real_sample_from_taft(self):
        recs, size = gb.parse_attlog(self.SAMPLE, total=521510)
        self.assertEqual(size, 22)
        self.assertEqual([(r.user_id, str(r.timestamp)) for r in recs], [("2", "2024-05-15 21:49:50"), ("1", "2024-05-15 21:52:31")])

    @staticmethod
    def rec22(uid, t, punch=0):
        return gb.struct.pack("<H10sB4sB4s", uid, str(uid).encode(), 1, gb.encode_zk_time(t), punch, b"")

    def test_reads_the_newest_scans_in_32k_pieces(self):
        old = dt.datetime(2024, 5, 15, 21, 0)
        body = b"".join(self.rec22(2, old) for _ in range(5000))
        body += self.rec22(4, dt.datetime(2026, 12, 10, 9, 52)) + self.rec22(5, dt.datetime(2026, 12, 10, 10, 14))
        buf = gb.struct.pack("<I", len(body)) + body

        class FakeConn:
            _ZK__data = b"\x00" + gb.struct.pack("<I", len(buf))
            def _ZK__send_command(self, cmd, s, size): return {"status": True, "code": 0}
            def _ZK__read_chunk(self, start, size): return buf[start:start + min(size, 32768)]
            def free_data(self): pass

        import sys, types as T
        sys.modules.setdefault("zk", T.ModuleType("zk"))
        sys.modules["zk"].const = T.SimpleNamespace(CMD_DATA=1501, CMD_ATTLOG_RRQ=13)
        tc = gb.TimeClock("x", 4370, 0)
        raw, rec, total = tc._raw_attendance(FakeConn())
        self.assertEqual((rec, total), (22, len(body)))
        self.assertEqual(len(raw), gb.TimeClock.TAIL_RECORDS * 22)
        recs, _ = gb.parse_attlog(raw, total=total)
        self.assertEqual([(r.user_id, r.timestamp.hour, r.timestamp.minute) for r in recs[-2:]], [("4", 9, 52), ("5", 10, 14)])
        scans = gb.scans_since(recs, dt.datetime(2026, 12, 10, 4, 0, tzinfo=gb.MANILA))
        self.assertEqual([s["zk_number"] for s in scans], [4, 5])

    def test_device_sends_first_32k_at_once_then_the_rest(self):
        old = dt.datetime(2024, 5, 15, 21, 0)
        body = b"".join(self.rec22(2, old) for _ in range(23000)) + self.rec22(5, dt.datetime(2026, 12, 10, 10, 14))
        buf = gb.struct.pack("<I", len(body)) + body

        class FakeConn:                     # like Taft's WL20: CMD_DATA with only the first 32 KB
            _ZK__data = buf[:32768]
            _ZK__tcp_length = 32768 + 8
            def _ZK__send_command(self, cmd, s, size): return {"status": True, "code": 1501}
            def _ZK__read_chunk(self, start, size): return buf[start:start + min(size, 32768)]
            def free_data(self): pass

        import sys, types as T
        sys.modules.setdefault("zk", T.ModuleType("zk"))
        sys.modules["zk"].const = T.SimpleNamespace(CMD_DATA=1501, CMD_ATTLOG_RRQ=13)
        tc = gb.TimeClock("x", 4370, 0)
        raw, rec, total = tc._raw_attendance(FakeConn())
        recs, _ = gb.parse_attlog(raw, total=total)
        self.assertEqual((rec, recs[-1].user_id, recs[-1].timestamp.hour), (22, "5", 10))
        self.assertIn("sent 32768 bytes at once", tc.note)


class ScanWindowTests(unittest.TestCase):
    NOW = dt.datetime(2026, 12, 10, 9, 30, tzinfo=gb.MANILA)

    def test_first_run_reads_today_only(self):
        self.assertEqual(gb.scan_window_start(None, None, self.NOW), dt.datetime(2026, 12, 10, 0, 0, tzinfo=gb.MANILA))

    def test_after_that_from_the_last_scan(self):
        self.assertEqual(gb.scan_window_start("2026-12-10T09:20:00+08:00", None, self.NOW), dt.datetime(2026, 12, 10, 9, 10, tzinfo=gb.MANILA))

    def test_never_before_the_start_date(self):
        start = dt.datetime(2026, 12, 14, 4, 0, tzinfo=gb.MANILA)
        self.assertEqual(gb.scan_window_start(None, start, self.NOW), start)
        self.assertEqual(gb.scan_window_start("2026-12-10T09:20:00+08:00", start, self.NOW), start)


class BridgeTests(unittest.TestCase):
    def test_prints_jobs_and_reports_back(self):
        fp = FakePrinter()
        br = gb.Bridge.__new__(gb.Bridge)
        br.printer = gb.Printer("127.0.0.1", fp.port)
        br.system = StubSystem([{"id": "j1", "kind": "receipt", "payload": RECEIPT, "open_drawer": True},
                                {"id": "j2", "kind": "drawer", "payload": {"lines": []}, "open_drawer": True}])
        self.assertEqual(br.print_jobs(), 2)
        for _ in range(20):
            if len(fp.received) >= 2:
                break
            threading.Event().wait(0.1)
        self.assertIn(gb.drawer_kick(2), fp.received[0])
        self.assertIn(b"ORDER SUMMARY", fp.received[0])
        done = [a for n, a in br.system.calls if n == "bridge_job_done"]
        self.assertEqual([d["p_ok"] for d in done], [True, True])
        self.assertEqual(br.printer.status(), ("ok", None))

    def test_printing_paused_takes_no_jobs_but_still_beats(self):
        br = gb.Bridge.__new__(gb.Bridge)
        br.printer = gb.Printer("127.0.0.1", 9)
        br.system = StubSystem([{"id": "j1", "kind": "receipt", "payload": RECEIPT, "open_drawer": True}])
        br.printing, br.clock, br.info = False, None, {}
        br.state, br.state_file, br.import_from = {}, None, None
        br.cfg = gb.configparser.ConfigParser(); br.cfg.read_dict({"timing": {"print_every_s": "2", "scan_every_s": "60"}})
        br.run(once=True)
        names = [n for n, _ in br.system.calls]
        self.assertNotIn("bridge_next_jobs", names)          # no job is taken, so nothing prints or opens the drawer
        self.assertIn("bridge_heartbeat", names)
        self.assertEqual(br.info["printer"], "paused")

    def test_unreachable_printer_is_reported(self):
        br = gb.Bridge.__new__(gb.Bridge)
        s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()   # nothing listening
        br.printer = gb.Printer("127.0.0.1", port, timeout=1)
        br.system = StubSystem([{"id": "j1", "kind": "receipt", "payload": RECEIPT, "open_drawer": False}])
        br.print_jobs()
        done = [a for n, a in br.system.calls if n == "bridge_job_done"][0]
        self.assertFalse(done["p_ok"])
        self.assertIn("not reachable", done["p_error"])
        self.assertEqual(br.printer.status()[0], "error")


if __name__ == "__main__":
    unittest.main()


class NoPauseTests(unittest.TestCase):
    """BRIDGE-2: reading the time clock never pauses it, and after the first direct read the library's full read is skipped."""
    def test_read_never_disables(self):
        calls = []

        class FakeConn:
            def enable_device(self): calls.append("enable")
            def disable_device(self): calls.append("disable")
            def get_attendance(self): calls.append("pyzk"); return []
            def get_time(self): return dt.datetime(2026, 12, 16, 16, 0)
            def disconnect(self): calls.append("bye")

        clock = gb.TimeClock("192.168.1.17", 4370, 0)
        clock._connect = lambda: FakeConn()
        rec = types.SimpleNamespace(user_id="5", timestamp=dt.datetime(2026, 12, 16, 15, 5), punch=0)
        clock._raw_attendance = lambda conn: (b"x", 22, 22)
        orig = gb.parse_attlog
        gb.parse_attlog = lambda raw, hint=0, users=None, total=0: ([rec], 22)
        try:
            r1, _ = clock.read()
            r2, _ = clock.read()
        finally:
            gb.parse_attlog = orig
        self.assertEqual(len(r1), 1); self.assertEqual(len(r2), 1)
        self.assertNotIn("disable", calls)
        self.assertEqual(calls.count("pyzk"), 1)          # only the first read tries the library
        self.assertEqual(calls.count("enable"), 2)        # switched on at every read, in case it was left paused


class EmptyLogTests(unittest.TestCase):
    """BRIDGE-2b: a time clock whose attendance log was just cleared refuses to prepare the list; that is 'no scans', not an error."""
    def test_refused_prepare_is_empty(self):
        clock = gb.TimeClock("192.168.1.17", 4370, 0)
        conn = types.SimpleNamespace(_ZK__send_command=lambda *a, **k: {"status": False}, free_data=lambda: None)
        self.assertEqual(clock._raw_attendance(conn), (b"", 0, 0))
        self.assertIn("empty", clock.note)

    def test_read_with_empty_log(self):
        class FakeConn:
            def enable_device(self): pass
            def get_attendance(self): return []
            def _ZK__send_command(self, *a, **k): return {"status": False}
            def free_data(self): pass
            def get_time(self): return dt.datetime(2026, 12, 16, 20, 40)
            def disconnect(self): pass
        clock = gb.TimeClock("192.168.1.17", 4370, 0)
        clock._connect = lambda: FakeConn()
        clock.direct_ok = True
        recs, _ = clock.read()
        self.assertEqual(recs, [])
        self.assertTrue(clock.direct_ok)   # stays on the direct read for when scans come back
