"""Offline production lifecycle and accounting."""
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import production
from progress import Progress


class Accounting(unittest.TestCase):
    def test_partial_cost_and_cache_reads(self):
        progress = Progress()
        progress.feed(b'{"type":"result","total_cost_usd":0.42,"usage":{"cache_read_input_tokens":9}}\n')
        job = dict(runId="one", created="2026-01-01T10:00:00+00:00", tokens=progress.tokens())
        production.finish(job, progress, "2026-01-01T10:00:09+00:00")
        stats = production.summary([job, dict(runId="one", status="failed")])
        self.assertEqual(stats["reportedUSD"], .42)
        self.assertEqual(stats["costsReported"], 1)
        self.assertEqual(stats["elapsedSeconds"], 9)
        self.assertEqual(stats["tokens"]["cacheRead"], 9)
        self.assertIsNone(production.summary([dict(runId="one")])["reportedUSD"])
