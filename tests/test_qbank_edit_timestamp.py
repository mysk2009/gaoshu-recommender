# -*- coding: utf-8 -*-
"""Regression checks for content edits changing the lightweight qbank version."""
import os
import shutil
import tempfile
import unittest


TEST_DATA_DIR = tempfile.mkdtemp(prefix="gaoshu-qbank-edit-version-")
os.environ["GS_DATA_DIR"] = TEST_DATA_DIR
os.environ["DB_PATH"] = os.path.join(TEST_DATA_DIR, "questions.db")

from app import db  # noqa: E402


def tearDownModule():
    shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)


class QbankEditVersionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()
        cls.kp = next(iter(db.load_kps()))

    def _insert_question(self, qid, updated_at):
        db.insert_question({
            "id": qid,
            "stem": "edit version original %s" % qid,
            "answer": "1",
            "solution": ["original solution"],
            "kp_main": self.kp,
            "level": 2,
            "type": "calc",
            "source": "qbank-version-regression",
            "proof_state": "rendered",
            "updated_at": updated_at,
        })

    def test_fast_content_edit_advances_timestamp_and_version(self):
        qid = "TEST-QBANK-EDIT-FAST"
        original_time = db.now_str()
        self._insert_question(qid, original_time)
        before = db.qbank_version()

        saved = db.update_question(
            qid,
            {"answer": "2", "level": 4},
            actor="test",
            role="admin",
        )
        after = db.qbank_version()

        self.assertEqual(saved["answer"], "2")
        self.assertEqual(saved["level"], 4)
        self.assertNotEqual(saved["updated_at"], original_time)
        self.assertGreater(saved["updated_at"], original_time)
        self.assertEqual(after["count"], before["count"])
        self.assertNotEqual(after["version"], before["version"])

    def test_edit_advances_timestamp_even_if_legacy_time_is_in_future(self):
        qid = "TEST-QBANK-EDIT-FUTURE"
        original_time = "2999-01-01 00:00:00"
        self._insert_question(qid, original_time)
        before = db.qbank_version()

        saved = db.update_question(
            qid,
            {"solution": ["updated solution"]},
            actor="test",
            role="admin",
        )
        after = db.qbank_version()

        self.assertEqual(saved["solution"], ["updated solution"])
        self.assertGreater(saved["updated_at"], original_time)
        self.assertNotEqual(after["version"], before["version"])


if __name__ == "__main__":
    unittest.main()
