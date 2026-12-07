# -*- coding: utf-8 -*-
"""HTTP functional regression for an installed/running Gaoshu application."""
from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path

import requests


def read_env_key(path, name):
    target = Path(path)
    for line in target.read_text(encoding="utf-8-sig").splitlines():
        key, sep, value = line.partition("=")
        if sep and key.strip() == name:
            return value.strip().strip('"').strip("'")
    return ""


def main():
    base = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:18345").rstrip("/")
    admin_token = Path("data/admin_token.txt").read_text(encoding="utf-8-sig").strip()
    session = requests.Session()
    result = {}

    health = session.get(base + "/health", timeout=10)
    health.raise_for_status()
    result["health"] = health.json()

    suffix = str(int(time.time() * 1000))
    csv_text = (
        "stem,answer,solution,kp_main,source,difficulty,type\n"
        '"求 $\\lim_{x\\to 0}\\frac{\\sin x}{x}$","1","等价无穷小 | 代入",'
        '"函数极限","更新回归测试-%s",2,"计算"\n' % suffix
    )
    imported = session.post(
        base + "/api/admin/import",
        headers={"X-Admin-Token": admin_token},
        files={"file": ("update-regression-%s.csv" % suffix, csv_text.encode("utf-8-sig"), "text/csv")},
        timeout=30,
    )
    imported.raise_for_status()
    result["import"] = imported.json()

    nickname = "更新验收用户%s" % suffix[-8:]
    register = session.post(
        base + "/api/auth/register",
        json={"nickname": nickname, "password": "Acceptance-2026", "class_code": None},
        timeout=20,
    )
    register.raise_for_status()
    account = register.json()
    user_id = int(account["user_id"])
    token = account["token"]
    auth = {"Authorization": "Bearer %s" % token}

    topics = session.get(base + "/api/topics", timeout=20)
    topics.raise_for_status()
    questions = session.get(base + "/api/questions", params={"size": 2}, timeout=20)
    questions.raise_for_status()
    qitems = questions.json().get("items") or []
    if not qitems:
        raise RuntimeError("题库没有可用于回归的题目")
    qid = qitems[0]["id"]
    result["topics"] = {"chapters": len(topics.json().get("chapters") or [])}

    right = session.post(
        base + "/api/attempts",
        headers=auth,
        json={
            "user_id": user_id,
            "question_id": qid,
            "result": "right",
            "error_type": "none",
            "seconds": 9,
            "viewed_solution": False,
        },
        timeout=20,
    )
    right.raise_for_status()
    wrong = session.post(
        base + "/api/attempts",
        headers=auth,
        json={
            "user_id": user_id,
            "question_id": qid,
            "result": "wrong",
            "error_type": "算错",
            "seconds": 11,
            "viewed_solution": True,
        },
        timeout=20,
    )
    wrong.raise_for_status()
    result["grading"] = {
        "right_attempt": right.json().get("attempt_id"),
        "wrong_attempt": wrong.json().get("attempt_id"),
        "mastery": wrong.json().get("mastery"),
    }

    profile = session.get(
        base + "/api/profile",
        params={"user_id": user_id},
        headers=auth,
        timeout=20,
    )
    profile.raise_for_status()
    profile_data = profile.json()
    result["profile"] = {
        "nickname": profile_data.get("nickname"),
        "attempts": len(profile_data.get("recent") or profile_data.get("history") or []),
        "summary_keys": sorted((profile_data.get("summary") or {}).keys()),
    }

    recommendation = session.get(
        base + "/api/recommend",
        params={"user_id": user_id, "n": 8},
        headers=auth,
        timeout=20,
    )
    recommendation.raise_for_status()
    recommended = recommendation.json()
    result["recommend"] = {
        "candidates": len(recommended.get("candidates") or []),
        "selected": len(recommended.get("selected") or recommended.get("items") or []),
    }

    no_key = session.post(
        base + "/api/ai/explain",
        json={"question_id": qid, "hint_level": 1},
        timeout=20,
    )
    no_key.raise_for_status()
    no_key_data = no_key.json()
    if not no_key_data.get("fallback") or no_key_data.get("code") != "no_key":
        raise RuntimeError("无 Key 的 AI 降级不符合预期")

    key = read_env_key(
        r"C:\Users\mysk2008\AppData\Local\hermes\.env",
        "VISION_API_KEY",
    )
    if not key:
        raise RuntimeError("未找到运行时 AI Key")
    explained = session.post(
        base + "/api/ai/explain",
        headers={
            "X-LLM-Key": key,
            "X-LLM-Base": "https://open.bigmodel.cn/api/paas/v4",
            "X-LLM-Model": "glm-4-flash",
        },
        json={"question_id": qid, "hint_level": 1},
        timeout=90,
    )
    explained.raise_for_status()
    explain_data = explained.json()
    text = str(explain_data.get("text") or "").strip()
    result["ai"] = {
        "no_key_fallback": no_key_data.get("code"),
        "live_fallback": explain_data.get("fallback"),
        "text_chars": len(text),
    }
    if explain_data.get("fallback") or not text:
        raise RuntimeError("在线 AI 讲解失败：%s" % explain_data)

    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
