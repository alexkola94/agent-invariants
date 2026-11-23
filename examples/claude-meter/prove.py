"""Prove the rules can fail: break a temp copy of the meter five ways and expect red each time.

Usage: python prove.py <folder with openai_meter.py> <folder with its catalogs and budget_warnings.py>
"""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).parent
MARK = "class AnthropicLedger:"
BUGS = {
    "I1 ignores open holds": [(
        "charge = lambda r: r['actual'] if r['state'] == 'settled' else r['held']",
        "charge = lambda r: r['actual'] or 0")],
    "I1 checks budget before the lock": [(
        "con.execute('BEGIN IMMEDIATE')\n            try:\n                p, totals = self.ready(con, now)",
        "p, totals = self.ready(con, now)\n            con.execute('BEGIN IMMEDIATE')\n            try:")],
    "I2 retry without idempotency key": [(
        "key = hashlib.sha256(encode([request_id, digest])).hexdigest() if request_id else None",
        "key = None")],
    "I3 failed call releases its hold": [
        ("state = 'settled' if rejected else 'bounded_unknown' if retryable else 'uncertain'",
         "state = 'settled' if rejected or retryable else 'uncertain'"),
        ("0 if rejected else None", "0 if rejected or retryable else None")],
    "I3 uncertain charge does not halt": [(
        "'halt': bool(con.execute(\"SELECT 1 FROM anthropic_calls WHERE state='uncertain' LIMIT 1\").fetchone())",
        "'halt': False")],
}


def run_rules(folder):
    env = {**os.environ, "METER_DIR": str(folder), "PYTHONDONTWRITEBYTECODE": "1"}
    command = [sys.executable, "-m", "unittest", "discover", "-s", "invariants/tests", "-p", "test_*.py"]
    return subprocess.run(command, cwd=HERE, env=env, capture_output=True, text=True, timeout=600)


def failed_tests(output):
    return sorted({line.split()[1] for line in output.splitlines() if line.startswith(("FAIL:", "ERROR:"))})


def main(meter_dir, catalog_dir):
    source = (Path(meter_dir) / "openai_meter.py").read_text(encoding="utf-8")
    head, tail = source.split(MARK, 1)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
        folder = Path(temp)
        for name in ("openai-models.json", "anthropic-models.json", "budget_warnings.py"):
            shutil.copy(Path(catalog_dir) / name, folder / name)
        target = folder / "openai_meter.py"
        target.write_text(source, encoding="utf-8")
        clean = run_rules(folder)
        print(f"{'PASS' if clean.returncode == 0 else 'FAIL'}  unbroken meter")
        if clean.returncode:
            print(clean.stderr[-3000:])
            return 1
        missed = 0
        for name, edits in BUGS.items():
            broken = tail
            for old, new in edits:
                if broken.count(old) != 1:
                    raise SystemExit(f"bug '{name}' no longer applies to this meter: {old[:50]}")
                broken = broken.replace(old, new)
            target.write_text(head + MARK + broken, encoding="utf-8")
            result = run_rules(folder)
            # A crash from a missing dependency is not a caught bug; only a broken rule counts.
            caught = result.returncode != 0 and "AssertionError" in result.stderr
            missed += not caught
            print(f"{'CAUGHT' if caught else 'MISSED'}  {name}  {', '.join(failed_tests(result.stderr))}")
    return 1 if missed else 0


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit(__doc__)
    raise SystemExit(main(sys.argv[1], sys.argv[2]))
