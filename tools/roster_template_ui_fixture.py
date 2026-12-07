# -*- coding: utf-8 -*-
"""Create isolated teacher fixture and real template downloads for UI QA."""
import json
import os
import sqlite3
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def main():
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    fixture_dir = os.path.join(ROOT, "tmp", "roster-template-ui-" + stamp)
    os.makedirs(fixture_dir, exist_ok=True)
    db_path = os.path.join(fixture_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(db_path) as target:
        source.backup(target)

    os.environ["DB_PATH"] = db_path
    os.environ["GS_DATA_DIR"] = fixture_dir
    os.environ["ADMIN_TOKEN"] = "roster-template-ui-admin"

    from fastapi.testclient import TestClient
    from app import auth, db
    from app.main import app

    with TestClient(app) as client:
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
        headers = {"Authorization": "Bearer " + token}

        template_paths = {}
        for file_format in ("csv", "xlsx"):
            response = client.get(
                "/api/teacher/roster/template",
                params={"format": file_format},
                headers=headers,
            )
            response.raise_for_status()
            target = os.path.join(
                fixture_dir, "roster_template." + file_format,
            )
            with open(target, "wb") as handle:
                handle.write(response.content)
            template_paths[file_format] = target

    fixture = {
        "fixture_dir": fixture_dir,
        "db_path": db_path,
        "class_code": classes[0]["code"],
        "class_name": classes[0]["name"],
        "template_csv_path": template_paths["csv"],
        "template_xlsx_path": template_paths["xlsx"],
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
