import importlib.util
import json
from pathlib import Path
import unittest
import uuid

spec = importlib.util.spec_from_file_location('paid_cost_audit', Path(__file__).resolve().parents[1] / 'scripts/audit-paid-eros-costs.py')
audit = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audit)


class PaidErosCostAuditTests(unittest.TestCase):
    def test_identity_matches_eros_uuid_v5(self):
        periods = audit.paid_periods(json.dumps(['synthetic-user', 1000, 2000]))
        self.assertEqual(periods, [(str(uuid.uuid5(audit.USER_NAMESPACE, 'synthetic-user')), 1000, 2000)])
        sql = audit.usage_sql(periods)
        self.assertNotIn('synthetic-user', sql)
        self.assertIn('EXISTS (SELECT 1 FROM periods', sql)
        self.assertIn('usage', sql)
        self.assertIn('priced_generations', sql)

    def test_invalid_periods_fail_closed(self):
        for row in [['user', 2, 1], ['user', '1', 2], ['', 1, 2], ['user', True, 2]]:
            with self.assertRaises(RuntimeError):
                audit.paid_periods(json.dumps(row))
        with self.assertRaises(RuntimeError):
            audit.usage_sql([])

    def test_duplicate_periods_do_not_duplicate_generation_join(self):
        period = audit.paid_periods(json.dumps(['synthetic-user', 1000, 2000]))
        sql = audit.usage_sql(period * 2)
        self.assertIn('EXISTS (SELECT 1 FROM periods', sql)
        self.assertNotIn('JOIN periods', sql)

    def test_all_generation_audit_includes_non_session_work_without_exposing_content(self):
        sql = audit.all_generation_usage_sql()
        self.assertIn('engine.llm_generations', sql)
        self.assertIn('priced_generations', sql)
        self.assertNotIn('session_id', sql)
        self.assertNotIn('content', sql)


if __name__ == '__main__':
    unittest.main()
