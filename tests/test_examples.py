import json
import os
import sys
import unittest

ROOT = os.path.join(os.path.dirname(__file__), "..")
sys.path.insert(0, os.path.join(ROOT, "backend"))
from compiler import compile_source

with open(os.path.join(ROOT, "src", "examples.json")) as f:
    EXAMPLES = json.load(f)

class TestExamples(unittest.TestCase):
    def test_count_matches_contract(self):
        self.assertTrue(3 <= len(EXAMPLES) <= 5)

    def test_required_fields(self):
        for ex in EXAMPLES:
            with self.subTest(example=ex.get("name")):
                for key in ("name", "opt", "exercise", "source"):
                    self.assertIn(key, ex)
                self.assertIn(ex["opt"], ("O0", "O2"))
                self.assertIsInstance(ex["source"], list)

    def test_every_example_compiles_at_both_levels(self):
        for ex in EXAMPLES:
            src = "\n".join(ex["source"]) + "\n"
            for opt in ("O0", "O2"):
                with self.subTest(example=ex["name"], opt=opt):
                    r = compile_source(src, opt)
                    self.assertTrue(r["success"], r.get("diagnostics"))
                    for ins in r["instructions"]:
                        self.assertEqual(ins["decode_status"], "supported")

if __name__ == "__main__":
    unittest.main()