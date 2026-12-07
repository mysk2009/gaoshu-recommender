# -*- coding: utf-8 -*-
"""一次性合并解析碎片，并保留迁移前的完整 JSON 备份。

用法：
    python tools/merge_steps.py --dry-run
    python tools/merge_steps.py

只更新 questions.solution；题干、答案、难度、知识点和其他字段均不触碰。
"""
import argparse
import json
import os
import re
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from app import db  # noqa: E402
from app.import_csv import merge_solution_steps  # noqa: E402

BACKUP_PATH = os.path.join(ROOT, "docs", "backup_solution_before_merge.json")


def _compact(steps):
    return re.sub(r"\s+", "", "".join(str(x) for x in steps or []))


def _fragment_count(rows):
    count = 0
    for solution in rows.values():
        if len(solution) >= 2:
            count += any(len(re.sub(r"\s+", "", str(step))) < 8 for step in solution)
    return count


def _write_backup(original):
    os.makedirs(os.path.dirname(BACKUP_PATH), exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".solution_backup_", suffix=".json",
                               dir=os.path.dirname(BACKUP_PATH))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(original, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        os.replace(tmp, BACKUP_PATH)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def migrate(dry_run=False):
    with db.conn() as conn:
        rows = conn.execute(
            "SELECT id, solution FROM questions WHERE deleted_at IS NULL ORDER BY id"
        ).fetchall()

    current = {}
    invalid = []
    for row in rows:
        try:
            solution = json.loads(row["solution"] or "[]")
        except Exception as exc:
            invalid.append({"id": row["id"], "error": str(exc)})
            continue
        if not isinstance(solution, list):
            invalid.append({"id": row["id"], "error": "solution 不是 JSON 数组"})
            continue
        current[row["id"]] = solution

    backup_exists = os.path.exists(BACKUP_PATH)
    if backup_exists:
        with open(BACKUP_PATH, encoding="utf-8") as stream:
            original = json.load(stream)
    else:
        original = current
        if not dry_run:
            _write_backup(original)

    missing_backup = sorted(set(current) - set(original))
    drift = []
    updates = {}
    for qid, solution in current.items():
        if qid not in original:
            continue
        # 备份是“迁移前”的唯一依据；若后续人工改过解析，宁可不覆盖。
        if _compact(solution) != _compact(original[qid]):
            drift.append(qid)
            continue
        merged = merge_solution_steps(solution)
        if merged != solution:
            updates[qid] = merged

    if updates and not dry_run:
        with db.conn() as conn:
            for qid, solution in updates.items():
                conn.execute(
                    "UPDATE questions SET solution=? WHERE id=? AND deleted_at IS NULL",
                    (json.dumps(solution, ensure_ascii=False), qid),
                )
            conn.commit()

    after = dict(current)
    after.update(updates)
    report = {
        "dry_run": bool(dry_run),
        "backup": os.path.relpath(BACKUP_PATH, ROOT),
        "backup_created": not backup_exists and not dry_run,
        "questions": len(current),
        "changed_questions": len(updates),
        "invalid_solution": invalid,
        "missing_in_backup": missing_backup,
        "content_drift": drift,
        "fragment_questions_before": _fragment_count(current),
        "fragment_questions_after": _fragment_count(after),
        "steps_before": sum(len(x) for x in current.values()),
        "steps_after": sum(len(x) for x in after.values()),
    }
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    report = migrate(dry_run=args.dry_run)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    if report["invalid_solution"] or report["missing_in_backup"] or report["content_drift"]:
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
