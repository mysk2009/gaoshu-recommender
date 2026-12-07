# -*- coding: utf-8 -*-
"""R3 P3-2 acceptance: one diagnostic per student, admin force retest."""
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
TMP = tempfile.mkdtemp(prefix="gaoshu-r3-diag-")
os.environ["GS_DATA_DIR"] = TMP
os.environ["ADMIN_TOKEN"] = "r3-admin-test-token"
os.environ.pop("DB_PATH", None)
sys.path.insert(0, str(ROOT))

for name in ("knowledge_points.json", "questions.csv"):
    shutil.copyfile(ROOT / "data" / name, Path(TMP) / name)

from app import db, import_csv  # noqa: E402

db.init_db()
report = import_csv.import_file(str(ROOT / "data" / "questions.csv"))
with db.conn() as connection:
    connection.execute("UPDATE questions SET proof_state='rendered' WHERE proof_state='pending'")
if report["ok"] != 63:
    raise AssertionError("seed import count expected 63, got %s" % report["ok"])

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


def main():
    with TestClient(app) as client:
        nickname = "r3diag%d" % (int(time.time() * 1000) % 100000000)
        registered = client.post(
            "/api/auth/register",
            json={"nickname": nickname, "password": "pw123456"},
        )
        assert registered.status_code == 200, registered.text
        user = registered.json()
        headers = {"Authorization": "Bearer " + user["token"]}

        diagnostic = client.get(
            "/api/diagnostic",
            params={"user_id": user["user_id"]},
            headers=headers,
        )
        assert diagnostic.status_code == 200, diagnostic.text
        answers = [
            {"question_id": item["id"], "result": "right" if index % 2 == 0 else "wrong"}
            for index, item in enumerate(diagnostic.json()["items"])
        ]
        payload = {"user_id": user["user_id"], "answers": answers}

        first = client.post("/api/diagnostic/submit", json=payload, headers=headers)
        second = client.post("/api/diagnostic/submit", json=payload, headers=headers)
        unauthenticated_force = client.post(
            "/api/diagnostic/submit",
            params={"force": 1},
            json=payload,
            headers=headers,
        )
        forced = client.post(
            "/api/diagnostic/submit",
            params={"force": 1},
            json=payload,
            headers={**headers, "X-Admin-Token": "r3-admin-test-token"},
        )

        with db.conn() as connection:
            attempt_count = connection.execute(
                "SELECT COUNT(*) FROM attempts WHERE user_id=? AND source='diagnostic'",
                (user["user_id"],),
            ).fetchone()[0]
            submission_count = connection.execute(
                "SELECT COUNT(*) FROM diagnostic_submissions WHERE user_id=?",
                (user["user_id"],),
            ).fetchone()[0]

        second_detail = second.json().get("detail")
        force_detail = unauthenticated_force.json().get("detail")
        checks = {
            "first_student_submit_200": first.status_code == 200,
            "second_student_submit_400": second.status_code == 400,
            "second_message_matches": second_detail == "诊断卷已经做过，如需重测请联系管理员",
            "force_without_admin_403": unauthenticated_force.status_code == 403,
            "force_without_admin_message": force_detail == "只有管理员可以强制重测",
            "admin_force_200": forced.status_code == 200,
            "two_diagnostic_batches_written": attempt_count == len(answers) * 2,
            "single_submission_marker": submission_count == 1,
        }
        output = {
            "tmp": TMP,
            "diagnostic_items": len(answers),
            "first_submit": {"status": first.status_code, "accepted": first.json().get("accepted")},
            "second_submit": {"status": second.status_code, "detail": second_detail},
            "force_without_admin": {
                "status": unauthenticated_force.status_code,
                "detail": force_detail,
            },
            "admin_force": {"status": forced.status_code, "accepted": forced.json().get("accepted")},
            "diagnostic_attempts": attempt_count,
            "submission_markers": submission_count,
            "checks": checks,
        }
        if not all(checks.values()):
            raise AssertionError("R3 P3-2 acceptance failed: %s" % checks)
        print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
