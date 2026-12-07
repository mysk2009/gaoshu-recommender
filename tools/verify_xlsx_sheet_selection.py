# -*- coding: utf-8 -*-
"""Acceptance checks for xlsx worksheet selection during import preview."""
import csv
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
from collections import Counter

import openpyxl


ROOT = Path(__file__).resolve().parents[1]
REAL_XLSX = Path(
    os.environ.get(
        "VERIFY_XLSX",
        r"C:\Users\mysk2008\Desktop\竞赛题_同济上册_标注_最终版_已对齐.xlsx",
    )
)
REAL_DB = ROOT / "data" / "questions.db"
BASE_DB = ROOT / "data" / "questions.db.initial"


def md5(path):
    digest = hashlib.md5()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def summary(report):
    return {
        "total": report.get("total"),
        "pass": report.get("pass"),
        "warn": report.get("warn"),
        "reject": report.get("reject"),
        "sheets_read": report.get("sheets_read"),
        "sheets_skipped": report.get("sheets_skipped"),
        "reject_reasons": dict(Counter(
            str(item.get("reason") or "")
            for item in (report.get("rejects") or [])
        )),
    }


def save_csv(source, target):
    workbook = openpyxl.load_workbook(source, data_only=True)
    worksheet = workbook["标注"]
    with target.open("w", encoding="utf-8-sig", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerows(worksheet.iter_rows(values_only=True))


def make_single_sheet(source, target):
    workbook = openpyxl.load_workbook(source)
    for worksheet in list(workbook.worksheets):
        if worksheet.title != "标注":
            workbook.remove(worksheet)
    workbook.save(target)


def make_multi_question(source, target):
    workbook = openpyxl.load_workbook(source)
    for worksheet in list(workbook.worksheets):
        if worksheet.title != "标注":
            workbook.remove(worksheet)
    source_sheet = workbook["标注"]
    extra = workbook.create_sheet("补充题库")
    for row in source_sheet.iter_rows(min_row=1, max_row=3, values_only=True):
        extra.append(row)
    workbook.save(target)


def make_no_stem(target):
    workbook = openpyxl.Workbook()
    worksheet = workbook.active
    worksheet.title = "说明"
    worksheet.append(["A", "B", "C"])
    worksheet.append(["甲", "乙", "丙"])
    worksheet.append(["1", "2", "3"])
    worksheet.append(["x", "y", "z"])
    workbook.save(target)


def main():
    real_db_md5_before = md5(REAL_DB)
    temp_root = Path(tempfile.mkdtemp(prefix="gaoshu-xlsx-sheet-"))
    data_dir = temp_root / "data"
    data_dir.mkdir(parents=True)
    temp_db = data_dir / "questions.db"
    shutil.copy2(BASE_DB, temp_db)
    for name in ("knowledge_points.json", "questions.csv", "qbank_official.json"):
        source = ROOT / "data" / name
        if source.exists():
            shutil.copy2(source, data_dir / name)

    os.environ["GS_DATA_DIR"] = str(data_dir)
    os.environ["DB_PATH"] = str(temp_db)
    os.environ["ADMIN_TOKEN"] = "xlsx-sheet-acceptance"
    os.environ["GS_NO_NODE"] = "1"
    sys.path.insert(0, str(ROOT))

    from app import import_csv
    from app.main import app
    from fastapi.testclient import TestClient

    single_xlsx = temp_root / "single.xlsx"
    multi_xlsx = temp_root / "multi.xlsx"
    no_stem_xlsx = temp_root / "no_stem.xlsx"
    source_csv = temp_root / "source.csv"
    make_single_sheet(REAL_XLSX, single_xlsx)
    make_multi_question(REAL_XLSX, multi_xlsx)
    make_no_stem(no_stem_xlsx)
    save_csv(REAL_XLSX, source_csv)

    outputs = {}
    outputs["1_real_api_preview"] = None
    with TestClient(app) as client:
        with REAL_XLSX.open("rb") as stream:
            response = client.post(
                "/api/admin/import/preview",
                headers={"X-Admin-Token": os.environ["ADMIN_TOKEN"]},
                files={
                    "file": (
                        REAL_XLSX.name,
                        stream,
                        "application/vnd.openxmlformats-officedocument."
                        "spreadsheetml.sheet",
                    )
                },
            )
        response.raise_for_status()
        preview = response.json()
        outputs["1_real_api_preview"] = summary(preview)

        restore = client.get(
            "/api/admin/import/preview/%s" % preview["token"],
            headers={"X-Admin-Token": os.environ["ADMIN_TOKEN"]},
        )
        restore.raise_for_status()
        restored = restore.json()
        outputs["1b_restored_preview_sheets"] = {
            "sheets_read": restored.get("sheets_read"),
            "sheets_skipped": restored.get("sheets_skipped"),
        }

        commit_lines = [
            item["line"]
            for item in preview.get("items") or []
            if item.get("status") != "reject"
        ]
        commit = client.post(
            "/api/admin/import/commit",
            headers={"X-Admin-Token": os.environ["ADMIN_TOKEN"]},
            json={"token": preview["token"], "lines": commit_lines},
        )
        commit.raise_for_status()
        committed = commit.json()
        outputs["6_commit_real_excel"] = {
            "ok": committed.get("ok"),
            "queued": committed.get("queued"),
            "rejected": committed.get("rejected"),
            "selected_lines": len(commit_lines),
        }

    outputs["2_single_sheet"] = summary(import_csv.preview_file(single_xlsx))
    outputs["3_multi_question_sheets"] = summary(
        import_csv.preview_file(multi_xlsx)
    )
    outputs["4_no_stem_fallback"] = summary(
        import_csv.preview_file(no_stem_xlsx)
    )
    outputs["5_csv"] = summary(import_csv.preview_file(source_csv))

    saved_openpyxl = sys.modules.get("openpyxl")
    try:
        sys.modules["openpyxl"] = None
        zip_rows = import_csv._xlsx_rows(REAL_XLSX)
    finally:
        if saved_openpyxl is None:
            sys.modules.pop("openpyxl", None)
        else:
            sys.modules["openpyxl"] = saved_openpyxl
    outputs["zip_branch_real_excel"] = {
        "rows": len(zip_rows),
        "sheets_read": zip_rows.sheets_read,
        "sheets_skipped": zip_rows.sheets_skipped,
    }

    real_db_md5_after = md5(REAL_DB)
    outputs["8_real_db_md5"] = {
        "before": real_db_md5_before,
        "after": real_db_md5_after,
        "unchanged": real_db_md5_before == real_db_md5_after,
        "acceptance_db": str(temp_db),
        "acceptance_db_base": str(BASE_DB),
    }
    outputs["temp_root"] = str(temp_root)
    print(json.dumps(outputs, ensure_ascii=False, indent=2))

    assert outputs["1_real_api_preview"]["total"] == 100
    assert outputs["1_real_api_preview"]["reject"] == 0
    assert outputs["2_single_sheet"]["total"] == 100
    assert outputs["3_multi_question_sheets"]["total"] == 102
    assert outputs["4_no_stem_fallback"]["total"] == 3
    assert outputs["5_csv"]["total"] == 100
    assert outputs["6_commit_real_excel"]["ok"] >= 90
    assert outputs["zip_branch_real_excel"]["rows"] == 100
    assert outputs["8_real_db_md5"]["unchanged"]


if __name__ == "__main__":
    main()
