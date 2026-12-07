# -*- coding: utf-8 -*-
"""Regression checks for review editing, autotag credentials, and qbank versions."""
import os
import shutil
import tempfile
import unittest
import warnings
from unittest import mock


TEST_DATA_DIR = tempfile.mkdtemp(prefix="gaoshu-review-qbank-")
os.environ["GS_DATA_DIR"] = TEST_DATA_DIR
os.environ["DB_PATH"] = os.path.join(TEST_DATA_DIR, "test-questions.db")
for _name in ("TAG_KEY", "TAG_BASE", "TAG_MODEL"):
    os.environ.pop(_name, None)
warnings.filterwarnings("ignore", category=ResourceWarning)

from app import ai, db, routes_admin  # noqa: E402


def tearDownModule():
    shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)


class ReviewEditingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()

    def test_manual_patch_saves_all_editable_fields(self):
        kp = next(iter(db.load_kps()))
        qid = "TEST-REVIEW-MANUAL-1"
        db.insert_question({
            "id": qid,
            "stem": "原始题干",
            "answer": "原答案",
            "solution": ["原解析"],
            "kp_main": kp,
            "level": 2,
            "type": "calc",
            "source": "regression",
            "proof_state": "pending",
        })
        body = routes_admin.PatchIn(
            stem="修改后的题干",
            answer="修改后的答案",
            solution=["第一步", "第二步"],
            kp_main=kp,
            level=4,
        )
        with mock.patch.object(
            routes_admin.auth,
            "require_editor",
            return_value={"role": "admin", "actor": "test"},
        ):
            result = routes_admin.patch_question(
                qid,
                body,
                authorization=None,
                x_admin_token="test-admin",
            )

        saved = db.get_question(qid)
        self.assertEqual(result["message"], "已更新，学生那头立刻生效；本次改动已记录")
        self.assertEqual(saved["stem"], "修改后的题干")
        self.assertEqual(saved["answer"], "修改后的答案")
        self.assertEqual(saved["solution"], ["第一步", "第二步"])
        self.assertEqual(saved["kp_main"], kp)
        self.assertEqual(saved["level"], 4)


class AutotagCredentialTests(unittest.TestCase):
    def setUp(self):
        self.question = {
            "id": "TEST-AUTOTAG-1",
            "stem": "求极限 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$",
        }

    def test_request_headers_override_tag_environment(self):
        calls = []

        def fake_chat(messages, key, base, model, **kwargs):
            calls.append((messages, key, base, model, kwargs))
            return '{"kp":"极限","level":1,"confidence":0.93,"reason":"直接匹配"}'

        with (
            mock.patch.dict(os.environ, {
                "TAG_KEY": "environment-key",
                "TAG_BASE": "https://environment.example/v1",
                "TAG_MODEL": "environment-model",
            }),
            mock.patch.object(routes_admin, "require_admin_or_teacher", return_value={}),
            mock.patch.object(routes_admin.db, "load_kps", return_value={"极限": {}}),
            mock.patch.object(
                routes_admin.db,
                "get_question",
                side_effect=lambda qid: self.question if qid == self.question["id"] else None,
            ),
            mock.patch.object(ai, "_post_chat", side_effect=fake_chat),
        ):
            result = routes_admin.autotag(
                routes_admin.AutotagIn(ids=[self.question["id"]], limit=1),
                x_admin_token="test-admin",
                authorization=None,
                x_llm_key="user-key",
                x_llm_base="https://user.example/v1",
                x_llm_model="user-model",
            )

        self.assertFalse(result["fallback"])
        self.assertTrue(result["items"][0]["agree"])
        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0][1], "user-key")
        self.assertEqual(calls[0][2], "https://user.example/v1")
        self.assertEqual(calls[0][3], "user-model")

    def test_missing_key_explains_where_to_configure_and_manual_path(self):
        with (
            mock.patch.dict(os.environ, {"TAG_KEY": "", "TAG_BASE": "", "TAG_MODEL": ""}),
            mock.patch.object(routes_admin, "require_admin_or_teacher", return_value={}),
        ):
            result = routes_admin.autotag(
                routes_admin.AutotagIn(ids=[self.question["id"]], limit=1),
                x_admin_token="test-admin",
                authorization=None,
                x_llm_key=None,
                x_llm_base=None,
                x_llm_model=None,
            )

        self.assertTrue(result["fallback"])
        self.assertEqual(result["code"], "no_tag_key")
        self.assertIn("设置", result["message"])
        self.assertIn("AI 用的 Key", result["message"])
        self.assertIn("可视化编辑", result["message"])


class QbankVersionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db.init_db()

    def test_version_changes_after_back_to_back_visible_question_edits(self):
        kp = next(iter(db.load_kps()))
        qid = "TEST-QBANK-VERSION-1"
        db.insert_question({
            "id": qid,
            "stem": "版本检测原始题干",
            "answer": "1",
            "solution": ["原解析"],
            "kp_main": kp,
            "level": 2,
            "type": "calc",
            "source": "regression",
            "proof_state": "rendered",
        })
        original = db.get_question(qid)
        before = db.qbank_version()
        self.assertGreaterEqual(before["count"], 1)
        self.assertIn(":", before["version"])

        first = db.update_question(
            qid,
            {"answer": "版本检测修改后的答案"},
            actor="test",
            role="admin",
        )
        after_first = db.qbank_version()

        self.assertNotEqual(first["updated_at"], original["updated_at"])
        self.assertEqual(after_first["count"], before["count"])
        self.assertNotEqual(after_first["version"], before["version"])

        second = db.update_question(
            qid,
            {"level": 4 if first["level"] != 4 else 3},
            actor="test",
            role="admin",
        )
        after_second = db.qbank_version()

        self.assertNotEqual(second["updated_at"], first["updated_at"])
        self.assertEqual(after_second["count"], after_first["count"])
        self.assertNotEqual(after_second["version"], after_first["version"])


if __name__ == "__main__":
    unittest.main()
