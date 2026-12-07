# -*- coding: utf-8 -*-
"""名单 CSV / XLSX 模板接口与本项目解析器验收。"""
import importlib.abc
import json
import os
import sqlite3
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
XLSX_MIME = (
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
)
REQUIRED_XLSX_PARTS = {
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels",
    "xl/worksheets/sheet1.xml",
}

if ROOT not in sys.path:
    sys.path.insert(0, ROOT)


def dump(label, value):
    print("\n[%s]" % label)
    print(json.dumps(value, ensure_ascii=False, indent=2))


def db_counts(path):
    with sqlite3.connect(path) as connection:
        return {
            table: connection.execute(
                "SELECT COUNT(*) FROM " + table
            ).fetchone()[0]
            for table in ("questions", "attempts", "users", "roster")
        }


class BlockOpenpyxl(importlib.abc.MetaPathFinder):
    def find_spec(self, fullname, path=None, target=None):
        if fullname == "openpyxl" or fullname.startswith("openpyxl."):
            raise ModuleNotFoundError("openpyxl intentionally blocked")
        return None


def parse_without_openpyxl(roster_module, path, filename, class_code):
    """强制走项目自己的 zip 回退，验证运行环境无 openpyxl 也可读。"""
    cached = sys.modules.pop("openpyxl", None)
    blocker = BlockOpenpyxl()
    sys.meta_path.insert(0, blocker)
    try:
        headers, raw_rows = roster_module.read_roster_table(path, filename)
        rows = roster_module.validate_rows(
            raw_rows,
            class_code,
            {class_code},
            student_no_col="学号",
            real_name_col="姓名",
            auto_generate_no=False,
        )
        return headers, raw_rows, rows
    finally:
        sys.meta_path.remove(blocker)
        if cached is not None:
            sys.modules["openpyxl"] = cached


def main():
    temp_dir = tempfile.mkdtemp(prefix="gaoshu-roster-template-")
    temp_db = os.path.join(temp_dir, "questions.db")
    with sqlite3.connect(SOURCE_DB) as source, sqlite3.connect(temp_db) as target:
        source.backup(target)

    os.environ["DB_PATH"] = temp_db
    os.environ["GS_DATA_DIR"] = temp_dir
    os.environ["ADMIN_TOKEN"] = "roster-template-acceptance"

    from fastapi.testclient import TestClient
    from app import auth, db, roster
    from app.main import app

    before = db_counts(SOURCE_DB)
    with TestClient(app) as client:
        db.init_db()
        with db.conn() as connection:
            teacher = connection.execute(
                "SELECT id FROM users WHERE role='teacher' ORDER BY id LIMIT 1"
            ).fetchone()
        if not teacher:
            raise RuntimeError("验收库没有教师账号")
        teacher_id = teacher["id"]
        token = auth.make_token(teacher_id, "teacher")
        headers = {"Authorization": "Bearer " + token}
        class_code = db.create_class(teacher_id, "模板验收班")["code"]

        csv_response = client.get(
            "/api/teacher/roster/template",
            params={"format": "csv"},
            headers=headers,
        )
        xlsx_response = client.get(
            "/api/teacher/roster/template",
            params={"format": "xlsx"},
            headers=headers,
        )
        default_response = client.get(
            "/api/teacher/roster/template",
            headers=headers,
        )

        csv_path = os.path.join(temp_dir, "roster_template.csv")
        xlsx_path = os.path.join(temp_dir, "roster_template.xlsx")
        with open(csv_path, "wb") as handle:
            handle.write(csv_response.content)
        with open(xlsx_path, "wb") as handle:
            handle.write(xlsx_response.content)

        csv_headers, csv_raw_rows = roster.read_roster_table(
            csv_path, "roster_template.csv",
        )
        csv_rows = roster.validate_rows(
            csv_raw_rows,
            class_code,
            {class_code},
            student_no_col="学号",
            real_name_col="姓名",
            auto_generate_no=False,
        )
        xlsx_headers, xlsx_raw_rows, xlsx_rows = parse_without_openpyxl(
            roster, xlsx_path, "roster_template.xlsx", class_code,
        )

        api_parse = {}
        for file_format, path, mime in (
            ("csv", csv_path, "text/csv"),
            (
                "xlsx",
                xlsx_path,
                XLSX_MIME,
            ),
        ):
            with open(path, "rb") as handle:
                response = client.post(
                    "/api/teacher/roster/parse",
                    files={
                        "file": (
                            "roster_template." + file_format,
                            handle.read(),
                            mime,
                        ),
                    },
                    data={"class_code": class_code},
                    headers=headers,
                )
            api_parse[file_format] = {
                "status": response.status_code,
                "summary": response.json().get("summary"),
            }

        with zipfile.ZipFile(xlsx_path) as archive:
            xlsx_parts = archive.namelist()

        csv_text = csv_response.content.decode("utf-8")
        result = {
            "csv": {
                "status": csv_response.status_code,
                "content_type": csv_response.headers.get("content-type"),
                "content_disposition": csv_response.headers.get(
                    "content-disposition",
                ),
                "prefix_repr": repr(csv_text[:6]),
                "headers": csv_headers,
                "raw_rows": [row for _, row in csv_raw_rows],
                "validated_count": len(csv_rows),
                "ok_count": sum(row["status"] == "ok" for row in csv_rows),
            },
            "xlsx": {
                "status": xlsx_response.status_code,
                "content_type": xlsx_response.headers.get("content-type"),
                "content_disposition": xlsx_response.headers.get(
                    "content-disposition",
                ),
                "zip_parts": xlsx_parts,
                "headers": xlsx_headers,
                "raw_rows": [row for _, row in xlsx_raw_rows],
                "validated_count": len(xlsx_rows),
                "ok_count": sum(row["status"] == "ok" for row in xlsx_rows),
                "openpyxl_blocked_for_readback": True,
            },
            "default_format": {
                "status": default_response.status_code,
                "content_type": default_response.headers.get("content-type"),
                "same_as_csv": default_response.content == csv_response.content,
            },
            "api_parse": api_parse,
            "source_counts_before": before,
            "source_counts_after": db_counts(SOURCE_DB),
            "temp_dir": temp_dir,
        }
        dump("roster template acceptance", result)

        assert csv_response.status_code == 200
        assert csv_response.headers["content-type"].startswith("text/csv")
        assert csv_text.startswith("\ufeff学号,姓名")
        assert csv_headers == ["学号", "姓名"]
        assert len(csv_rows) == 2
        assert all(row["status"] == "ok" for row in csv_rows)
        assert xlsx_response.status_code == 200
        assert xlsx_response.headers["content-type"] == XLSX_MIME
        assert xlsx_response.headers["content-disposition"] == (
            'attachment; filename="roster_template.xlsx"'
        )
        assert REQUIRED_XLSX_PARTS <= set(xlsx_parts)
        assert xlsx_headers == ["学号", "姓名"]
        assert len(xlsx_rows) == 2
        assert all(row["status"] == "ok" for row in xlsx_rows)
        assert api_parse["csv"]["status"] == 200
        assert api_parse["csv"]["summary"]["ok"] == 2
        assert api_parse["xlsx"]["status"] == 200
        assert api_parse["xlsx"]["summary"]["ok"] == 2
        assert before == db_counts(SOURCE_DB)
        assert before["questions"] == 342
        assert before["attempts"] == 43
        assert before["users"] == 4
        assert before["roster"] == 96
        print("\n[PASS] roster CSV/XLSX template acceptance completed")


if __name__ == "__main__":
    main()
