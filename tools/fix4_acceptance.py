# -*- coding: utf-8 -*-
"""FIX4 regression: diagnostic atomic claim, concurrency, and empty submissions."""
import json
import os
import shutil
import sys
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
TMP = tempfile.mkdtemp(prefix="gaoshu-fix4-diag-")
os.environ["GS_DATA_DIR"] = TMP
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
        nickname = "fix4diag%d" % (int(time.time() * 1000) % 100000000)
        registered = client.post(
            "/api/auth/register",
            json={"nickname": nickname, "password": "pw123456"},
        )
        assert registered.status_code == 200, registered.text
        user = registered.json()
        user_id = user["user_id"]
        headers = {"Authorization": "Bearer " + user["token"]}

        diagnostic = client.get(
            "/api/diagnostic",
            params={"user_id": user_id},
            headers=headers,
        )
        assert diagnostic.status_code == 200, diagnostic.text
        items = diagnostic.json()["items"]
        assert len(items) == 12, "expected a 12-question diagnostic"

        empty_payload = {
            "user_id": user_id,
            "answers": [
                {"question_id": "INVALID-%02d" % index, "result": "right"}
                for index in range(12)
            ],
        }
        empty = client.post("/api/diagnostic/submit", json=empty_payload, headers=headers)
        assert empty.status_code == 200, empty.text
        assert empty.json()["accepted"] == 0

        with db.conn() as connection:
            marker_after_empty = connection.execute(
                "SELECT COUNT(*) FROM diagnostic_submissions WHERE user_id=?",
                (user_id,),
            ).fetchone()[0]
            attempts_after_empty = connection.execute(
                "SELECT COUNT(*) FROM attempts WHERE user_id=? AND source='diagnostic'",
                (user_id,),
            ).fetchone()[0]
        assert marker_after_empty == 0, "accepted=0 must not consume the attempt"
        assert attempts_after_empty == 0, "accepted=0 must not write attempts"

        payload = {
            "user_id": user_id,
            "answers": [
                {"question_id": item["id"], "result": "right" if index % 2 == 0 else "wrong"}
                for index, item in enumerate(items)
            ],
        }
        barrier = threading.Barrier(6)

        def submit_six():
            barrier.wait(timeout=10)
            return client.post("/api/diagnostic/submit", json=payload, headers=headers)

        with ThreadPoolExecutor(max_workers=6) as pool:
            responses = list(pool.map(lambda _: submit_six(), range(6)))

        status_counts = Counter(response.status_code for response in responses)
        winners = [response for response in responses if response.status_code == 200]
        assert status_counts == Counter({400: 5, 200: 1}), status_counts
        assert len(winners) == 1
        winner_topics = winners[0].json()["topics"]

        with db.conn() as connection:
            attempt_count = connection.execute(
                "SELECT COUNT(*) FROM attempts WHERE user_id=? AND source='diagnostic'",
                (user_id,),
            ).fetchone()[0]
            marker_count = connection.execute(
                "SELECT COUNT(*) FROM diagnostic_submissions WHERE user_id=?",
                (user_id,),
            ).fetchone()[0]
        winner_mastery = {item["kp"]: item["mastery"] for item in winner_topics}
        final_mastery = db.mastery_map(user_id)
        mastery_matches_winner = all(
            abs(final_mastery.get(kp, -1) - value) < 0.00006
            for kp, value in winner_mastery.items()
        )

        checks = {
            "empty_submission_does_not_consume": marker_after_empty == 0,
            "empty_submission_writes_no_attempts": attempts_after_empty == 0,
            "six_parallel_one_success": status_counts == Counter({400: 5, 200: 1}),
            "exactly_twelve_attempts": attempt_count == 12,
            "single_submission_marker": marker_count == 1,
            "mastery_matches_single_winner": mastery_matches_winner,
        }
        output = {
            "tmp": TMP,
            "accepted_zero": {
                "status": empty.status_code,
                "accepted": empty.json()["accepted"],
                "markers": marker_after_empty,
                "attempts": attempts_after_empty,
            },
            "parallel_6": {
                "http_status_counts": {"200": status_counts[200], "400": status_counts[400]},
                "attempts": attempt_count,
                "submission_markers": marker_count,
                "winner_mastery": winner_mastery,
                "final_mastery": {
                    kp: round(final_mastery.get(kp, -1), 4) for kp in sorted(winner_mastery)
                },
            },
            "checks": checks,
        }
        if not all(checks.values()):
            raise AssertionError("FIX4 diagnostic acceptance failed: %s" % checks)
        print(json.dumps(output, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
