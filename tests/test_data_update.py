from __future__ import annotations

import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

from app import data_update


SCHEMA = """
CREATE TABLE questions (
    id TEXT PRIMARY KEY,
    stem TEXT NOT NULL,
    options TEXT NOT NULL DEFAULT '[]',
    answer TEXT NOT NULL,
    solution TEXT NOT NULL DEFAULT '[]',
    kp_main TEXT,
    kp_rel TEXT NOT NULL DEFAULT '[]',
    level INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'calc',
    source TEXT,
    exam_year INTEGER,
    exam_type TEXT,
    exam_org TEXT,
    images TEXT NOT NULL DEFAULT '[]',
    proof_state TEXT NOT NULL DEFAULT 'rendered',
    created_at TEXT,
    updated_at TEXT
);
CREATE TABLE settings (k TEXT PRIMARY KEY, v TEXT);
"""


def payload():
    return {
        "schema": 1,
        "update": "20261209",
        "questions": [
            {
                "id": "EXT-9001",
                "stem": "测试新增题一",
                "options": [],
                "answer": "1",
                "solution": ["解析"],
                "kp_main": "测试知识点",
                "level": 2,
                "type": "blank",
                "source": "test",
                "exam_year": None,
                "exam_type": "考研",
                "exam_org": None,
                "images": ["EXT-9001-1.png", "EXT-9001-2.png"],
            }
        ],
        "exam_meta": {
            "EXT-9001": {
                "exam_year": 2026,
                "exam_type": "考研",
                "exam_org": "考研数学（一）",
            }
        },
        "ext_kp_map": {
            "测试知识点": "函数概念",
        },
        "knowledge_points": {
            "函数概念": {
                "chapter": "第一章 函数与极限",
                "section": "1.1 映射与函数",
                "grade": 1,
            }
        },
    }


class DataUpdateTests(unittest.TestCase):
    def test_insert_is_idempotent_and_preserves_existing_edit(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            db_path = root / "questions.db"
            update_path = root / "update_20261209.json"
            update_path.write_text(
                json.dumps(payload(), ensure_ascii=False),
                encoding="utf-8",
            )
            connection = sqlite3.connect(db_path)
            connection.executescript(SCHEMA)
            connection.close()

            first = data_update.apply_data_update(db_path, update_path)
            self.assertEqual(1, first["inserted_questions"])
            self.assertEqual(1, first["updated_exam_meta"])
            self.assertEqual(1, first["updated_ext_kp"])
            self.assertEqual(1, first["updated_knowledge_points"])

            connection = sqlite3.connect(db_path)
            row = connection.execute(
                "SELECT images,exam_year,kp_main FROM questions WHERE id='EXT-9001'"
            ).fetchone()
            self.assertEqual("EXT-9001-1.png,EXT-9001-2.png", row[0])
            self.assertEqual(2026, row[1])
            self.assertEqual("函数概念", row[2])
            connection.execute(
                "UPDATE questions SET stem='用户修改后的题干' WHERE id='EXT-9001'"
            )
            connection.execute(
                "UPDATE questions SET kp_main='测试知识点',exam_year=NULL "
                "WHERE id='EXT-9001'"
            )
            connection.commit()
            connection.close()

            second = data_update.apply_data_update(db_path, update_path)
            self.assertEqual(0, second["inserted_questions"])
            self.assertFalse(second["skipped"])
            self.assertEqual(1, second["updated_ext_kp"])
            self.assertEqual(1, second["updated_exam_meta"])

            third = data_update.apply_data_update(db_path, update_path)
            self.assertTrue(third["skipped"])
            self.assertEqual("marker", third["reason"])

            connection = sqlite3.connect(db_path)
            stem, kp, year = connection.execute(
                "SELECT stem,kp_main,exam_year FROM questions WHERE id='EXT-9001'"
            ).fetchone()
            connection.close()
            self.assertEqual("用户修改后的题干", stem)
            self.assertEqual("函数概念", kp)
            self.assertEqual(2026, year)
            knowledge_points = json.loads(
                (root / "knowledge_points.json").read_text(encoding="utf-8")
            )
            self.assertEqual("第一章 函数与极限", knowledge_points["函数概念"]["chapter"])


if __name__ == "__main__":
    unittest.main()
