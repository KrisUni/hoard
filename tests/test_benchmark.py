import unittest

from tools.benchmark import compare


class Benchmark(unittest.TestCase):
    def setUp(self):
        row = dict(case="hood", trial="1", source="same", brief="shorter", model="model", pricing="list",
                   accepted=True, untouched=True, geometry=4, texture=3)
        self.a = dict(row, side="hoard", attempts=[dict(status="stopped",providerUSD=.5,elapsedSeconds=30),
                                                  dict(status="ready",providerUSD=.6,elapsedSeconds=40)])
        self.b = dict(row, side="one-shot", attempts=[dict(providerUSD=1,elapsedSeconds=50)])

    def test_includes_retries_and_excludes_regressions_from_acceptance(self):
        result = compare([self.a,dict(self.b,untouched=False)])
        self.assertEqual(result["medianPairedDeltaUSD"],.1)
        self.assertEqual(result["hoard"]["medians"]["seconds"],70)
        self.assertEqual(result["hoard"]["usdPerAccepted"],1.1)
        self.assertIsNone(result["one-shot"]["usdPerAccepted"])

    def test_refuse_mismatches_and_partial_costs(self):
        for row in (dict(self.a,source="other"),dict(self.a,brief="longer"),dict(self.a,attempts=[{}]),
                    dict(self.a,attempts=[dict(providerUSD=None,elapsedSeconds=0)]),self.b):
            with self.assertRaises(ValueError):
                compare([row,self.b])
