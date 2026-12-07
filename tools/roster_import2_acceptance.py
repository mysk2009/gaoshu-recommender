# -*- coding: utf-8 -*-
"""ROSTER_IMPORT2 API acceptance, run against an isolated database copy."""
import glob
import json
import os
import shutil
import sqlite3
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
REAL_FILE = glob.glob(
    r"C:\Users\mysk2008\Documents\Codex\2026-08-04"
    r"\sk-pmuj8rzzxyuefsmmrg5nzys6tgaej4mxrvccwfblleixsoqo"
    r"\.hermes\desktop-attachments\*.xlsx"
)[0]

if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def dump(label, value):
    print("\n[%s]" % label)
    print(json.dumps(value, ensure_ascii=False, indent=2))


def counts(db_path):
    connection = sqlite3.connect(db_path)
    try:
        return {
            table: connection.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
            for table in ("questions", "attempts", "users", "classes", "roster")
        }
    finally:
        connection.close()


def main():
    temp_dir = tempfile.mkdtemp(prefix="gaoshu-roster2-acceptance-")
    temp_db = os.path.join(temp_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(temp_db) as target:
        source.backup(target)
    with sqlite3.connect(temp_db) as connection:
        connection.execute("DELETE FROM roster")
        connection.commit()

    os.environ["DB_PATH"] = temp_db
    os.environ["GS_DATA_DIR"] = temp_dir
    os.environ["ADMIN_TOKEN"] = "roster2-acceptance-admin"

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
        class_code = classes[0]["code"]
        token = auth.make_token(teacher["id"], "teacher")
        headers = {"Authorization": "Bearer " + token}
        before = counts(temp_db)

        with open(REAL_FILE, "rb") as handle:
            real_bytes = handle.read()
        response = client.post(
            "/api/teacher/roster/parse",
            files={
                "file": (
                    os.path.basename(REAL_FILE), real_bytes,
                    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                ),
            },
            data={"class_code": class_code},
            headers=headers,
        )
        parsed = response.json()
        dump("1 real parse status", response.status_code)
        dump("1 real parse summary", {
            "total": parsed.get("summary", {}).get("total"),
            "ok": parsed.get("summary", {}).get("ok"),
            "invalid": parsed.get("summary", {}).get("invalid"),
            "auto_no": parsed.get("summary", {}).get("auto_no"),
            "suggest": parsed.get("suggest"),
            "mapping": parsed.get("mapping"),
            "headers": parsed.get("headers"),
            "first_row": (parsed.get("rows") or [None])[0],
            "last_row": (parsed.get("rows") or [None])[-1],
        })
        assert parsed["summary"]["total"] == 96
        assert parsed["summary"]["ok"] == 96
        assert parsed["summary"]["invalid"] == 0
        assert parsed["summary"]["auto_no"] == 96
        assert parsed["suggest"]["real_name_col"] == "姓名"
        assert parsed["suggest"]["student_no_col"] is None
        assert parsed["mapping"]["student_no_col"] is None
        assert parsed["rows"][0]["student_no"] == class_code + "-001"
        assert parsed["rows"][0]["real_name"] == "任轩睿"
        assert parsed["rows"][-1]["student_no"] == class_code + "-096"
        assert parsed["rows"][-1]["real_name"] == "米合尔努尔·托乎尼亚孜"

        response = client.post(
            "/api/teacher/roster/import",
            json={
                "class_code": class_code,
                "token_from_parse": parsed["token_from_parse"],
            },
            headers=headers,
        )
        imported = response.json()
        dump("2 real import", {"status": response.status_code, "body": imported})
        assert response.status_code == 200
        assert imported["added"] == 96
        assert imported["updated"] == 0
        assert imported["skipped"] == 0

        response = client.get(
            "/api/teacher/roster", params={"class_code": class_code}, headers=headers,
        )
        roster = response.json()
        by_no = {row["student_no"]: row for row in roster}
        dump("2 roster verification", {
            "status": response.status_code,
            "count": len(roster),
            "first": by_no.get(class_code + "-001"),
            "last": by_no.get(class_code + "-096"),
        })
        assert len(roster) == 96
        assert by_no[class_code + "-001"]["real_name"] == "任轩睿"
        assert by_no[class_code + "-096"]["real_name"] == "米合尔努尔·托乎尼亚孜"

        response = client.post(
            "/api/teacher/roster",
            json={
                "class_code": class_code,
                "student_no": "TEST-MANUAL-001",
                "real_name": "手动同学",
            },
            headers=headers,
        )
        dump("3 manual add", {"status": response.status_code, "body": response.json()})
        assert response.status_code == 200
        response = client.post(
            "/api/teacher/roster",
            json={
                "class_code": class_code,
                "student_no": "TEST-MANUAL-001",
                "real_name": "重复同学",
            },
            headers=headers,
        )
        dump("3 duplicate add", {"status": response.status_code, "body": response.json()})
        assert response.status_code == 409
        response = client.get(
            "/api/teacher/roster", params={"class_code": class_code}, headers=headers,
        )
        assert len(response.json()) == 97

        response = client.patch(
            "/api/teacher/roster/" + class_code + "-001",
            json={
                "class_code": class_code,
                "student_no": class_code + "-001",
                "real_name": "任轩睿(测试)",
            },
            headers=headers,
        )
        dump("4 edit name", {"status": response.status_code, "body": response.json()})
        assert response.status_code == 200
        response = client.get(
            "/api/teacher/roster", params={"class_code": class_code}, headers=headers,
        )
        edited = {row["student_no"]: row for row in response.json()}
        assert edited[class_code + "-001"]["real_name"] == "任轩睿(测试)"
        response = client.patch(
            "/api/teacher/roster/" + class_code + "-001",
            json={
                "class_code": class_code,
                "student_no": class_code + "-001",
                "real_name": "任轩睿",
            },
            headers=headers,
        )
        assert response.status_code == 200

        response = client.delete(
            "/api/teacher/roster/TEST-MANUAL-001",
            params={"class_code": class_code},
            headers=headers,
        )
        dump("5 delete manual row", {"status": response.status_code, "body": response.json()})
        assert response.status_code == 200
        response = client.get(
            "/api/teacher/roster", params={"class_code": class_code}, headers=headers,
        )
        assert len(response.json()) == 96

        response = client.get("/api/teacher/roster/template", headers=headers)
        template = response.content
        dump("7a template", {
            "status": response.status_code,
            "content_type": response.headers.get("content-type"),
            "bom_hex": template[:3].hex(),
            "text": template.decode("utf-8-sig"),
        })
        assert response.status_code == 200
        assert template.startswith(b"\xef\xbb\xbf")
        parsed_template = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("template.csv", template, "text/csv")},
            data={"class_code": class_code},
            headers=headers,
        ).json()
        dump("7b template parsed", {
            "summary": parsed_template["summary"],
            "rows": parsed_template["rows"],
        })
        assert parsed_template["summary"]["total"] == 2
        assert parsed_template["summary"]["ok"] == 2

        no_name = client.post(
            "/api/teacher/roster/parse",
            files={"file": ("a.csv", b"a,b\n1,2\n", "text/csv")},
            data={"class_code": class_code},
            headers=headers,
        )
        dump("8 no name column", {
            "status": no_name.status_code,
            "body": no_name.json(),
        })
        assert no_name.status_code == 400
        assert "找不到姓名列，请指定列或下载模板" in no_name.json()["detail"]

        skip_parse = client.post(
            "/api/teacher/roster/parse",
            files={
                "file": (
                    "skip.csv",
                    "学号,姓名\nS1001,跳过甲\nS1002,跳过乙\n".encode("utf-8"),
                    "text/csv",
                ),
            },
            data={"class_code": class_code},
            headers=headers,
        ).json()
        skip_import = client.post(
            "/api/teacher/roster/import",
            json={
                "class_code": class_code,
                "token_from_parse": skip_parse["token_from_parse"],
                "skipped_lines": [2, 3],
            },
            headers=headers,
        )
        dump("skip rows import", {"status": skip_import.status_code, "body": skip_import.json()})
        assert skip_import.status_code == 200
        assert skip_import.json()["added"] == 0
        assert skip_import.json()["skipped"] == 2

        foreign = client.get(
            "/api/teacher/roster", params={"class_code": "NOTOWN"}, headers=headers,
        )
        no_token = client.get(
            "/api/teacher/roster", params={"class_code": class_code},
        )
        dump("9 permissions", {
            "foreign": {"status": foreign.status_code, "body": foreign.json()},
            "no_token": {"status": no_token.status_code, "body": no_token.json()},
        })
        assert foreign.status_code == 403
        assert no_token.status_code == 403

        after = counts(temp_db)
        dump("10 protected data counts", {"before": before, "after": after})
        for table in ("questions", "attempts", "users", "classes"):
            assert before[table] == after[table]
        assert before["questions"] == 342
        assert before["attempts"] == 43
        assert before["users"] == 4
        assert after["roster"] == 96
        print("\n[PASS] ROSTER_IMPORT2 API acceptance")
        print("[TEMP_DB] " + temp_db)


if __name__ == "__main__":
    main()
