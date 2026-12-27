import unittest
from app.services.wholesale_condition_evidence import listing_condition_evidence

class ConditionEvidenceTest(unittest.TestCase):
    def test_explicit_listing_claims_and_conflict(self):
        for text, expected in [
            ("Fixer upper. Needs major repairs.", "repair"),
            ("Recently renovated, move-in ready.", "renovated"),
            ("Recently renovated. Fire damage in rear room.", "mixed"),
            ("Modern architecture and an as-is sale.", "unknown"),
            ("No repairs needed. Could be fully renovated.", "unknown"),
            ("No fire damage. Possible structural damage.", "unknown"),
            ("Nearby fully renovated properties.", "unknown"),
            ("Pre-foreclosure sale.", "unknown"),
            ("", "unknown"),
        ]:
            result=listing_condition_evidence({"remarks":text})
            self.assertEqual(result["status"],expected,text)
            self.assertEqual(result["basis"],"listing_claims_only")
            self.assertTrue(all(item["source"]=="listing remarks" for item in result["claims"]))
        self.assertEqual(listing_condition_evidence({})["claims"],[])
