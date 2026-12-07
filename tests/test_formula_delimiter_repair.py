# -*- coding: utf-8 -*-
import json
import os
import shutil
import tempfile
import unittest
from unittest import mock

from app import db, formula_delimiter_repair, routes_admin


class FormulaDelimiterRepairTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp_dir = tempfile.mkdtemp(prefix="gaoshu-formula-repair-")
        cls.old_db_path = db.DB_PATH
        db.DB_PATH = os.path.join(cls.temp_dir, "questions.db")
        db.init_db()

    @classmethod
    def tearDownClass(cls):
        # Keep a later test module's configured DB in the same process instead
        # of restoring the real repository database.
        db.DB_PATH = os.environ.get("DB_PATH") or cls.old_db_path
        shutil.rmtree(cls.temp_dir, ignore_errors=True)

    def test_delimiter_rules_keep_correct_dollar_math(self):
        self.assertEqual(
            formula_delimiter_repair.repair_delimiters(
                r"$\(f(x)=\int_0^x e^{t^2}dt\)$"
            ),
            r"$f(x)=\int_0^x e^{t^2}dt$",
        )
        self.assertEqual(
            formula_delimiter_repair.repair_delimiters(r"求 \(a\) 的值"),
            r"求 $a$ 的值",
        )
        self.assertEqual(
            formula_delimiter_repair.repair_delimiters(
                r"已知 $\(\frac{1}{3}\),$ 求"
            ),
            r"已知 $\frac{1}{3}$, 求",
        )
        correct = r"设 $f(x)$ 连续，且 $\int_0^1 f(x)dx=1$"
        self.assertEqual(formula_delimiter_repair.repair_delimiters(correct), correct)

    def test_preview_confirm_recomputes_states_and_preserves_rendered_rows(self):
        kp = next(iter(db.load_kps()))
        db.insert_question({
            "id": "TEST-FORMULA-MIXED",
            "stem": r"$\(\int_0^1 x^2 dx\)$",
            "answer": "",
            "solution": [],
            "kp_main": kp,
            "level": 2,
            "type": "calc",
            "proof_state": "rejected",
        })
        db.insert_question({
            "id": "TEST-FORMULA-CORRECT",
            "stem": r"求 $\int_0^1 x dx$",
            "answer": "",
            "solution": [],
            "kp_main": kp,
            "level": 2,
            "type": "calc",
            "proof_state": "rejected",
        })
        db.insert_question({
            "id": "TEST-FORMULA-INVALID",
            "stem": r"$\frac{1}{$",
            "answer": "",
            "solution": [],
            "kp_main": kp,
            "level": 2,
            "type": "calc",
            "proof_state": "rejected",
        })
        db.insert_question({
            "id": "TEST-FORMULA-RENDERED",
            "stem": r"$x+1$",
            "answer": "1",
            "solution": [r"$x+1$"],
            "kp_main": kp,
            "level": 2,
            "type": "calc",
            "proof_state": "rendered",
        })
        before = db.get_question("TEST-FORMULA-RENDERED")
        before["stats"] = None
        with mock.patch.object(
            routes_admin,
            "require_admin_or_teacher",
            return_value={"role": "admin", "actor": "test"},
        ):
            preview = routes_admin.preview_formula_delimiter_repairs(
                routes_admin.FormulaDelimiterRepairIn(ids=[]),
                x_admin_token="test-admin",
                authorization=None,
            )
            expected = {
                item["id"]: item["updated_at"]
                for item in preview["items"]
            }
            result = routes_admin.repair_formula_delimiters(
                routes_admin.FormulaDelimiterRepairIn(
                    ids=list(expected),
                    expected=expected,
                ),
                x_admin_token="test-admin",
                authorization=None,
            )

        self.assertEqual(preview["selected_count"], 3)
        self.assertEqual(preview["content_changed_count"], 1)
        self.assertEqual(preview["promotable_count"], 2)
        self.assertEqual(preview["still_rejected_count"], 1)
        invalid_preview = next(
            item for item in preview["items"]
            if item["id"] == "TEST-FORMULA-INVALID"
        )
        self.assertIn("{}", invalid_preview["reason"])
        self.assertEqual(result["saved_count"], 3)
        self.assertEqual(
            db.get_question("TEST-FORMULA-MIXED")["stem"],
            r"$\int_0^1 x^2 dx$",
        )
        self.assertEqual(
            db.get_question("TEST-FORMULA-MIXED")["proof_state"],
            "rendered",
        )
        self.assertEqual(
            db.get_question("TEST-FORMULA-CORRECT")["proof_state"],
            "rendered",
        )
        self.assertEqual(
            db.get_question("TEST-FORMULA-INVALID")["proof_state"],
            "rejected",
        )
        after = db.get_question("TEST-FORMULA-RENDERED")
        after["stats"] = None
        self.assertEqual(after, before)

        counts = result["counts"]
        self.assertEqual(counts["total"], 4)
        self.assertEqual(counts["practice"], 3)
        self.assertEqual(counts["needs_attention"], 1)
        self.assertEqual(
            counts["practice"] + counts["needs_attention"],
            counts["total"],
        )
        self.assertEqual(
            counts["rejected"],
            1,
        )

    def test_nonempty_commit_requires_ids(self):
        with mock.patch.object(
            routes_admin,
            "require_admin_or_teacher",
            return_value={"role": "admin", "actor": "test"},
        ):
            with self.assertRaises(routes_admin.HTTPException) as raised:
                routes_admin.repair_formula_delimiters(
                    routes_admin.FormulaDelimiterRepairIn(ids=[]),
                    x_admin_token="test-admin",
                    authorization=None,
                )
        self.assertEqual(raised.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
