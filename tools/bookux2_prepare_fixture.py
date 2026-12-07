# -*- coding: utf-8 -*-
"""Prepare a disposable account with eight favorites and ten wrong questions."""
import argparse
import json
import time

import requests


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="http://127.0.0.1:8017")
    parser.add_argument("--fixture", default="tmp/bookux2-fixture.json")
    args = parser.parse_args()

    nickname = "bookux2-%d" % int(time.time())
    response = requests.post(
        args.base + "/api/auth/register",
        json={"nickname": nickname, "password": "bookux2123"},
        timeout=20,
    )
    response.raise_for_status()
    user = response.json()
    headers = {"Authorization": "Bearer " + user["token"]}

    level3_response = requests.get(
        args.base + "/api/questions",
        params={"level_min": 3, "level_max": 3, "size": 50},
        timeout=20,
    )
    level3_response.raise_for_status()
    level3_ids = [
        item["id"] for item in level3_response.json().get("items", [])
        if item.get("level") == 3
    ]

    all_response = requests.get(
        args.base + "/api/questions", params={"size": 200}, timeout=20
    )
    all_response.raise_for_status()
    all_ids = [item["id"] for item in all_response.json().get("items", [])]
    level3_set = set(level3_ids)
    non_level3_ids = [qid for qid in all_ids if qid not in level3_set]
    ids = list(dict.fromkeys(level3_ids[:8] + non_level3_ids[:3]))
    if len(ids) < 11:
        raise RuntimeError("not enough visible questions for fixture")

    for qid in ids:
        attempt = requests.post(
            args.base + "/api/attempts",
            headers=headers,
            json={
                "user_id": user["user_id"],
                "question_id": qid,
                "result": "wrong",
                "error_type": "算错",
                "seconds": 20,
                "viewed_solution": False,
            },
            timeout=20,
        )
        attempt.raise_for_status()

    resolved_attempt = requests.post(
        args.base + "/api/attempts",
        headers=headers,
        json={
            "user_id": user["user_id"],
            "question_id": ids[7],
            "result": "right",
            "error_type": "",
            "seconds": 20,
            "viewed_solution": False,
        },
        timeout=20,
    )
    resolved_attempt.raise_for_status()

    favorite_ids = ids[:8]
    for qid in favorite_ids:
        favorite = requests.post(
            args.base + "/api/favorites/" + qid,
            headers=headers,
            json={"user_id": user["user_id"]},
            timeout=20,
        )
        favorite.raise_for_status()

    wrong_response = requests.get(
        args.base + "/api/wrongbook",
        headers=headers,
        params={"user_id": user["user_id"], "page": 1, "size": 200},
        timeout=20,
    )
    favorite_response = requests.get(
        args.base + "/api/favorites",
        headers=headers,
        params={"user_id": user["user_id"], "page": 1, "size": 200},
        timeout=20,
    )
    wrong_response.raise_for_status()
    favorite_response.raise_for_status()
    wrong = wrong_response.json()
    favorite = favorite_response.json()
    if wrong["total"] != 11 or favorite["total"] != 8:
        raise RuntimeError(
            "fixture count mismatch: wrong=%s favorite=%s"
            % (wrong["total"], favorite["total"])
        )

    empty_response = requests.post(
        args.base + "/api/auth/register",
        json={
            "nickname": "bxempty-%d" % int(time.time()),
            "password": "bookux2123",
        },
        timeout=20,
    )
    empty_response.raise_for_status()
    empty_user = empty_response.json()

    fixture = {
        "base": args.base,
        "user": user,
        "empty_user": empty_user,
        "level3_ids": level3_ids,
        "wrong_ids": [item["id"] for item in wrong["items"]],
        "favorite_ids": [item["id"] for item in favorite["items"]],
        "add_ids": ids[8:11],
    }
    with open(args.fixture, "w", encoding="utf-8") as handle:
        json.dump(fixture, handle, ensure_ascii=False, indent=2)
    print("FIXTURE", json.dumps(fixture, ensure_ascii=False, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
