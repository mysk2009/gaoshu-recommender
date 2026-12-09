# -*- coding: utf-8 -*-
"""Build the one OTA data payload from the user's local question database."""
from __future__ import annotations

import argparse
import json
import os
import sqlite3
from datetime import date
from pathlib import Path


QUESTION_FIELDS = (
    "id",
    "stem",
    "options",
    "answer",
    "solution",
    "kp_main",
    "level",
    "type",
    "source",
    "exam_year",
    "exam_type",
    "exam_org",
    "images",
)
JSON_FIELDS = ("options", "solution", "images")
DATA_UPDATE_DIR = Path("app") / "_data_updates"
DEFAULT_MAPPING = Path("tmp") / "kp_mapping.json"
DEFAULT_KNOWLEDGE_POINTS = Path("data") / "knowledge_points.json"


def default_source_db():
    base = os.environ.get("LOCALAPPDATA")
    if base:
        return Path(base) / "GaoshuTiku" / "data" / "questions.db"
    return Path.home() / "Library" / "Application Support" / "GaoshuTiku" / "data" / "questions.db"


def _json_value(value, field, qid):
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        try:
            value = json.loads(value)
        except ValueError as exc:
            if field == "images":
                return [
                    item.strip()
                    for item in text.split(",")
                    if item.strip()
                ]
            raise ValueError("%s.%s 不是有效 JSON" % (qid, field)) from exc
    if value is None:
        value = []
    if not isinstance(value, list):
        raise ValueError("%s.%s 不是数组" % (qid, field))
    return value


def build_payload(db_path, created_date, mapping_path, knowledge_path):
    connection = sqlite3.connect(
        "file:%s?mode=ro" % Path(db_path).resolve().as_posix(),
        uri=True,
    )
    connection.row_factory = sqlite3.Row
    try:
        rows = connection.execute(
            "SELECT %s FROM questions "
            "WHERE substr(created_at,1,10)=? ORDER BY id"
            % ",".join(QUESTION_FIELDS),
            (created_date,),
        ).fetchall()
        meta_rows = connection.execute(
            "SELECT id,exam_year,exam_type,exam_org FROM questions "
            "WHERE exam_year IS NOT NULL "
            "AND TRIM(CAST(exam_year AS TEXT))<>'' ORDER BY id"
        ).fetchall()
    finally:
        connection.close()

    questions = []
    for row in rows:
        item = {field: row[field] for field in QUESTION_FIELDS}
        qid = str(item["id"])
        for field in JSON_FIELDS:
            item[field] = _json_value(item[field], field, qid)
        questions.append(item)

    exam_meta = {
        str(row["id"]): {
            "exam_year": int(row["exam_year"]),
            "exam_type": row["exam_type"],
            "exam_org": row["exam_org"],
        }
        for row in meta_rows
    }
    ext_kp_map = json.loads(mapping_path.read_text(encoding="utf-8"))
    knowledge_points = json.loads(knowledge_path.read_text(encoding="utf-8"))
    return {
        "schema": 1,
        "update": created_date.replace("-", ""),
        "questions": questions,
        "exam_meta": exam_meta,
        "ext_kp_map": ext_kp_map,
        "knowledge_points": knowledge_points,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default=str(default_source_db()))
    parser.add_argument("--date", default=date.today().isoformat())
    parser.add_argument("--out", default="")
    parser.add_argument("--mapping", default=str(DEFAULT_MAPPING))
    parser.add_argument("--knowledge", default=str(DEFAULT_KNOWLEDGE_POINTS))
    parser.add_argument("--expected-new", type=int, default=0)
    parser.add_argument("--expected-exam-meta", type=int, default=0)
    args = parser.parse_args()

    source = Path(args.source).resolve()
    if not source.is_file():
        raise SystemExit("source database not found: %s" % source)
    output = Path(
        args.out
        or DATA_UPDATE_DIR / ("update_%s.json" % args.date.replace("-", ""))
    ).resolve()
    mapping_path = Path(args.mapping).resolve()
    knowledge_path = Path(args.knowledge).resolve()
    if not mapping_path.is_file():
        raise SystemExit("knowledge-point mapping not found: %s" % mapping_path)
    if not knowledge_path.is_file():
        raise SystemExit("knowledge-point catalog not found: %s" % knowledge_path)
    payload = build_payload(
        source,
        args.date,
        mapping_path,
        knowledge_path,
    )
    if args.expected_new and len(payload["questions"]) != args.expected_new:
        raise SystemExit(
            "new question count mismatch: expected %d, got %d"
            % (args.expected_new, len(payload["questions"]))
        )
    if (
        args.expected_exam_meta
        and len(payload["exam_meta"]) != args.expected_exam_meta
    ):
        raise SystemExit(
            "exam_meta count mismatch: expected %d, got %d"
            % (args.expected_exam_meta, len(payload["exam_meta"]))
        )

    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_suffix(output.suffix + ".tmp")
    with temporary.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    os.replace(temporary, output)
    print("SOURCE=%s" % source)
    print("OUTPUT=%s" % output)
    print("QUESTIONS=%d" % len(payload["questions"]))
    print("EXAM_META=%d" % len(payload["exam_meta"]))
    print("EXT_KP_MAP=%d" % len(payload["ext_kp_map"]))
    print("KNOWLEDGE_POINTS=%d" % len(payload["knowledge_points"]))
    print("BYTES=%d" % output.stat().st_size)


if __name__ == "__main__":
    main()
