# -*- coding: utf-8 -*-
"""Run the 49-row repair against a copy of the production database."""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from unittest import mock


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
WORK_DIR = tempfile.mkdtemp(prefix="gaoshu-formula-acceptance-")
COPY_DB = os.path.join(WORK_DIR, "questions.db")
shutil.copy2(SOURCE_DB, COPY_DB)
os.environ["GS_DATA_DIR"] = WORK_DIR
os.environ["DB_PATH"] = COPY_DB

from app import db, routes_admin  # noqa: E402


def snapshot_rows(connection, qids):
    placeholders = ",".join("?" for _ in qids)
    rows = connection.execute(
        "SELECT * FROM questions WHERE id IN (%s) ORDER BY id" % placeholders,
        qids,
    ).fetchall()
    return {
        row["id"]: {
            key: row[key]
            for key in row.keys()
        }
        for row in rows
    }


def main():
    with db.conn() as connection:
        rendered_ids = [
            row["id"]
            for row in connection.execute(
                "SELECT id FROM questions "
                "WHERE proof_state='rendered' AND deleted_at IS NULL ORDER BY id"
            ).fetchall()
        ]
        rendered_before = snapshot_rows(connection, rendered_ids)

    rejected = db.rejected_questions()
    before_counts = db.practice_counts()
    with mock.patch.object(
        routes_admin,
        "require_admin_or_teacher",
        return_value={"role": "admin", "actor": "acceptance"},
    ):
        preview = routes_admin.preview_formula_delimiter_repairs(
            routes_admin.FormulaDelimiterRepairIn(ids=[]),
            x_admin_token="acceptance",
            authorization=None,
        )
        expected = {
            item["id"]: item["updated_at"]
            for item in preview["items"]
        }
        repaired = routes_admin.repair_formula_delimiters(
            routes_admin.FormulaDelimiterRepairIn(
                ids=[item["id"] for item in rejected],
                expected=expected,
            ),
            x_admin_token="acceptance",
            authorization=None,
        )

    with db.conn() as connection:
        rendered_after = snapshot_rows(connection, rendered_ids)
    queue_after = db.pending_queue()

    render_ids = [
        "GS1-00-0805",
        "GS1-00-1677",
        "GS1-00-3516",
        "GS1-00-3876",
        "GS1-00-4582",
        "GS1-00-9493",
    ]
    render_items = [db.get_question(qid) for qid in render_ids]
    rendered = subprocess.run(
        [
            "node",
            os.path.join(ROOT, "tools", "verify_formula_delimiter_repair.mjs"),
        ],
        cwd=ROOT,
        input=json.dumps(render_items, ensure_ascii=False),
        text=True,
        encoding="utf-8",
        capture_output=True,
        check=False,
    )
    if rendered.returncode != 0:
        raise RuntimeError(rendered.stderr or rendered.stdout)

    result = {
        "database_copy": COPY_DB,
        "before": {
            "counts": before_counts,
            "rejected": len(rejected),
        },
        "preview": {
            key: preview[key]
            for key in (
                "selected_count",
                "content_changed_count",
                "promotable_count",
                "still_rejected_count",
                "failure_reasons",
                "unchanged_text_count",
                "state_change_count",
            )
        },
        "commit": {
            "saved_count": repaired["saved_count"],
            "counts": repaired["counts"],
            "queue_after": len(queue_after),
        },
        "rendered_rows_unchanged": rendered_before == rendered_after,
        "render_verification": json.loads(rendered.stdout),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    finally:
        shutil.rmtree(WORK_DIR, ignore_errors=True)
