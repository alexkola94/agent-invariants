"""Property tests for the Claude ledger. METER_DIR holds openai_meter.py and its two model catalogs."""
import datetime as dt
import json
import os
import sqlite3
import sys
import tempfile
import threading
import unittest
from pathlib import Path

from hypothesis import given, settings
from hypothesis import strategies as st

sys.path.insert(0, os.environ["METER_DIR"])
import openai_meter as meter  # noqa: E402

MODEL = "claude-haiku-5-5"
RUNS = settings(max_examples=40, deadline=None, database=None)
amounts = st.integers(1, 8000)  # stays below the long-context price threshold


def make_ledger(folder, grant, daily, monthly):
    now = dt.datetime.now(dt.timezone.utc)
    start, end = (now - dt.timedelta(days=1)).isoformat(), (now + dt.timedelta(days=20)).isoformat()
    policy = {
        "schema_version": 1, "monthly_micro_usd": 1_000_000, "operating_micro_usd": 1_000_000,
        "sol_micro_usd": 1_000_000, "daily_micro_usd": 1_000_000, "grant_id": "openai-test",
        "grant_micro_usd": 1_000_000, "credit_confirmed_at": start, "valid_until": end,
        "anthropic": {"enabled": True, "grant_id": "claude-test", "credit_source": "test",
                      "grant_micro_usd": grant, "daily_micro_usd": daily, "monthly_micro_usd": monthly,
                      "credit_confirmed_at": start, "valid_until": end},
    }
    path = Path(folder) / "ledger.db"
    return meter.AnthropicLedger(meter.Ledger(path, policy, recover_sent=False)), path


def rows(path):
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        return con.execute("SELECT * FROM anthropic_calls").fetchall()
    finally:
        con.close()


def committed(path):
    """Read straight from the database, so a bug in the meter's own totals cannot hide."""
    return sum(r["actual"] if r["state"] == "settled" else r["held"] for r in rows(path))


def settle(ledger, ident, held, share):
    tokens = int(held * share * 10)  # Haiku input is 0.10 micro-USD per token
    usage = {"input_tokens": tokens, "output_tokens": 0}
    message = {"type": "message", "id": "msg_test", "model": MODEL, "usage": usage}
    ledger.finish(ident, message, meter.NativeReply(json.dumps(message).encode()))


def try_reserve(ledger, bound, digest="payload", request_id=None):
    try:
        return ledger.reserve(MODEL, bound, digest, request_id)
    except meter.AnthropicError:
        return None


class BudgetRule(unittest.TestCase):
    @RUNS
    @given(grant=st.integers(5000, 40000), daily=st.integers(5000, 40000), monthly=st.integers(5000, 40000),
           steps=st.lists(st.tuples(amounts, st.sampled_from(["open", "settle", "retryable", "rejected"]),
                                    st.floats(0, 1)), min_size=1, max_size=14))
    def test_any_order_stays_inside_every_limit(self, grant, daily, monthly, steps):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            ledger, path = make_ledger(folder, grant, daily, monthly)
            for bound, ending, share in steps:
                ident = try_reserve(ledger, bound)
                if ident and ending == "settle":
                    settle(ledger, ident, bound, share)
                elif ident and ending == "retryable":
                    ledger.failed(ident, retryable=True)
                elif ident and ending == "rejected":
                    ledger.failed(ident, rejected=True)
                self.assertLessEqual(committed(path), min(grant, daily, monthly))

    def test_simultaneous_calls_cannot_overspend(self):
        for _ in range(5):
            with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
                ledger, path = make_ledger(folder, 10_000, 10_000, 10_000)
                gate = threading.Barrier(8)

                def call():
                    gate.wait()
                    try_reserve(ledger, 3000)

                threads = [threading.Thread(target=call) for _ in range(8)]
                for thread in threads:
                    thread.start()
                for thread in threads:
                    thread.join()
                self.assertLessEqual(committed(path), 10_000)


class NoDoubleChargeRule(unittest.TestCase):
    @RUNS
    @given(bound=amounts, finished=st.booleans(), retries=st.integers(1, 4))
    def test_a_retry_opens_no_new_charge(self, bound, finished, retries):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            ledger, path = make_ledger(folder, 40_000, 40_000, 40_000)
            ident = ledger.reserve(MODEL, bound, "payload", "request-0001")
            if finished:
                settle(ledger, ident, bound, 0.5)
            before = committed(path)
            for _ in range(retries):
                try_reserve(ledger, bound, "payload", "request-0001")
            self.assertEqual(len(rows(path)), 1)
            self.assertEqual(committed(path), before)


class UnknownChargeRule(unittest.TestCase):
    @RUNS
    @given(bound=amounts)
    def test_an_unknown_charge_stays_held(self, bound):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            ledger, path = make_ledger(folder, 40_000, 40_000, 40_000)
            ledger.failed(ledger.reserve(MODEL, bound, "first"), retryable=True)
            self.assertEqual(committed(path), bound)
            ledger.failed(ledger.reserve(MODEL, bound, "second"))
            self.assertEqual(committed(path), bound * 2)

    @RUNS
    @given(bound=amounts)
    def test_an_uncertain_charge_stops_new_calls(self, bound):
        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
            ledger, path = make_ledger(folder, 40_000, 40_000, 40_000)
            ledger.failed(ledger.reserve(MODEL, bound, "first"))
            self.assertIsNone(try_reserve(ledger, 1, "second"))
            self.assertEqual(len(rows(path)), 1)


if __name__ == "__main__":
    unittest.main()
