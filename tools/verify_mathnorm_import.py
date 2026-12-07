# -*- coding: utf-8 -*-
"""Regression and acceptance checks for import KaTeX validation.

The script works exclusively against a temporary copy of data/questions.db.
It prints the raw acceptance results and compares the real database MD5 before
and after the run.
"""
from __future__ import annotations

import csv
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import sys
import tempfile
import time
import uuid


ROOT = Path(__file__).resolve().parents[1]
REAL_DB = ROOT / "data" / "questions.db"
sys.path.insert(0, str(ROOT))


def file_md5(path: Path) -> str:
    digest = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest().upper()


def copy_database(destination: Path) -> None:
    source = sqlite3.connect("file:%s?mode=ro" % REAL_DB.as_posix(), uri=True)
    target = sqlite3.connect(destination)
    try:
        source.backup(target)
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


def question(stem: str) -> dict[str, str]:
    return {
        "题干": stem,
        "答案": "见解析",
        "解析": "根据定义逐步计算，最终结论成立。",
        "知识点": "",
    }


def compact_report(report: dict) -> dict:
    return dict(report)


def main() -> int:
    real_md5_before = file_md5(REAL_DB)
    token = uuid.uuid4().hex[:8]
    results: dict[str, object] = {"real_db_md5_before": real_md5_before}

    with tempfile.TemporaryDirectory(prefix="mathnorm-verify-") as raw_temp:
        temp = Path(raw_temp)
        copy_db = temp / "questions.db"
        copy_database(copy_db)
        results["copy_db_md5_initial"] = file_md5(copy_db)
        os.environ["DB_PATH"] = str(copy_db)

        from app import db, import_csv, mathnorm  # noqa: PLC0415

        assert db.DB_PATH == str(copy_db)

        normal_formulas = [
            r"\displaystyle \sum_{i=1}^n i",
            r"\mathbb{R}",
            r"A\oplus B",
            r"a\mp b",
            r"\limsup_{n\to\infty} a_n",
            r"\deg f",
            r"\boldsymbol{x}",
            r"\mathcal{L}",
            r"\mathbf{A}",
            r"\text{当} x>0",
        ]
        normal_rows = [
            question(
                "Mathnorm standard %s %02d: $%s$"
                % (token, index, formula)
            )
            for index, formula in enumerate(normal_formulas, 1)
        ]
        normal_csv = temp / "normal.csv"
        write_csv(normal_csv, normal_rows)
        normal_report = import_csv.import_file(str(normal_csv))
        results["standard_commands"] = compact_report(normal_report)
        assert normal_report["ok"] == 10, normal_report
        assert normal_report["rejected"] == 0, normal_report
        assert normal_report["rejects"] == [], normal_report

        original_node_validator = mathnorm._validate_with_node_katex

        def forced_tolerant_error(formulas):
            return [
                (
                    r"KaTeX parse error: Undefined control sequence: "
                    r"\displaystyle at position 1"
                    if r"\displaystyle" in formula
                    else ""
                )
                for formula in formulas
            ]

        try:
            mathnorm._validate_with_node_katex = forced_tolerant_error
            _normalized, tolerant_report = mathnorm.normalize_question({
                "stem": "Forced tolerant error: $\\displaystyle x$",
                "answer": "见解析",
                "solution": ["根据定义逐步计算，最终结论成立。"],
            })
        finally:
            mathnorm._validate_with_node_katex = original_node_validator
        results["forced_tolerant_error"] = {
            "ok": tolerant_report["ok"],
            "warnings": tolerant_report["warnings"],
        }
        assert tolerant_report["ok"] is True, tolerant_report
        assert tolerant_report["warnings"][0]["tolerant_command"] == (
            "displaystyle"
        ), tolerant_report
        _normalized, tolerant_true_error = mathnorm.normalize_question({
            "stem": r"Tolerant plus true error: $\displaystyle \frac{1}$",
            "answer": "见解析",
            "solution": ["根据定义逐步计算，最终结论成立。"],
        })
        results["tolerant_plus_true_error"] = {
            "ok": tolerant_true_error["ok"],
            "error": tolerant_true_error["fields"]["stem"]["error"],
        }
        assert tolerant_true_error["ok"] is False, tolerant_true_error
        _normalized, vec_report = mathnorm.normalize_question({
            "stem": r"Vec missing argument: $\vec$",
            "answer": "见解析",
            "solution": ["根据定义逐步计算，最终结论成立。"],
        })
        results["vec_missing_argument"] = {
            "ok": vec_report["ok"],
            "error": vec_report["fields"]["stem"]["error"],
        }
        assert vec_report["ok"] is False, vec_report

        pathological_rows = [
            question("Mathnorm bad %s frac: $\\frac{1}$。" % token),
            question("Mathnorm bad %s sqrt: $\\sqrt$。" % token),
            question("Mathnorm bad %s dollar: $x+1。" % token),
            question("Mathnorm bad %s brace: $x+{1$。" % token),
            question("Mathnorm bad %s left: $\\left(x+1$。" % token),
        ]
        pathological_csv = temp / "bad.csv"
        write_csv(pathological_csv, pathological_rows)
        pathological_report = import_csv.import_file(str(pathological_csv))
        results["true_errors"] = compact_report(pathological_report)
        assert pathological_report["ok"] == 0, pathological_report
        assert pathological_report["rejected"] == 5, pathological_report
        assert [item["line"] for item in pathological_report["rejects"]] == [
            2, 3, 4, 5, 6,
        ], pathological_report
        assert all(
            "原文前 40 字" in item["reason"]
            for item in pathological_report["rejects"]
        ), pathological_report

        mixed_rows = []
        for index in range(15):
            formula = normal_formulas[index % len(normal_formulas)]
            mixed_rows.append(
                question(
                    "Mathnorm mixed %s %02d: $%s$"
                    % (token, index + 1, formula)
                )
            )
        mixed_rows.extend([
            question("Mathnorm mixed bad %s frac: $\\frac{1}$。" % token),
            question("Mathnorm mixed bad %s sqrt: $\\sqrt$。" % token),
            question("Mathnorm mixed bad %s dollar: $x+1。" % token),
            question("Mathnorm mixed bad %s brace: $x+{1$。" % token),
            question("Mathnorm mixed bad %s left: $\\left(x+1$。" % token),
        ])
        mixed_csv = temp / "mixed.csv"
        write_csv(mixed_csv, mixed_rows)
        mixed_report = import_csv.import_file(str(mixed_csv))
        results["mixed"] = compact_report(mixed_report)
        assert mixed_report["ok"] == 15, mixed_report
        assert mixed_report["rejected"] == 5, mixed_report
        assert [item["line"] for item in mixed_report["rejects"]] == [
            17, 18, 19, 20, 21,
        ], mixed_report

        duplicate_csv = temp / "duplicate.csv"
        write_csv(duplicate_csv, [normal_rows[0]])
        duplicate_report = import_csv.import_file(str(duplicate_csv))
        results["duplicate"] = compact_report(duplicate_report)
        assert duplicate_report["ok"] == 0, duplicate_report
        assert duplicate_report["rejected"] == 1, duplicate_report
        duplicate_reason = duplicate_report["rejects"][0]["reason"]
        hit_id = duplicate_reason.split("与 ", 1)[1].split(" 重复", 1)[0]
        assert hit_id.startswith("GS"), duplicate_report
        results["duplicate_hit_id"] = hit_id
        with db.conn() as connection:
            hit_stem = connection.execute(
                "SELECT stem FROM questions WHERE id=?",
                (hit_id,),
            ).fetchone()["stem"]
        assert token in hit_stem, (hit_id, hit_stem)

        performance_rows = [
            question(
                "Mathnorm perf %s %03d: $%s$"
                % (
                    token,
                    index,
                    normal_formulas[index % len(normal_formulas)],
                )
            )
            for index in range(400)
        ]
        performance_csv = temp / "performance.csv"
        write_csv(performance_csv, performance_rows)
        started = time.perf_counter()
        preview = import_csv.preview_file(str(performance_csv))
        elapsed = time.perf_counter() - started
        results["performance"] = {
            "rows": len(performance_rows),
            "elapsed_seconds": round(elapsed, 4),
            "total": preview.get("total"),
            "pass": preview.get("pass"),
            "warn": preview.get("warn"),
            "reject": preview.get("reject"),
        }
        assert len(performance_rows) == 400
        assert elapsed < 1.0, elapsed

    real_md5_after = file_md5(REAL_DB)
    results["real_db_md5_after"] = real_md5_after
    results["real_db_unchanged"] = real_md5_after == real_md5_before
    assert results["real_db_unchanged"]
    print(json.dumps(results, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
