# -*- coding: utf-8 -*-
"""Regression tests for long-running import preview review workflows."""
import os
import shutil
import tempfile
import time
import unittest
import uuid
from unittest import mock

from fastapi import HTTPException


TEST_DATA_DIR = tempfile.mkdtemp(prefix="gaoshu-preview-recovery-")
os.environ["GS_DATA_DIR"] = TEST_DATA_DIR
os.environ["DB_PATH"] = os.path.join(TEST_DATA_DIR, "test-questions.db")

from app import db, routes_admin  # noqa: E402


def tearDownModule():
    shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)


class ImportPreviewRecoveryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()

    def _create_preview(self, token, created_at):
        kp = next(iter(db.load_kps()))
        qid = "PREVIEW-RECOVERY-%s" % uuid.uuid4().hex
        question = {
            "id": qid,
            "stem": "计算 1+1 的值。%s" % qid,
            "answer": "2",
            "solution": ["直接相加可得 1+1=2。"],
            "kp_main": kp,
            "level": 1,
            "type": "calc",
            "source": "preview-recovery-test",
            "options": [],
            "images": [],
        }
        item = {
            "line": 1,
            "status": "pass",
            "qid": qid,
            "stem": question["stem"],
            "answer": question["answer"],
            "solution": question["solution"],
            "kp_main": kp,
            "level": 1,
            "type": "calc",
            "reason": "",
            "options": [],
            "images": [],
        }
        db.create_import_preview(
            token,
            "preview-test-admin",
            "review-queue.csv",
            {1: question},
            created_at=created_at,
            items=[item],
            kps=[kp],
        )

    def _commit(self, token):
        return routes_admin.admin_import_commit(
            routes_admin.ImportCommitIn(token=token, lines=[1]),
            x_admin_token="preview-test-admin",
            authorization=None,
        )

    def test_preview_survives_more_than_ten_minutes_and_can_only_commit_once(self):
        self.assertEqual(
            routes_admin.PREVIEW_TTL_SECONDS,
            db.IMPORT_PREVIEW_RETENTION_SECONDS,
        )
        self.assertEqual(routes_admin.PREVIEW_TTL_SECONDS, 24 * 60 * 60)
        token = "preview-long-review-%s" % uuid.uuid4().hex
        self._create_preview(token, time.time() - 11 * 60)

        with mock.patch.object(
            routes_admin,
            "require_admin_or_teacher",
            return_value={"role": "admin", "actor": "preview-test-admin"},
        ):
            restored = routes_admin.admin_get_import_preview(
                token,
                x_admin_token="preview-test-admin",
                authorization=None,
            )
            result = self._commit(token)

        self.assertEqual(restored["token"], token)
        self.assertEqual(result["ok"], 1)

        with (
            mock.patch.object(
                routes_admin,
                "require_admin_or_teacher",
                return_value={"role": "admin", "actor": "preview-test-admin"},
            ),
            self.assertRaises(HTTPException) as raised,
        ):
            self._commit(token)

        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(raised.exception.detail["code"], "preview_used")
        self.assertFalse(raised.exception.detail["recoverable"])

    def test_expired_unused_preview_is_recoverable_without_reimporting_file(self):
        token = "preview-expired-%s" % uuid.uuid4().hex
        old_created_at = time.time() - 2
        self._create_preview(token, old_created_at)

        with (
            mock.patch.object(routes_admin, "PREVIEW_TTL_SECONDS", 1),
            mock.patch.object(
                routes_admin,
                "require_admin_or_teacher",
                return_value={"role": "admin", "actor": "preview-test-admin"},
            ),
        ):
            with self.assertRaises(HTTPException) as expired:
                routes_admin.admin_get_import_preview(
                    token,
                    x_admin_token="preview-test-admin",
                    authorization=None,
                )
            self.assertEqual(expired.exception.status_code, 410)
            self.assertEqual(expired.exception.detail["code"], "preview_expired")
            self.assertTrue(expired.exception.detail["recoverable"])
            self.assertIn("重新加载预览", expired.exception.detail["message"])

            reloaded = routes_admin.admin_reload_import_preview(
                token,
                x_admin_token="preview-test-admin",
                authorization=None,
            )
            self.assertGreater(reloaded["created_at"], old_created_at)
            result = self._commit(token)

        self.assertEqual(result["ok"], 1)

    def test_pruned_preview_requires_reimport_instead_of_recovery(self):
        token = "preview-missing-%s" % uuid.uuid4().hex
        now = time.time()
        self._create_preview(token, now - 60)
        db.prune_import_previews(older_than_seconds=1, now=now)

        with mock.patch.object(
            routes_admin,
            "require_admin_or_teacher",
            return_value={"role": "admin", "actor": "preview-test-admin"},
        ):
            with self.assertRaises(HTTPException) as missing:
                routes_admin.admin_reload_import_preview(
                    token,
                    x_admin_token="preview-test-admin",
                    authorization=None,
                )

        self.assertEqual(missing.exception.status_code, 404)
        self.assertEqual(missing.exception.detail["code"], "preview_missing")
        self.assertFalse(missing.exception.detail["recoverable"])
        self.assertIn("重新导入", missing.exception.detail["message"])


if __name__ == "__main__":
    unittest.main()
