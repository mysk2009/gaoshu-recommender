# -*- coding: utf-8 -*-
"""Acceptance checks for the wrong-book/favorites batch endpoints."""
import argparse
import json
import sqlite3
import time

import requests


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8017")
    parser.add_argument("--db", required=True)
    parser.add_argument("--fixture", required=True)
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

    def call(method, path, *, token=None, body=None, expected=None):
        headers = {"Authorization": "Bearer " + token} if token else {}
        response = requests.request(
            method, args.base + path, headers=headers, json=body, timeout=20
        )
        try:
            data = response.json()
        except Exception:
            data = response.text
        print(
            "HTTP", method, path,
            "status=%s" % response.status_code,
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
        )
        if expected is not None:
            check("%s %s -> %s" % (method, path, expected),
                  response.status_code == expected, str(response.status_code))
        return response, data

    teacher_response, teacher = call(
        "POST", "/api/auth/login",
        body={"nickname": "老师", "password": "laoshi2026"}, expected=200,
    )
    teacher_token = teacher.get("token", "")

    nickname = "bo-%d" % int(time.time())
    student_response, student = call(
        "POST", "/api/auth/register",
        body={"nickname": nickname, "password": "bookops123"},
        expected=200,
    )
    user_id = int(student["user_id"])
    token = student["token"]

    # Build a deterministic test fixture in the disposable database.
    qresponse, questions = call(
        "GET", "/api/questions?level_min=2&level_max=2&size=50", expected=200,
    )
    level2 = [item["id"] for item in questions.get("items", []) if item.get("level") == 2]
    _, all_questions = call("GET", "/api/questions?size=200", expected=200)
    fallback = [
        item["id"] for item in all_questions.get("items", [])
        if item["id"] not in level2
    ]
    fixture_ids = (level2 + fallback)[:8]
    check("fixture has at least 5 L2 questions", len(level2) >= 5, str(len(level2)))
    check("fixture has at least 4 visible questions", len(fixture_ids) >= 4, str(len(fixture_ids)))

    for qid in fixture_ids[:4]:
        call(
            "POST", "/api/attempts", token=token,
            body={
                "user_id": user_id, "question_id": qid, "result": "wrong",
                "error_type": "算错", "seconds": 20, "viewed_solution": False,
            },
            expected=200,
        )

    favorite_ids = fixture_ids[:3]
    for qid in favorite_ids:
        call(
            "POST", "/api/favorites/" + qid, token=token,
            body={"user_id": user_id}, expected=200,
        )

    batch_ids = level2[:3]
    db = sqlite3.connect(args.db, timeout=20)
    try:
        before_rows = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        first_response, first = call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": batch_ids}, expected=200,
        )
        after_first = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        second_response, second = call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": batch_ids}, expected=200,
        )
        after_second = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "wrongbook first batch adds 3",
            first == {"ok": True, "removed": 3, "requested": 3, "skipped": 0}
            and after_first - before_rows == 3,
            "%s rows %s -> %s" % (json.dumps(first, ensure_ascii=False), before_rows, after_first),
        )
        check(
            "wrongbook second batch is idempotent",
            second == {"ok": True, "removed": 0, "requested": 3, "skipped": 3}
            and after_second == after_first,
            "%s rows %s -> %s" % (json.dumps(second, ensure_ascii=False), after_first, after_second),
        )

        before_unauthorized = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed"
        ).fetchone()[0]
        _, unauthorized = call(
            "POST", "/api/wrongbook/dismiss", token=teacher_token,
            body={"user_id": 7, "ids": batch_ids}, expected=403,
        )
        after_unauthorized = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed"
        ).fetchone()[0]
        check(
            "unauthorized request leaves table unchanged",
            before_unauthorized == after_unauthorized,
            "%s -> %s" % (before_unauthorized, after_unauthorized),
        )

        call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": []}, expected=422,
        )
        call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": ["GS1-07-%04d" % i for i in range(201)]},
            expected=422,
        )
        extra_wrong_id = fixture_ids[3]
        _, mixed_missing = call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": [extra_wrong_id, "GS1-99-9999"]},
            expected=200,
        )
        check(
            "missing id is skipped without failing the batch",
            mixed_missing.get("ok") is True
            and mixed_missing.get("removed") == 1
            and mixed_missing.get("requested") == 2
            and mixed_missing.get("skipped") == 1,
            json.dumps(mixed_missing, ensure_ascii=False),
        )

        for qid in batch_ids + [extra_wrong_id]:
            call(
                "POST", "/api/wrongbook/" + qid + "?user_id=" + str(user_id),
                token=token, expected=200,
            )
        restored_dismissed = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check("wrongbook restore leaves no dismissed rows", restored_dismissed == 0,
              str(restored_dismissed))

        favorites_before = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        _, favorite_removed = call(
            "POST", "/api/favorites/remove", token=token,
            body={"user_id": user_id, "ids": favorite_ids}, expected=200,
        )
        favorites_after = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        _, favorite_removed_again = call(
            "POST", "/api/favorites/remove", token=token,
            body={"user_id": user_id, "ids": favorite_ids}, expected=200,
        )
        favorites_after_again = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "favorites batch removes 3 and is idempotent",
            favorite_removed.get("removed") == 3
            and favorites_before - favorites_after == 3
            and favorite_removed_again.get("removed") == 0
            and favorites_after_again == favorites_after,
            "first=%s second=%s rows=%s/%s/%s"
            % (
                json.dumps(favorite_removed, ensure_ascii=False),
                json.dumps(favorite_removed_again, ensure_ascii=False),
                favorites_before, favorites_after, favorites_after_again,
            ),
        )

        for qid in favorite_ids:
            call(
                "POST", "/api/favorites/" + qid, token=token,
                body={"user_id": user_id}, expected=200,
            )
        favorites_restored = db.execute(
            "SELECT COUNT(*) FROM favorites WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check("favorites restore returns to 3", favorites_restored == 3,
              str(favorites_restored))

        _, wrong_list = call(
            "GET", "/api/wrongbook?user_id=%d&page=1&size=200" % user_id,
            token=token, expected=200,
        )
    finally:
        db.close()

    fixture = {
        "base": args.base,
        "user": {
            "user_id": user_id,
            "token": token,
            "nickname": nickname,
            "role": "student",
        },
        "level2_ids": level2[:5],
        "wrong_ids": [item["id"] for item in wrong_list.get("items", [])],
        "favorite_ids": favorite_ids,
        "search_sample": wrong_list.get("items", [{}])[0].get("preview", ""),
    }
    with open(args.fixture, "w", encoding="utf-8") as handle:
        json.dump(fixture, handle, ensure_ascii=False, indent=2)
    print("FIXTURE", json.dumps(fixture, ensure_ascii=False, separators=(",", ":")))
    print("\nPASS %d  FAIL %d" % (passed, failed))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
