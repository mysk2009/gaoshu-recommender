# -*- coding: utf-8 -*-
"""End-to-end acceptance for formula-safe solution splitting.

All API checks run against a temporary copy of data/questions.db. The real
database is only read and its MD5 is compared before and after.
"""
from __future__ import annotations

import collections
import csv
import hashlib
import json
import os
from pathlib import Path
import random
import shutil
import sqlite3
import sys
import tempfile
import time


ROOT = Path(__file__).resolve().parents[1]
REAL_DB = ROOT / "data" / "questions.db"
DESKTOP = Path.home() / "Desktop"
REAL_XLSX = DESKTOP / "竞赛题_同济上册_标注_最终版_已对齐.xlsx"
sys.path.insert(0, str(ROOT))


def md5(path: Path) -> str:
    digest = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def copy_database(destination: Path, *, empty_business_data: bool = False) -> None:
    source = sqlite3.connect(
        "file:%s?mode=ro" % REAL_DB.as_posix(),
        uri=True,
    )
    target = sqlite3.connect(destination)
    try:
        source.backup(target)
        if not empty_business_data:
            return
        target.execute("PRAGMA foreign_keys=OFF")
        tables = (
            "attempts",
            "diagnostic_sessions",
            "diagnostic_submissions",
            "edit_log",
            "favorites",
            "import_batches",
            "import_preview",
            "kp_reports",
            "kp_stats",
            "mastery",
            "practice_reasons",
            "questions",
            "review_archive",
            "sync_attempts",
            "sync_devices",
            "user_hidden",
            "wrongbook_dismissed",
        )
        for table in tables:
            target.execute('DELETE FROM "%s"' % table)
        target.commit()
    finally:
        target.close()
        source.close()


def write_csv(path: Path, rows: list[dict[str, str]]) -> None:
    with path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=("题干", "答案", "解析", "知识点"),
        )
        writer.writeheader()
        writer.writerows(rows)


def question(stem: str, solution: str) -> dict[str, str]:
    return {
        "题干": stem,
        "答案": "见解析",
        "解析": solution,
        "知识点": "",
    }


def response_json(response) -> dict:
    payload = response.json()
    if response.status_code != 200:
        return payload.get("detail") or payload
    return payload


def reject_distribution(rejects: list[dict]) -> dict[str, int]:
    counts = collections.Counter()
    for item in rejects:
        reason = str(item.get("reason") or "")
        if "公式 $ 未配对" in reason:
            key = "公式 $ 未配对"
        elif "$ 未配对" in reason:
            key = "其他 $ 未配对"
        elif "渲染失败" in reason:
            key = "其他渲染失败"
        elif "题干与知识点已存在" in reason:
            key = "题干与知识点已存在"
        else:
            key = reason.split("：", 1)[-1][:80] or "未说明原因"
        counts[key] += 1
    return dict(counts)


