# -*- coding: utf-8 -*-
"""Regression tests for importing questions that were soft-deleted."""
import os
import shutil
import tempfile
import unittest
import uuid


TEST_DATA_DIR = tempfile.mkdtemp(prefix="gaoshu-upsert-deleted-")
os.environ["DB_PATH"] = os.path.join(TEST_DATA_DIR, "test-questions.db")

from app import db  # noqa: E402


def tearDownModule():
    shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)


class UpsertDeletedQuestionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()

    def _counts(self):
        with db.conn() as c:
            row = c.execute(
                "SELECT COUNT(*) AS total, "
                "SUM(CASE WHEN deleted_at IS NULL THEN 1 ELSE 0 END) AS active, "
                "SUM(CASE WHEN deleted_at IS NOT NULL THEN 1 ELSE 0 END) AS deleted "
                "FROM questions"
            ).fetchone()
        return row["total"], row["active"], row["deleted"]

    def _question(self, stem, kp, qid=None, answer="旧答案"):
        return {
            "id": qid or "GS1-01-%04d" % (uuid.uuid4().int % 10000),
            "stem": stem,
            "options": [],
            "answer": answer,
            "solution": ["旧解析"],
            "kp_main": kp,
            "kp_rel": [],
            "level": 1,
            "type": "calc",
            "source": "deleted-upsert-test",
            "proof_state": "pending",
            "images": [],
        }

    def test_deleted_question_is_restored_instead_of_reported_duplicate(self):
        kp = next(iter(db.load_kps()))
        stem = "删除后重新导入 %s" % uuid.uuid4().hex
        question = self._question(stem, kp)

        created, hit_id = db.upsert_question(question, with_hit=True)
        self.assertTrue(created)
        db.soft_delete_question(hit_id)
        before = self._counts()

        reimport = self._question(stem, kp, qid=hit_id, answer="新答案")
        created, reimported_id = db.upsert_question(reimport, with_hit=True)

        self.assertTrue(created)
        self.assertEqual(reimported_id, hit_id)
        restored = db.get_question(hit_id)
        self.assertIsNone(restored["deleted_at"])
        self.assertEqual(restored["answer"], "新答案")
        self.assertEqual(
            self._counts(),
            (before[0], before[1] + 1, before[2] - 1),
        )

    def test_deleted_stem_and_kp_do_not_match_dedup_when_id_differs(self):
        kp = next(iter(db.load_kps()))
        stem = "已删除仍判重 %s" % uuid.uuid4().hex
        original = self._question(stem, kp)
        created, original_id = db.upsert_question(original, with_hit=True)
        self.assertTrue(created)
        db.soft_delete_question(original_id)
        before = self._counts()

        second = self._question(stem, kp, qid=original_id[:-4] + "9999")
        while second["id"] == original_id:
            second["id"] = second["id"][:-4] + "9998"
        created, new_id = db.upsert_question(second, with_hit=True)

        self.assertTrue(created)
        self.assertNotEqual(new_id, original_id)
        self.assertIsNotNone(db.get_question(original_id)["deleted_at"])
        self.assertIsNone(db.get_question(new_id)["deleted_at"])
        self.assertEqual(
            self._counts(),
            (before[0] + 1, before[1] + 1, before[2]),
        )

    def test_active_duplicate_still_reports_the_matching_question_id(self):
        kp = next(iter(db.load_kps()))
        stem = "未删除仍需判重 %s" % uuid.uuid4().hex
        original = self._question(stem, kp)
        created, original_id = db.upsert_question(original, with_hit=True)
        self.assertTrue(created)
        before = self._counts()

        duplicate = self._question(stem, kp, qid=original_id[:-4] + "8888")
        while duplicate["id"] == original_id:
            duplicate["id"] = duplicate["id"][:-4] + "8887"
        created, hit_id = db.upsert_question(duplicate, with_hit=True)

        self.assertFalse(created)
        self.assertEqual(hit_id, original_id)
        self.assertEqual(self._counts(), before)

    def test_deleted_id_collision_does_not_block_different_question(self):
        kp = next(iter(db.load_kps()))
        old = self._question("已删除旧题 %s" % uuid.uuid4().hex, kp)
        created, old_id = db.upsert_question(old, with_hit=True)
        self.assertTrue(created)
        db.soft_delete_question(old_id)

        new = self._question("题号碰撞新题 %s" % uuid.uuid4().hex, kp, qid=old_id)
        created, new_id = db.upsert_question(new, with_hit=True)

        self.assertTrue(created)
        self.assertNotEqual(new_id, old_id)
        self.assertIsNotNone(db.get_question(old_id)["deleted_at"])
        self.assertIsNone(db.get_question(new_id)["deleted_at"])


if __name__ == "__main__":
    unittest.main()
