# -*- coding: utf-8 -*-
"""Isolated acceptance for teacher class impact and deletion."""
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
    with sqlite3.connect(db_path) as connection:
        return {
            table: connection.execute(
                "SELECT COUNT(*) FROM " + table
            ).fetchone()[0]
            for table in (
                "questions", "roster", "attempts", "users", "classes", "mastery",
            )
        }


def class_rows(db_path):
    with sqlite3.connect(db_path) as connection:
        connection.row_factory = sqlite3.Row
        return [
            dict(row) for row in connection.execute(
                "SELECT code,teacher_id,name FROM classes ORDER BY code"
            )
        ]


def main():
    temp_dir = tempfile.mkdtemp(
        prefix="gaoshu-class-delete-", dir=os.path.join(ROOT, "tmp"),
    )
    temp_db = os.path.join(temp_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(temp_db) as target:
        source.backup(target)

    os.environ["DB_PATH"] = temp_db
    os.environ["GS_DATA_DIR"] = temp_dir
    os.environ["ADMIN_TOKEN"] = "class-delete-acceptance-admin"

    from fastapi.testclient import TestClient
    from app import auth, db
    from app.main import app

    foreign_user_id = None
    foreign_class_code = None
    try:
        with TestClient(app) as client:
            db.init_db()
            with db.conn() as connection:
                connection.execute("DELETE FROM roster WHERE class_code='TESTCLASS'")
                connection.execute("DELETE FROM classes WHERE code='TESTCLASS'")
                teacher = connection.execute(
                    "SELECT id,nickname FROM users WHERE role='teacher' ORDER BY id LIMIT 1"
                ).fetchone()
            if not teacher:
                raise RuntimeError("测试库没有教师账号")

            teacher_token = auth.make_token(teacher["id"], "teacher")
            headers = {"Authorization": "Bearer " + teacher_token}
            baseline = counts(temp_db)
            with sqlite3.connect(SOURCE_DB) as source:
                real_f34f05_roster = source.execute(
                    "SELECT COUNT(*) FROM roster WHERE class_code='F34F05'"
                ).fetchone()[0]
            dump("isolated baseline", {
                "counts": baseline,
                "classes": class_rows(temp_db),
                "real_f34f05_roster": real_f34f05_roster,
            })

            created = client.post(
                "/api/teacher/classes",
                json={"name": "临时测试班"},
                headers=headers,
            )
            created_code = created.json()["code"]
            with sqlite3.connect(temp_db) as connection:
                connection.execute(
                    "UPDATE classes SET code='TESTCLASS' WHERE code=?",
                    (created_code,),
                )
                connection.commit()

            impact_empty = client.get(
                "/api/teacher/classes/TESTCLASS/impact", headers=headers,
            )
            dump("1. create TESTCLASS and impact", {
                "create_status": created.status_code,
                "created_code": created_code,
                "test_code": "TESTCLASS",
                "impact_status": impact_empty.status_code,
                "impact": impact_empty.json(),
            })
            assert impact_empty.status_code == 200
            assert impact_empty.json() == {
                "name": "临时测试班",
                "roster": 0,
                "students": 0,
                "attempts": 0,
            }

            imported = client.post(
                "/api/teacher/roster/import",
                json={
                    "class_code": "TESTCLASS",
                    "rows": [
                        {"student_no": "T-001", "real_name": "张测一"},
                        {"student_no": "T-002", "real_name": "李测二"},
                        {"student_no": "T-003", "real_name": "王测三"},
                    ],
                },
                headers=headers,
            )
            impact_rostered = client.get(
                "/api/teacher/classes/TESTCLASS/impact", headers=headers,
            )
            dump("2. import three roster rows", {
                "import_status": imported.status_code,
                "import": imported.json(),
                "impact_status": impact_rostered.status_code,
                "impact": impact_rostered.json(),
            })
            assert imported.status_code == 200
            assert imported.json()["added"] == 3
            assert impact_rostered.json()["roster"] == 3

            no_token = client.delete("/api/teacher/classes/TESTCLASS")
            dump("permission: no token", {
                "status": no_token.status_code,
                "body": no_token.json(),
            })
            assert no_token.status_code == 403

            foreign = auth.create_teacher("班级删除验收外班老师", "pass1234")
            foreign_user_id = foreign["user_id"]
            foreign_class_code = db.create_class(
                foreign_user_id, "班级删除验收外班",
            )["code"]
            foreign_class = client.delete(
                "/api/teacher/classes/" + foreign_class_code, headers=headers,
            )
            foreign_impact = client.get(
                "/api/teacher/classes/" + foreign_class_code + "/impact",
                headers=headers,
            )
            missing_class = client.delete(
                "/api/teacher/classes/NO_SUCH_CLASS", headers=headers,
            )
            missing_impact = client.get(
                "/api/teacher/classes/NO_SUCH_CLASS/impact", headers=headers,
            )
            anonymous_impact = client.get(
                "/api/teacher/classes/TESTCLASS/impact",
            )
            dump("permission: foreign and missing class", {
                "foreign_class": {
                    "status": foreign_class.status_code,
                    "body": foreign_class.json(),
                },
                "foreign_impact": {
                    "status": foreign_impact.status_code,
                    "body": foreign_impact.json(),
                },
                "missing_class": {
                    "status": missing_class.status_code,
                    "body": missing_class.json(),
                },
                "missing_impact": {
                    "status": missing_impact.status_code,
                    "body": missing_impact.json(),
                },
                "anonymous_impact": {
                    "status": anonymous_impact.status_code,
                    "body": anonymous_impact.json(),
                },
            })
            assert foreign_class.status_code == 403
            assert foreign_impact.status_code == 403
            assert missing_class.status_code == 403
            assert missing_impact.status_code == 403
            assert anonymous_impact.status_code == 403

            deleted = client.delete(
                "/api/teacher/classes/TESTCLASS", headers=headers,
            )
            listed = client.get("/api/teacher/classes", headers=headers)
            with sqlite3.connect(temp_db) as connection:
                roster_left = connection.execute(
                    "SELECT COUNT(*) FROM roster WHERE class_code='TESTCLASS'"
                ).fetchone()[0]
                class_left = connection.execute(
                    "SELECT COUNT(*) FROM classes WHERE code='TESTCLASS'"
                ).fetchone()[0]
            dump("3-4. delete TESTCLASS and inspect database", {
                "delete_status": deleted.status_code,
                "delete": deleted.json(),
                "classes_after": listed.json(),
                "testclass_in_list": any(
                    item["code"] == "TESTCLASS" for item in listed.json()
                ),
                "testclass_roster_rows": roster_left,
                "testclass_class_rows": class_left,
            })
            assert deleted.status_code == 200
            assert deleted.json() == {
                "ok": True,
                "deleted_roster": 3,
                "detached_students": 0,
            }
            assert not any(item["code"] == "TESTCLASS" for item in listed.json())
            assert roster_left == 0
            assert class_left == 0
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
    real_counts = counts(SOURCE_DB)
    with sqlite3.connect(SOURCE_DB) as connection:
        real_f34f05_roster = connection.execute(
            "SELECT COUNT(*) FROM roster WHERE class_code='F34F05'"
        ).fetchone()[0]
        real_classes = [
            row[0] for row in connection.execute("SELECT code FROM classes ORDER BY code")
        ]
    dump("5. final baseline", {
        "isolated_final_counts": final_counts,
        "real_counts": real_counts,
        "real_f34f05_roster": real_f34f05_roster,
        "real_classes": real_classes,
    })
    assert final_counts == baseline
    assert real_counts["questions"] == 342
    assert real_counts["roster"] == 96
    assert real_counts["attempts"] == 43
    assert real_counts["users"] == 4
    assert real_f34f05_roster == 96
    assert real_classes == ["654E78", "F34F05"]
    print("\n[PASS] class delete acceptance completed")


if __name__ == "__main__":
    main()
