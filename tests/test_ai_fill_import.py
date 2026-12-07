import unittest
from unittest import mock

from app import autolevel, pdf_import, scan_import


class ScanAnswerFillTests(unittest.TestCase):
    def test_missing_fields_get_one_retry_and_then_review_flag(self):
        questions = [
            {
                "number": "1",
                "stem": "求 $1+1$。",
                "answer": "",
                "solution": "",
            }
        ]
        response = (
            '{"questions":[{"number":"1","stem":"","answer":"",'
            '"solution":"先计算 $1+1$，再得到结论。"}]}'
        )

        with mock.patch.object(
            scan_import,
            "_post_vision",
            return_value=(response, None, "stop"),
        ) as post:
            retried, calls = scan_import._retry_missing_answer_fields(
                questions,
                b"image",
                "key",
                None,
                "model",
                scan_import.time.monotonic() + 30,
            )

        self.assertEqual(1, calls)
        post.assert_called_once()
        self.assertEqual("", retried[0]["answer"])
        self.assertIn("1+1", retried[0]["solution"])
        self.assertTrue(retried[0]["needs_review"])

    def test_cover_metadata_is_not_kept_in_stem_or_solution(self):
        cleaned = scan_import._normalize_question(
            {
                "number": "1",
                "stem": "姓名：张三\n1. 求 $1+1$。",
                "answer": "2",
                "solution": "共 30 题\n先计算 $1+1$。\n建议用时 120 分钟",
                "options": {},
                "level": None,
            }
        )

        self.assertNotIn("姓名", cleaned["stem"])
        self.assertNotIn("共 30 题", cleaned["solution"])
        self.assertNotIn("建议用时", cleaned["solution"])


class PdfAnswerFillTests(unittest.TestCase):
    def test_only_empty_fields_are_filled_and_sources_are_recorded(self):
        entries = [
            {
                "line": 1,
                "question": {
                    "type": "calc",
                    "stem": "题一",
                    "answer": "",
                    "solution": ["已有的解析步骤。"],
                },
                "reason": "AI 未确定答案",
            },
            {
                "line": 2,
                "question": {
                    "type": "calc",
                    "stem": "题二",
                    "answer": "",
                    "solution": [],
                },
                "reason": "AI 未确定答案；AI 未确定解析",
            },
            {
                "line": 3,
                "question": {
                    "type": "calc",
                    "stem": "题三",
                    "answer": "原答案",
                    "solution": [],
                },
                "reason": "AI 未确定解析",
            },
        ]
        generated = {
            "results": [
                {
                    "line": 1,
                    "ok": True,
                    "answer": "$1$",
                    "solution": ["不应覆盖已有解析的步骤。"],
                },
                {
                    "line": 2,
                    "ok": True,
                    "answer": "$2$",
                    "solution": ["第一步：使用定义。", "第二步：得到结论。"],
                },
                {
                    "line": 3,
                    "ok": True,
                    "answer": "$3$",
                    "solution": ["第一步：使用定理。", "第二步：得到结论。"],
                },
            ]
        }

        with mock.patch.object(
            autolevel,
            "generate_solutions",
            return_value=generated,
        ) as generate:
            summary = pdf_import._fill_missing_ai_fields(
                entries,
                "key",
                None,
                "model",
            )

        generate.assert_called_once()
        self.assertEqual(1, summary["batches"])
        self.assertEqual("$1$", entries[0]["question"]["answer"])
        self.assertEqual("ai", entries[0]["question"]["answer_source"])
        self.assertEqual(["已有的解析步骤。"], entries[0]["question"]["solution"])
        self.assertNotIn("solution_source", entries[0]["question"])
        self.assertFalse(entries[0]["question"].get("needs_review"))
        self.assertEqual("$2$", entries[1]["question"]["answer"])
        self.assertEqual("ai", entries[1]["question"]["answer_source"])
        self.assertEqual("ai", entries[1]["question"]["solution_source"])
        self.assertEqual("原答案", entries[2]["question"]["answer"])
        self.assertNotIn("answer_source", entries[2]["question"])
        self.assertEqual("ai", entries[2]["question"]["solution_source"])

    def test_ai_failure_keeps_fields_empty_and_marks_review(self):
        entries = [
            {
                "line": 1,
                "question": {
                    "type": "calc",
                    "stem": "题一",
                    "answer": "",
                    "solution": [],
                },
                "reason": "",
            }
        ]

        with mock.patch.object(
            autolevel,
            "generate_solutions",
            return_value={
                "results": [
                    {
                        "line": 1,
                        "ok": False,
                        "answer": "",
                        "solution": [],
                    }
                ]
            },
        ):
            summary = pdf_import._fill_missing_ai_fields(
                entries,
                "key",
                None,
                "model",
            )

        self.assertEqual(1, summary["needs_review"])
        self.assertEqual("", entries[0]["question"]["answer"])
        self.assertEqual([], entries[0]["question"]["solution"])
        self.assertTrue(entries[0]["question"]["needs_review"])

    def test_proof_answer_is_taken_from_explicit_conclusion(self):
        entries = [
            {
                "line": 1,
                "question": {
                    "type": "calc",
                    "stem": "证明：若函数连续，则函数有界。",
                    "answer": "",
                    "solution": [],
                },
                "reason": "AI 未确定答案；AI 未确定解析",
            }
        ]

        with mock.patch.object(
            autolevel,
            "generate_solutions",
            return_value={
                "results": [
                    {
                        "line": 1,
                        "ok": True,
                        "answer": "",
                        "solution": [
                            "设函数在闭区间上连续。",
                            "由有界性定理可知存在 $M$ 使 $|f(x)|\\le M$，故函数在该区间内有界。",
                        ],
                    }
                ]
            },
        ):
            pdf_import._fill_missing_ai_fields(
                entries,
                "key",
                None,
                "model",
            )

        self.assertIn("有界", entries[0]["question"]["answer"])
        self.assertEqual("ai", entries[0]["question"]["answer_source"])
        self.assertFalse(entries[0]["question"].get("needs_review"))

    def test_explicit_nonexistent_limit_becomes_answer(self):
        self.assertEqual(
            "不存在",
            pdf_import._answer_from_generated_solution(
                {
                    "type": "calc",
                    "stem": "求极限。",
                    "options": [],
                },
                ["两个子列极限不同，因此原极限不存在。"],
            ),
        )


if __name__ == "__main__":
    unittest.main()
