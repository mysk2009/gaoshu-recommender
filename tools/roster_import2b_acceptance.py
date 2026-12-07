# -*- coding: utf-8 -*-
"""脱敏验收：ROSTER_IMPORT2B 模板接口、真实花名册与名单写操作。"""
import json
import os
import shutil
import sqlite3
import sys
import tempfile


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
ROSTER_FILE = os.environ.get("ROSTER_FILE", "").strip()


def table_counts(db_path):
    connection = sqlite3.connect(db_path)
    try:
        return {
            table: connection.execute(
                "SELECT COUNT(*) FROM " + table
            ).fetchone()[0]
            for table in ("questions", "attempts", "users", "classes", "roster")
        }
    finally:
        connection.close()


def emit(label, value):
    print("[%s] %s" % (label, json.dumps(value, ensure_ascii=False, sort_keys=True)))


def main():
    if not ROSTER_FILE or not os.path.isfile(ROSTER_FILE):
        raise RuntimeError("请通过 ROSTER_FILE 指向真实花名册 xlsx")

    temp_dir = tempfile.mkdtemp(
        prefix="roster-import2b-", dir=os.path.join(ROOT, "tmp"),
    )
    temp_db = os.path.join(temp_dir, "questions.db")
    try:
        with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(temp_db) as target:
            source.backup(target)
        with sqlite3.connect(temp_db) as connection:
            connection.execute("DELETE FROM roster")
            connection.commit()

        source_counts = table_counts(SOURCE_DB)
        before_counts = table_counts(temp_db)
        emit("source_counts_before", source_counts)

        os.environ["DB_PATH"] = temp_db
        os.environ["GS_DATA_DIR"] = temp_dir
        os.environ["ADMIN_TOKEN"] = "roster-import2b-acceptance-admin"

        if ROOT not in sys.path:
            sys.path.insert(0, ROOT)

        from fastapi.testclient import TestClient
        from app import auth, db, roster
        from app.main import app

        with TestClient(app) as client:
            db.init_db()
            with db.conn() as connection:
                teacher = connection.execute(
                    "SELECT id FROM users WHERE role='teacher' ORDER BY id LIMIT 1"
                ).fetchone()
            if not teacher:
                raise RuntimeError("测试库没有教师账号")
            classes = db.list_classes(teacher["id"])
            if not classes:
                raise RuntimeError("测试教师没有班级")
            class_code = classes[0]["code"]
            token = auth.make_token(teacher["id"], "teacher")
            headers = {"Authorization": "Bearer " + token}

            headers_read, raw_rows = roster.read_roster_table(
                ROSTER_FILE, os.path.basename(ROSTER_FILE),
            )
            auto_rows = roster.validate_rows(
                raw_rows, class_code, {class_code},
                student_no_col=None,
                auto_generate_no=True,
                auto_no_prefix=class_code,
            )
            auto_summary = roster.summary(auto_rows)
            emit("2_real_roster_auto_generate", {
                "headers": headers_read,
                "summary": auto_summary,
            })
            assert auto_summary["total"] == 96
            assert auto_summary["ok"] == 96
            assert auto_summary["auto_no"] == 96
            assert auto_summary["invalid"] == 0

            no_auto_rows = roster.validate_rows(
                raw_rows, class_code, {class_code},
                student_no_col="序号",
                auto_generate_no=False,
            )
            no_auto_summary = roster.summary(no_auto_rows)
            emit("3_real_roster_no_auto_generate", {
                "summary": no_auto_summary,
                "expected": "序号不是合法学号，因此全部 invalid",
            })
            assert no_auto_summary["total"] == 96
            assert no_auto_summary["ok"] == 0
            assert no_auto_summary["invalid"] == 96

            response = client.get("/api/teacher/roster/template", headers=headers)
            template = response.content
            emit("1_template_headers", {
                "status": response.status_code,
                "content_type": response.headers.get("content-type"),
                "content_disposition": response.headers.get("content-disposition"),
                "bom_hex": template[:3].hex(),
            })
            assert response.status_code == 200
            assert response.headers["content-type"].startswith("text/csv")
            assert response.headers["content-disposition"] == (
                'attachment; filename="roster_template.csv"'
            )
            assert template.startswith(b"\xef\xbb\xbf")
            template_text = template.decode("utf-8-sig")
            assert template_text == (
                "学号,姓名\n202601001,张小明\n202601002,李小红\n"
            )

            parsed_template = client.post(
                "/api/teacher/roster/parse",
                files={"file": ("roster_template.csv", template, "text/csv")},
                data={"class_code": class_code},
                headers=headers,
            )
            parsed_template.raise_for_status()
            template_summary = parsed_template.json()["summary"]
            emit("1_template_parse_summary", template_summary)
            assert template_summary["total"] == 2
            assert template_summary["ok"] == 2
            assert template_summary["invalid"] == 0

            response = client.post(
                "/api/teacher/roster",
                json={
                    "class_code": class_code,
                    "student_no": "ACCEPT-9001",
                    "real_name": "验收同学甲",
                },
                headers=headers,
            )
            emit("4_manual_add", {"status": response.status_code})
            assert response.status_code == 200
            roster_after_add = client.get(
                "/api/teacher/roster",
                params={"class_code": class_code},
                headers=headers,
            ).json()
            assert len(roster_after_add) == 1

            duplicate = client.post(
                "/api/teacher/roster",
                json={
                    "class_code": class_code,
                    "student_no": "ACCEPT-9001",
                    "real_name": "验收同学乙",
                },
                headers=headers,
            )
            emit("4_manual_add_duplicate", {
                "status": duplicate.status_code,
                "detail": duplicate.json().get("detail"),
            })
            assert duplicate.status_code == 409
            assert "学号已存在" in duplicate.json()["detail"]
            assert len(client.get(
                "/api/teacher/roster",
                params={"class_code": class_code},
                headers=headers,
            ).json()) == 1

            edited = client.patch(
                "/api/teacher/roster/ACCEPT-9001",
                json={
                    "class_code": class_code,
                    "student_no": "ACCEPT-9001",
                    "real_name": "验收同学改名",
                },
                headers=headers,
            )
            assert edited.status_code == 200
            roster_after_edit = client.get(
                "/api/teacher/roster",
                params={"class_code": class_code},
                headers=headers,
            ).json()
            assert roster_after_edit[0]["real_name"] == "验收同学改名"
            emit("5_edit_name", {
                "status": edited.status_code,
                "persisted": True,
            })

            deleted = client.delete(
                "/api/teacher/roster/ACCEPT-9001",
                params={"class_code": class_code},
                headers=headers,
            )
            assert deleted.status_code == 200
            roster_after_delete = client.get(
                "/api/teacher/roster",
                params={"class_code": class_code},
                headers=headers,
            ).json()
            assert roster_after_delete == []
            emit("5_delete", {
                "status": deleted.status_code,
                "remaining": len(roster_after_delete),
            })

            skipped_parse = client.post(
                "/api/teacher/roster/parse",
                files={
                    "file": (
                        "skip.csv",
                        "学号,姓名\nSKIP-1001,验收甲\nSKIP-1002,验收乙\n".encode("utf-8"),
                        "text/csv",
                    ),
                },
                data={"class_code": class_code},
                headers=headers,
            ).json()
            skipped_import = client.post(
                "/api/teacher/roster/import",
                json={
                    "class_code": class_code,
                    "token_from_parse": skipped_parse["token_from_parse"],
                    "skipped_lines": [2, 3],
                },
                headers=headers,
            )
            emit("skip_rows_import", {
                "status": skipped_import.status_code,
                "body": skipped_import.json(),
            })
            assert skipped_import.status_code == 200
            assert skipped_import.json()["skipped"] == 2
            assert skipped_import.json()["added"] == 0

            foreign = client.get(
                "/api/teacher/roster",
                params={"class_code": "NOTOWN"},
                headers=headers,
            )
            no_token = client.get(
                "/api/teacher/roster/template",
            )
            emit("6_permissions", {
                "foreign_class_status": foreign.status_code,
                "no_token_template_status": no_token.status_code,
            })
            assert foreign.status_code == 403
            assert no_token.status_code == 403

            after_counts = table_counts(temp_db)
            source_counts_after = table_counts(SOURCE_DB)
            emit("7_protected_counts", {
                "source_before": source_counts,
                "source_after": source_counts_after,
                "isolated_before": before_counts,
                "isolated_after": after_counts,
            })
            for table in ("questions", "attempts", "users", "classes"):
                assert before_counts[table] == after_counts[table]
                assert source_counts[table] == source_counts_after[table]
            assert source_counts["questions"] == 342
            assert source_counts["attempts"] == 43
            assert source_counts["users"] == 4

        print("[PASS] ROSTER_IMPORT2B 后端与真实花名册验收")
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)


if __name__ == "__main__":
    main()
