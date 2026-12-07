# -*- coding: utf-8 -*-
"""Acceptance for roster bulk delete, paste import and permissions."""
import json
import os
import sqlite3
import sys
import tempfile
from types import MethodType

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def dump(label, value):
    print("\n[%s]" % label)
    print(json.dumps(value, ensure_ascii=False, indent=2))


def counts(db_path):
    with sqlite3.connect(db_path) as connection:
        return {
            table: connection.execute(
                "SELECT COUNT(*) FROM " + table
            ).fetchone()[0]
            for table in ("questions", "attempts", "users", "classes", "roster")
        }


def main():
    temp_dir = tempfile.mkdtemp(prefix="gaoshu-roster-batch-", dir=os.path.join(ROOT, "tmp"))
    temp_db = os.path.join(temp_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(temp_db) as target:
        source.backup(target)

    os.environ["DB_PATH"] = temp_db
    os.environ["GS_DATA_DIR"] = temp_dir
    os.environ["ADMIN_TOKEN"] = "roster-batch-acceptance-admin"

    from fastapi.testclient import TestClient
    from app import auth, db
    from app.main import app

    foreign_user_id = None
    foreign_class_code = None
    try:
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
            class_code = classes[0]["code"]
            teacher_token = auth.make_token(teacher["id"], "teacher")
            headers = {"Authorization": "Bearer " + teacher_token}
            baseline = counts(temp_db)
            dump("baseline counts", baseline)

            foreign = auth.create_teacher("批量删除验收外班老师", "pass1234")
            foreign_user_id = foreign["user_id"]
            foreign_class_code = db.create_class(foreign_user_id, "批量删除验收外班")["code"]
            foreign_token = auth.make_token(foreign_user_id, "teacher")
            foreign_headers = {"Authorization": "Bearer " + foreign_token}

            add_body = {
                "class_code": class_code,
                "rows": [
                    {"student_no": "TMP-001", "real_name": "批量临时一"},
                    {"student_no": "TMP-002", "real_name": "批量临时二"},
                    {"student_no": "TMP-003", "real_name": "批量临时三"},
                ],
            }
            added = client.post(
                "/api/teacher/roster/import", json=add_body, headers=headers,
            )
            before_delete = client.get(
                "/api/teacher/roster",
                params={"class_code": class_code}, headers=headers,
            ).json()
            dump("bulk delete setup", {
                "add_status": added.status_code,
                "add_response": added.json(),
                "roster_count_before_bulk_delete": len(before_delete),
            })

            original_post = client.post
            bulk_requests = {"count": 0}

            def tracked_post(self, url, *args, **kwargs):
                if url == "/api/teacher/roster/bulk_delete":
                    bulk_requests["count"] += 1
                return original_post(url, *args, **kwargs)

            client.post = MethodType(tracked_post, client)
            deleted = client.post(
                "/api/teacher/roster/bulk_delete",
                json={"class_code": class_code, "student_nos": ["TMP-001", "TMP-002", "TMP-003"]},
                headers=headers,
            )
            after_delete = client.get(
                "/api/teacher/roster",
                params={"class_code": class_code}, headers=headers,
            ).json()
            bulk_delete_requests = bulk_requests["count"]
            dump("bulk delete result", {
                "status": deleted.status_code,
                "body": deleted.json(),
                "bulk_delete_request_count": bulk_delete_requests,
                "roster_count_after": len(after_delete),
                "count_delta": len(after_delete) - len(before_delete),
            })

            foreign_response = client.post(
                "/api/teacher/roster/bulk_delete",
                json={"class_code": foreign_class_code, "student_nos": ["TMP-001"]},
                headers=headers,
            )
            anonymous_response = client.post(
                "/api/teacher/roster/bulk_delete",
                json={"class_code": class_code, "student_nos": ["TMP-001"]},
            )
            dump("permissions", {
                "foreign_class": {
                    "status": foreign_response.status_code,
                    "body": foreign_response.json(),
                },
                "without_token": {
                    "status": anonymous_response.status_code,
                    "body": anonymous_response.json(),
                },
            })

            paste_csv = (
                "学号,姓名\n"
                "TMP-PASTE-001,粘贴一\n"
                "TMP-PASTE-002,粘贴二\n"
                "TMP-PASTE-003,粘贴三\n"
                "TMP-PASTE-004,\n"
            ).encode("utf-8-sig")
            parsed = client.post(
                "/api/teacher/roster/parse",
                files={"file": ("paste-roster.txt", paste_csv, "text/plain")},
                data={
                    "class_code": class_code,
                    "student_no_col": "学号",
                    "real_name_col": "姓名",
                    "auto_generate_no": "false",
                },
                headers=headers,
            )
            parsed_body = parsed.json()
            invalid_line = next(
                row["line"] for row in parsed_body["rows"] if row["status"] == "invalid"
            )
            paste_import = client.post(
                "/api/teacher/roster/import",
                json={
                    "class_code": class_code,
                    "token_from_parse": parsed_body["token_from_parse"],
                    "skipped_lines": [invalid_line],
                },
                headers=headers,
            )
            after_paste = client.get(
                "/api/teacher/roster",
                params={"class_code": class_code}, headers=headers,
            ).json()
            dump("paste preview and import", {
                "parse_status": parsed.status_code,
                "preview_summary": parsed_body["summary"],
                "preview_rows": parsed_body["rows"],
                "import_status": paste_import.status_code,
                "import_response": paste_import.json(),
                "roster_count_after": len(after_paste),
                "paste_rows_in_roster": [
                    row for row in after_paste if row["student_no"].startswith("TMP-PASTE-")
                ],
                "missing_name_present": any(
                    row["student_no"] == "TMP-PASTE-004" for row in after_paste
                ),
            })

            cleanup = client.post(
                "/api/teacher/roster/bulk_delete",
                json={
                    "class_code": class_code,
                    "student_nos": [
                        "TMP-PASTE-001", "TMP-PASTE-002", "TMP-PASTE-003",
                        "TMP-PASTE-004",
                    ],
                },
                headers=headers,
            )
            dump("paste cleanup", {"status": cleanup.status_code, "body": cleanup.json()})
    finally:
        if foreign_user_id is not None:
            with sqlite3.connect(temp_db) as connection:
                if foreign_class_code:
                    connection.execute(
                        "DELETE FROM classes WHERE code=?", (foreign_class_code,),
                    )
                connection.execute("DELETE FROM users WHERE id=?", (foreign_user_id,))
                connection.commit()

    final_counts = counts(temp_db)
    dump("final isolated counts", final_counts)

    assert baseline["roster"] == 96
    assert deleted.status_code == 200
    assert deleted.json() == {"deleted": 3}
    assert bulk_delete_requests == 1
    assert len(after_delete) == 96
    assert foreign_response.status_code == 403
    assert anonymous_response.status_code == 403
    assert parsed_body["summary"]["ok"] == 3
    assert parsed_body["summary"]["invalid"] == 1
    assert paste_import.json()["added"] == 3
    assert len(after_paste) == 99
    assert len([
        row for row in after_paste if row["student_no"].startswith("TMP-PASTE-")
    ]) == 3
    assert final_counts["questions"] == baseline["questions"] == 342
    assert final_counts["attempts"] == baseline["attempts"] == 43
    assert final_counts["users"] == baseline["users"] == 4
    assert final_counts["roster"] == 96
    print("\n[PASS] roster batch acceptance completed")


if __name__ == "__main__":
    main()
