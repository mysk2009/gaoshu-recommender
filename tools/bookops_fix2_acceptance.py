# -*- coding: utf-8 -*-
"""Focused acceptance checks for wrong-book batch eligibility."""
import argparse
import json
import sqlite3
import time

import requests


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8018")
    parser.add_argument("--db", required=True)
    parser.add_argument("--qid", default="GS1-07-9588")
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
            check(
                "%s %s -> %s" % (method, path, expected),
                response.status_code == expected,
                str(response.status_code),
            )
        return response, data

    suffix = str(int(time.time()))
    call(
        "POST", "/api/auth/register",
        body={"nickname": "f2f" + suffix, "password": "bookops123"},
        expected=200,
    )
    _, empty_user = call(
        "POST", "/api/auth/register",
        body={"nickname": "f2e" + suffix, "password": "bookops123"},
        expected=200,
    )
    user_id = int(empty_user["user_id"])
    token = empty_user["token"]
    check("empty account has user_id 6", user_id == 6, str(user_id))

    _, teacher = call(
        "POST", "/api/auth/login",
        body={"nickname": "老师", "password": "laoshi2026"}, expected=200,
    )
    teacher_token = teacher["token"]
    check("teacher account has user_id 3", teacher["user_id"] == 3, str(teacher["user_id"]))

    db = sqlite3.connect(args.db, timeout=20)
    try:
        empty_before = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        _, empty_result = call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": [args.qid]}, expected=200,
        )
        empty_after = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "empty account request is skipped without a write",
            empty_result == {
                "ok": True, "removed": 0, "requested": 1, "skipped": 1,
            } and empty_before == empty_after == 0,
            "%s rows=%s->%s"
            % (json.dumps(empty_result, ensure_ascii=False), empty_before, empty_after),
        )

        teacher_before = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=3"
        ).fetchone()[0]
        _, teacher_first = call(
            "POST", "/api/wrongbook/dismiss", token=teacher_token,
            body={"user_id": 3, "ids": [args.qid]}, expected=200,
        )
        teacher_after_first = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=3"
        ).fetchone()[0]
        check(
            "teacher current wrong-book item is removed",
            teacher_first == {
                "ok": True, "removed": 1, "requested": 1, "skipped": 0,
            } and teacher_before == 0 and teacher_after_first == 1,
            "%s rows=%s->%s"
            % (json.dumps(teacher_first, ensure_ascii=False), teacher_before, teacher_after_first),
        )

        _, teacher_second = call(
            "POST", "/api/wrongbook/dismiss", token=teacher_token,
            body={"user_id": 3, "ids": [args.qid]}, expected=200,
        )
        teacher_after_second = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=3"
        ).fetchone()[0]
        check(
            "teacher repeat is idempotent and now skipped",
            teacher_second == {
                "ok": True, "removed": 0, "requested": 1, "skipped": 1,
            } and teacher_after_second == 1,
            "%s rows=%s"
            % (json.dumps(teacher_second, ensure_ascii=False), teacher_after_second),
        )

        _, dismissed_list = call(
            "GET", "/api/wrongbook?user_id=3&page=1&size=200",
            token=teacher_token, expected=200,
        )
        check(
            "removed teacher item leaves wrong-book list",
            dismissed_list.get("total") == 0,
            "total=%s" % dismissed_list.get("total"),
        )

        call(
            "POST", "/api/wrongbook/" + args.qid + "?user_id=3",
            token=teacher_token, expected=200,
        )
        teacher_restored_rows = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=3"
        ).fetchone()[0]
        _, restored_list = call(
            "GET", "/api/wrongbook?user_id=3&page=1&size=200",
            token=teacher_token, expected=200,
        )
        restored_ids = [item["id"] for item in restored_list.get("items", [])]
        check(
            "teacher restore returns total 1 with zero dismissed rows",
            teacher_restored_rows == 0
            and restored_list.get("total") == 1
            and restored_ids == [args.qid],
            "rows=%s total=%s ids=%s"
            % (teacher_restored_rows, restored_list.get("total"), json.dumps(restored_ids)),
        )

        call(
            "DELETE", "/api/wrongbook/" + args.qid + "?user_id=" + str(user_id),
            token=token, expected=404,
        )

        _, forbidden = call(
            "POST", "/api/wrongbook/dismiss", token=teacher_token,
            body={"user_id": user_id, "ids": [args.qid]}, expected=403,
        )
        check(
            "other user's archive is forbidden",
            forbidden.get("detail") == "只能操作自己的档案",
            json.dumps(forbidden, ensure_ascii=False),
        )
        call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={"user_id": user_id, "ids": []}, expected=422,
        )
        call(
            "POST", "/api/wrongbook/dismiss", token=token,
            body={
                "user_id": user_id,
                "ids": ["GS1-07-%04d" % i for i in range(201)],
            },
            expected=422,
        )

        final_empty_rows = db.execute(
            "SELECT COUNT(*) FROM wrongbook_dismissed WHERE user_id=?", (user_id,)
        ).fetchone()[0]
        check(
            "empty account remains absent after all edge requests",
            final_empty_rows == 0,
            str(final_empty_rows),
        )
    finally:
        db.close()

    print("\nPASS %d  FAIL %d" % (passed, failed))
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
