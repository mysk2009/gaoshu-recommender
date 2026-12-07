# -*- coding: utf-8 -*-
"""Create an isolated database and login fixture for ROSTER_IMPORT2 UI checks."""
import glob
import json
import os
import sqlite3
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")


def main():
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    fixture_dir = os.path.join(ROOT, "tmp", "roster2-ui-" + stamp)
    os.makedirs(fixture_dir, exist_ok=True)
    db_path = os.path.join(fixture_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(db_path) as target:
        source.backup(target)
    with sqlite3.connect(db_path) as connection:
        connection.execute("DELETE FROM roster")
        connection.commit()

    os.environ["DB_PATH"] = db_path
    os.environ["GS_DATA_DIR"] = fixture_dir
    os.environ["ADMIN_TOKEN"] = "roster2-ui-admin"

    if ROOT not in sys.path:
        sys.path.insert(0, ROOT)
    from app import auth, db

    db.init_db()
    with db.conn() as connection:
        teacher = connection.execute(
            "SELECT id,nickname FROM users WHERE role='teacher' ORDER BY id LIMIT 1"
        ).fetchone()
    if not teacher:
        raise RuntimeError("测试库没有教师账号")
    classes = db.list_classes(teacher["id"])
    if not classes:
        raise RuntimeError("测试库教师没有班级")
    token = auth.make_token(teacher["id"], "teacher")

    real_file = glob.glob(
        r"C:\Users\mysk2008\Documents\Codex\2026-08-04"
        r"\sk-pmuj8rzzxyuefsmmrg5nzys6tgaej4mxrvccwfblleixsoqo"
        r"\.hermes\desktop-attachments\*.xlsx"
    )[0]
    no_name_path = os.path.join(fixture_dir, "no-name.csv")
    with open(no_name_path, "w", encoding="utf-8", newline="") as handle:
        handle.write("a,b\n1,2\n")
    skip_path = os.path.join(fixture_dir, "skip.csv")
    with open(skip_path, "w", encoding="utf-8-sig", newline="") as handle:
        handle.write("学号,姓名\nS1001,跳过甲\nS1002,跳过乙\n")

    fixture = {
        "fixture_dir": fixture_dir,
        "db_path": db_path,
        "real_file": real_file,
        "no_name_path": no_name_path,
        "skip_path": skip_path,
        "class_code": classes[0]["code"],
        "class_name": classes[0]["name"],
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
