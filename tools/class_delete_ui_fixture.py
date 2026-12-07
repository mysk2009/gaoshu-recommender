# -*- coding: utf-8 -*-
"""Create an isolated teacher/class fixture for class-delete UI acceptance."""
import json
import os
import sqlite3
import sys
from datetime import datetime, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def main():
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    fixture_dir = os.path.join(ROOT, "tmp", "class-delete-ui-" + stamp)
    os.makedirs(fixture_dir, exist_ok=True)
    db_path = os.path.join(fixture_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(db_path) as target:
        source.backup(target)

    os.environ["DB_PATH"] = db_path
    os.environ["GS_DATA_DIR"] = fixture_dir
    os.environ["ADMIN_TOKEN"] = "class-delete-ui-admin"

    from app import auth, db

    db.init_db()
    with db.conn() as connection:
        teacher = connection.execute(
            "SELECT id,nickname FROM users WHERE role='teacher' ORDER BY id LIMIT 1"
        ).fetchone()
        if not teacher:
            raise RuntimeError("测试库没有教师账号")

        connection.execute("DELETE FROM roster WHERE class_code='TESTCLASS'")
        connection.execute("DELETE FROM classes WHERE code='TESTCLASS'")
        connection.execute(
            "DELETE FROM attempts WHERE user_id IN "
            "(SELECT id FROM users WHERE nickname='班级删除UI测生')"
        )
        connection.execute(
            "DELETE FROM mastery WHERE user_id IN "
            "(SELECT id FROM users WHERE nickname='班级删除UI测生')"
        )
        connection.execute("DELETE FROM users WHERE nickname='班级删除UI测生'")
        connection.commit()

    expires_at = (datetime.now() + timedelta(days=30)).strftime("%Y-%m-%d")
    with db.conn() as connection:
        connection.execute(
            "INSERT INTO classes(code,teacher_id,name,expires_at) VALUES(?,?,?,?)",
            ("TESTCLASS", teacher["id"], "临时测试班", expires_at),
        )
        connection.executemany(
            "INSERT INTO roster(class_code,student_no,real_name,created_at) "
            "VALUES(?,?,?,?)",
            [
                ("TESTCLASS", "T-001", "张测一", db.now_str()),
                ("TESTCLASS", "T-002", "李测二", db.now_str()),
                ("TESTCLASS", "T-003", "王测三", db.now_str()),
            ],
        )
        question_ids = [
            row[0] for row in connection.execute(
                "SELECT id FROM questions WHERE deleted_at IS NULL ORDER BY id LIMIT 2"
            )
        ]

    student_id = db.create_user(
        "班级删除UI测生", "pass1234", "TESTCLASS", role="student",
    )
    with db.conn() as connection:
        for index, question_id in enumerate(question_ids):
            connection.execute(
                "INSERT INTO attempts(user_id,question_id,result,error_type,seconds,"
                "viewed_solution,source,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (
                    student_id, question_id, "wrong", "calculation", 30,
                    0, "practice", db.now_str(),
                ),
            )
        connection.execute(
            "INSERT OR REPLACE INTO mastery(user_id,kp,value,updated_at) "
            "VALUES(?,?,?,?)",
            (student_id, "test-kp", 0.55, db.now_str()),
        )

    token = auth.make_token(teacher["id"], "teacher")
    fixture = {
        "fixture_dir": fixture_dir,
        "db_path": db_path,
        "test_class_code": "TESTCLASS",
        "test_class_name": "临时测试班",
        "synthetic_student_id": student_id,
        "expected": {
            "roster": 3,
            "students": 1,
            "attempts": len(question_ids),
        },
        "user": {
            "user_id": teacher["id"],
            "nickname": teacher["nickname"],
            "token": token,
            "role": "teacher",
            "class_code": None,
        },
    }
    fixture_path = os.path.join(fixture_dir, "fixture.json")
    with open(fixture_path, "w", encoding="utf-8") as handle:
        json.dump(fixture, handle, ensure_ascii=False, indent=2)
    print(json.dumps(fixture, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