def main() -> int:
    real_md5_before = md5(REAL_DB)
    with tempfile.TemporaryDirectory(prefix="solution-split-acceptance-") as raw:
        temp = Path(raw)
        data_dir = temp / "data"
        data_dir.mkdir()
        shutil.copy2(
            ROOT / "data" / "knowledge_points.json",
            data_dir / "knowledge_points.json",
        )
        db_copy = data_dir / "questions.db"
        copy_database(db_copy, empty_business_data=True)

        os.environ["GS_DATA_DIR"] = str(data_dir)
        os.environ["DB_PATH"] = str(db_copy)
        os.environ["ADMIN_TOKEN"] = "acceptance-token"
        os.environ["GS_NO_NODE"] = "1"

        from fastapi.testclient import TestClient  # noqa: PLC0415

        from app import db, import_csv  # noqa: PLC0415
        from app.main import app  # noqa: PLC0415

        client = TestClient(app)
        headers = {"X-Admin-Token": "acceptance-token"}

        with REAL_XLSX.open("rb") as handle:
            started = time.perf_counter()
            preview_response = client.post(
                "/api/admin/import/preview",
                headers=headers,
                files={
                    "file": (
                        REAL_XLSX.name,
                        handle,
                        "application/vnd.openxmlformats-officedocument."
                        "spreadsheetml.sheet",
                    ),
                },
            )
            preview_seconds = time.perf_counter() - started
        preview = response_json(preview_response)
        commit_response = client.post(
            "/api/admin/import/commit",
            headers=headers,
            json={"token": preview.get("token")},
        )
        commit = response_json(commit_response)

        real_excel = {
            "file": REAL_XLSX.name,
            "preview_http": preview_response.status_code,
            "preview": {
                key: preview.get(key)
                for key in ("total", "pass", "warn", "reject")
            },
            "preview_seconds": round(preview_seconds, 4),
            "commit_http": commit_response.status_code,
            "ok": commit.get("ok"),
            "rejected": commit.get("rejected"),
            "skipped": len(commit.get("skipped") or []),
            "failed": len(commit.get("failed") or []),
            "reject_reasons": reject_distribution(commit.get("rejects") or []),
            "unpaired_dollar_rejects": sum(
                "公式 $ 未配对" in str(item.get("reason") or "")
                for item in (commit.get("rejects") or [])
            ),
            "reject_samples": (commit.get("rejects") or [])[:3],
        }
        if preview_response.status_code != 200:
            raise AssertionError(real_excel)
        if preview.get("total") != 333:
            raise AssertionError(real_excel)
        if preview_seconds >= 1.0:
            raise AssertionError(real_excel)
        if commit_response.status_code != 200 or commit.get("ok") != 99:
            raise AssertionError(real_excel)
        if real_excel["unpaired_dollar_rejects"] != 0:
            raise AssertionError(real_excel)

        rows = import_csv.detect_and_read(str(REAL_XLSX))
        solution_rows = []
        for line, row in rows:
            solution = import_csv._pick(row, import_csv.SOLUTION_KEYS)
            if (
                str(line).startswith("标注!")
                and solution
                and import_csv._formula_dollar_count(solution) % 2 == 0
            ):
                solution_rows.append((line, solution))
        selected = random.Random(20261126).sample(solution_rows, 20)
        sample_results = []
        for line, solution in selected:
            steps = import_csv.split_solution_text(solution)
            dollar_counts = [
                import_csv._formula_dollar_count(step) for step in steps
            ]
            if not steps or any(count % 2 for count in dollar_counts):
                raise AssertionError((line, dollar_counts))
            sample_results.append({
                "line": line,
                "steps": [
                    {
                        "text": step,
                        "dollars": count,
                    }
                    for step, count in zip(steps, dollar_counts)
                ],
            })

        bad_csv = temp / "true_bad.csv"
        write_csv(
            bad_csv,
            [question(
                "手工坏解析真不安全回归（整段美元符未配对）。",
                "推导写到一半 $x+1。",
            )],
        )
        with bad_csv.open("rb") as handle:
            bad_preview_response = client.post(
                "/api/admin/import/preview",
                headers=headers,
                files={"file": (bad_csv.name, handle, "text/csv")},
            )
        bad_preview = response_json(bad_preview_response)
        bad_commit_response = client.post(
            "/api/admin/import/commit",
            headers=headers,
            json={"token": bad_preview.get("token")},
        )
        bad_commit = response_json(bad_commit_response)
        bad_rejects = bad_commit.get("rejects") or []
        bad_reason = str((bad_rejects[0] if bad_rejects else {}).get("reason") or "")
        true_bad = {
            "preview_http": bad_preview_response.status_code,
            "preview_status": {
                key: bad_preview.get(key)
                for key in ("total", "pass", "warn", "reject")
            },
            "commit_http": bad_commit_response.status_code,
            "rejected": bad_commit.get("rejected"),
            "reason": bad_reason,
        }
        expected = "解析里 $ 未配对（整段共 1 个 $）——原文："
        if bad_commit_response.status_code != 400:
            raise AssertionError(true_bad)
        if bad_commit.get("rejected") != 1 or expected not in bad_reason:
            raise AssertionError(true_bad)

        multi_csv = temp / "multi_formula.csv"
        write_csv(
            multi_csv,
            [
                question(
                    "多公式解析回归第 %02d 题。" % index,
                    "$a$；$b$；$c$",
                )
                for index in range(1, 11)
            ],
        )
        with multi_csv.open("rb") as handle:
            multi_preview_response = client.post(
                "/api/admin/import/preview",
                headers=headers,
                files={"file": (multi_csv.name, handle, "text/csv")},
            )
        multi_preview = response_json(multi_preview_response)
        multi_commit_response = client.post(
            "/api/admin/import/commit",
            headers=headers,
            json={"token": multi_preview.get("token")},
        )
        multi_commit = response_json(multi_commit_response)
        with db.conn() as connection:
            stored = connection.execute(
                "SELECT solution FROM questions "
                "WHERE stem LIKE '多公式解析回归第 %'"
            ).fetchall()
        stored_steps = [json.loads(row["solution"] or "[]") for row in stored]
        multi_formula = {
            "preview_http": multi_preview_response.status_code,
            "commit_http": multi_commit_response.status_code,
            "ok": multi_commit.get("ok"),
            "rejected": multi_commit.get("rejected"),
            "stored": len(stored_steps),
            "step_counts": [len(steps) for steps in stored_steps],
            "all_steps_even": all(
                import_csv._formula_dollar_count(step) % 2 == 0
                for steps in stored_steps
                for step in steps
            ),
        }
        if (
            multi_commit.get("ok") != 10
            or len(stored_steps) != 10
            or any(len(steps) < 2 for steps in stored_steps)
            or not multi_formula["all_steps_even"]
        ):
            raise AssertionError(multi_formula)

        real_md5_after = md5(REAL_DB)
        output = {
            "real_excel": real_excel,
            "random_split": {
                "checked": len(sample_results),
                "all_even": True,
                "printed": 5,
                "samples": sample_results[:5],
            },
            "true_bad": true_bad,
            "multi_formula": multi_formula,
            "real_db_md5_before": real_md5_before,
            "real_db_md5_after": real_md5_after,
            "real_db_unchanged": real_md5_before == real_md5_after,
        }
        if real_md5_before != real_md5_after:
            raise AssertionError(output)
        print(json.dumps(output, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
