# -*- coding: utf-8 -*-
"""Acceptance checks for POST /api/favorites/add."""
import argparse
import json
import sqlite3
import time

import requests


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8017")
    parser.add_argument("--db", required=True)
    args = parser.parse_args()

    passed = 0
    failed = 0

    def check(name, condition, detail):
        nonlocal passed, failed
        if condition:
            passed += 1
            print("PASS", name, detail)
        else:
            failed += 1
            print("FAIL", name, detail)

    def call(path, *, token, body):
        response = requests.post(
            args.base + path,
            headers={"Authorization": "Bearer " + token},
            json=body,
            timeout=20,
        )
        try:
            data = response.json()
        except Exception:
            data = response.text
        print(
            "HTTP POST", path,
            "status=%s" % response.status_code,
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        )
        return response.status_code, data

    nickname = "bxapi-%d" % int(time.time())
    register = requests.post(
        args.base + "/api/auth/register",
        json={"nickname": nickname, "password": "bookux2123"},
        timeout=20,
    )
    register.raise_for_status()
    user = register.json()
    user_id = int(user["user_id"])
    token = user["token"]

    questions = requests.get(
        args.base + "/api/questions", params={"size": 20}, timeout=20
    )
    questions.raise_for_status()
    ids = [item["id"] for item in questions.json().get("items", [])[:3]]
    if len(ids) < 3:
        raise RuntimeError("not enough visible questions")

    db = sqlite3.connect(args.db, timeout=20)
    try:
        before = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        status, first = call(
            "/api/favorites/add",
            token=token,
            body={"user_id": user_id, "ids": ids[:2]},
        )
        after_first = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "two new favorites are added once",
            status == 200
            and first == {"ok": True, "added": 2, "requested": 2, "skipped": 0}
            and after_first - before == 2,
            "rows %s -> %s" % (before, after_first),
        )

        status, replay = call(
            "/api/favorites/add",
            token=token,
            body={"user_id": user_id, "ids": ids[:2]},
        )
        after_replay = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "replay is idempotent",
            status == 200
            and replay == {"ok": True, "added": 0, "requested": 2, "skipped": 2}
            and after_replay == after_first,
            "rows %s -> %s" % (after_first, after_replay),
        )

        status, mixed = call(
            "/api/favorites/add",
            token=token,
            body={"user_id": user_id, "ids": [ids[2], "GS1-99-9999"]},
        )
        after_mixed = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "unknown id is skipped",
            status == 200
            and mixed == {"ok": True, "added": 1, "requested": 2, "skipped": 1}
            and after_mixed - after_replay == 1,
            "rows %s -> %s" % (after_replay, after_mixed),
        )

        status, _ = call(
            "/api/favorites/add",
            token=token,
            body={"user_id": user_id, "ids": []},
        )
        check("empty ids -> 422", status == 422, str(status))
        status, _ = call(
            "/api/favorites/add",
            token=token,
            body={
                "user_id": user_id,
                "ids": ["GS1-99-%04d" % index for index in range(201)],
            },
        )
        check("more than 200 ids -> 422", status == 422, str(status))
        status, _ = call(
            "/api/favorites/add",
            token=token,
            body={"user_id": user_id + 1, "ids": ids[:1]},
        )
        check("another user_id -> 403", status == 403, str(status))
        final_count = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check("invalid requests leave table unchanged", final_count == after_mixed,
              str(final_count))
    finally:
        db.close()

    print("\nPASS %d  FAIL %d" % (passed, failed))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
