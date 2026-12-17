#!/usr/bin/env python3
"""Exercise the index snapshot comparison with synthetic catalog metadata."""
import csv
from pathlib import Path
import subprocess
import tempfile
import unittest


class IndexComparison(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.before = Path(directory.name) / "before.csv"
        self.after = Path(directory.name) / "after.csv"
        self.row = dict(captured_at="2026-01-01 10:00:00+00", cluster_id="fixture", datname="test",
                        datid=10, started_at="2026-01-01 09:00:00+00", stats_reset="", migration=88,
                        table_name="items", index_name="items_due", indexrelid=11, filenode=12,
                        indisunique="f", indisvalid="t", size_bytes=8192, idx_scan=10)
        self.write(self.before, self.row)

    def write(self, path, *rows):
        with path.open("w", newline="") as output:
            writer = csv.DictWriter(output, fieldnames=self.row)
            writer.writeheader()
            writer.writerows(rows)

    def compare(self, **changes):
        row = dict(self.row, captured_at="2026-01-02 10:00:00+00", idx_scan=15)
        self.write(self.after, row | changes)
        return subprocess.run(["scripts/compare-postgres-indexes", self.before, self.after],
                              capture_output=True, text=True)

    def test_scans_and_size(self):
        result = self.compare()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines()[1], "5,8192,items_due,items,f")
        self.assertIn("Zero scans alone", self.compare(idx_scan=10).stderr)

    def test_rejects_noncomparable_windows(self):
        for key, value in dict(cluster_id="other", datid=17, started_at="2026-01-01 12:00:00+00",
                               captured_at=self.row["captured_at"], stats_reset="2026-01-01 11:00:00+00",
                               migration=89, index_name="new", indexrelid=13, filenode=21, idx_scan=9,
                               indisvalid="f").items():
            with self.subTest(key=key):
                result = self.compare(**{key: value})
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, "")


if __name__ == "__main__":
    unittest.main()
