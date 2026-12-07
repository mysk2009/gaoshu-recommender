# -*- coding: utf-8 -*-
"""Roster API acceptance against an isolated copy of data/questions.db."""
import json
import os
import sqlite3
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def dump(label, value):
    print("\n[%s]" % label)
    print(json.dumps(value, ensure_ascii=False, indent=2))


def counts(db_path):
    c = sqlite3.connect(db_path)
    try:
        return {
            table: c.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
            for table in ("questions", "attempts", "users", "classes", "roster")
        }
    finally:
        c.close()


def main():
    temp_dir = tempfile.mkdtemp(prefix="gaoshu-roster-acceptance-")
    temp_db = os.path.join(temp_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(temp_db) as target:
        source.backup(target)

    os.environ["DB_PATH"] = temp_db
    os.environ["GS_DATA_DIR"] = temp_dir
    os.environ["ADMIN_TOKEN"] = "roster-acceptance-admin"

    from fastapi.testclient import TestClient
    from app import auth, db
    from app.main import app

    with TestClient(app) as client:
        db.init_db()
        with db.conn() as c:
            teacher = c.execute(
                "SELECT id,nickname FROM users WHERE role='teacher' ORDER BY id LIMIT 1"
            ).fetchone()
        if not teacher:
            raise RuntimeError("测试库没有教师账号")
        teacher_id = teacher["id"]
        classes = db.list_classes(teacher_id)
        if not classes:
            raise RuntimeError("测试库教师没有班级")
        class_code = classes[0]["code"]

        foreign = auth.create_teacher("名单验收外班老师", "pass1234")
        foreign_class = db.create_class(foreign["user_id"], "外班")["code"]
        db.create_user("名单验收学生", "pass1234", class_code, role="student")
        student = db.verify_user("名单验收学生", "pass1234")
        teacher_token = auth.make_token(teacher_id, "teacher")
        student_token = auth.make_token(student["id"], "student")
        teacher_headers = {"Authorization": "Bearer " + teacher_token}
        student_headers = {"Authorization": "Bearer " + student_token}

        format_class = db.create_class(teacher_id, "格式测试班")["code"]
        before = counts(temp_db)
        csv_bytes = (
            "学号,姓名\n"
            "2026001,张三\n"
            "2026002,李四\n"
            "2026003,王五\n"
            "2026004,赵六\n"
            ",空学号\n"
        ).encode("utf-8-sig")

        response = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("roster.csv", csv_bytes, "text/csv")},
            data={"class_code": class_code},
            headers=teacher_headers,
        )
        parsed = response.json()
        dump("1a parse status", response.status_code)
        dump("1b parse response", parsed)
        dump("1c roster count after parse", counts(temp_db)["roster"])

        response = client.post(
            "/api/teacher/roster/import",
            json={"class_code": class_code, "token_from_parse": parsed["token_from_parse"]},
            headers=teacher_headers,
        )
        dump("2a first import", {"status": response.status_code, "body": response.json()})
        response = client.get(
            "/api/teacher/roster",
            params={"class_code": class_code},
            headers=teacher_headers,
        )
        first_roster = response.json()
        dump("2b roster after first import", {"status": response.status_code,
                                             "count": len(first_roster), "rows": first_roster})

        response = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("roster.csv", csv_bytes, "text/csv")},
            data={"class_code": class_code},
            headers=teacher_headers,
        )
        parsed_again = response.json()
        response = client.post(
            "/api/teacher/roster/import",
            json={"class_code": class_code,
                  "token_from_parse": parsed_again["token_from_parse"]},
            headers=teacher_headers,
        )
        dump("3a second import", {"status": response.status_code, "body": response.json()})
        response = client.get(
            "/api/teacher/roster",
            params={"class_code": class_code},
            headers=teacher_headers,
        )
        dump("3b roster after second import", {"status": response.status_code,
                                              "count": len(response.json())})

        format_csv = (
            "学号,姓名\n"
            "A1B2C3D4E5F6,混合十二位\n"
            "12,太短\n"
        ).encode("utf-8-sig")
        response = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("format.csv", format_csv, "text/csv")},
            data={"class_code": format_class},
            headers=teacher_headers,
        )
        format_parsed = response.json()
        dump("4a mixed 12-char and short parse", format_parsed)
        response = client.post(
            "/api/teacher/roster/import",
            json={"class_code": format_class,
                  "token_from_parse": format_parsed["token_from_parse"]},
            headers=teacher_headers,
        )
        dump("4b mixed 12-char import", {"status": response.status_code,
                                        "body": response.json()})
        response = client.get(
            "/api/teacher/roster",
            params={"class_code": format_class},
            headers=teacher_headers,
        )
        dump("4c mixed 12-char roster", response.json())

        foreign_parse = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("foreign.csv", csv_bytes, "text/csv")},
            data={"class_code": foreign_class},
            headers=teacher_headers,
        )
        foreign_import = client.post(
            "/api/teacher/roster/import",
            json={"class_code": foreign_class,
                  "rows": [{"student_no": "2026999", "real_name": "外班同学"}]},
            headers=teacher_headers,
        )
        student_parse = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("student.csv", csv_bytes, "text/csv")},
            data={"class_code": class_code},
            headers=student_headers,
        )
        student_list = client.get(
            "/api/teacher/roster",
            params={"class_code": class_code},
            headers=student_headers,
        )
        dump("5a foreign parse", {"status": foreign_parse.status_code,
                                  "body": foreign_parse.json()})
        dump("5b foreign import", {"status": foreign_import.status_code,
                                   "body": foreign_import.json()})
        dump("5c student parse", {"status": student_parse.status_code,
                                  "body": student_parse.json()})
        dump("5d student list", {"status": student_list.status_code,
                                 "body": student_list.json()})

        deleted_no = first_roster[0]["student_no"]
        response = client.delete(
            "/api/teacher/roster/" + deleted_no,
            params={"class_code": class_code},
            headers=teacher_headers,
        )
        dump("6a delete", {"student_no": deleted_no, "status": response.status_code,
                           "body": response.json()})
        response = client.get(
            "/api/teacher/roster",
            params={"class_code": class_code},
            headers=teacher_headers,
        )
        dump("6b roster after delete", {"status": response.status_code,
                                        "count": len(response.json()),
                                        "rows": response.json()})

        after = counts(temp_db)
        dump("9 isolated DB counts", {"before": before, "after": after,
                                      "temp_db": temp_db})
        assert parsed["summary"] == {"total": 5, "ok": 4, "dup_in_file": 0,
                                    "dup_in_db": 0, "invalid": 1}
        assert first_roster and len(first_roster) == 4
        assert len(response.json()) == 3
        assert before["questions"] == after["questions"] == 342
        assert before["attempts"] == after["attempts"]
        assert before["users"] == after["users"]
        assert before["classes"] == after["classes"]
        assert foreign_parse.status_code == 403
        assert foreign_import.status_code == 403
        assert student_parse.status_code == 403
        assert student_list.status_code == 403
        print("\n[PASS] roster acceptance completed")


if __name__ == "__main__":
    main()
