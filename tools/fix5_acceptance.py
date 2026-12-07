# -*- coding: utf-8 -*-
"""FIX5 acceptance checks for batch same-type questions."""
import json
import os
import shutil
import sys
import tempfile

from fastapi.testclient import TestClient


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

tmp_dir = tempfile.mkdtemp(prefix="gaoshu-fix5-")
os.environ["GS_DATA_DIR"] = tmp_dir
os.environ["DB_PATH"] = os.path.join(tmp_dir, "questions.db")

from app import ai  # noqa: E402
from app.main import app  # noqa: E402

PASSED = []
FAILED = []
PROMPTS = []


def check(name, condition, detail=""):
    if condition:
        PASSED.append(name)
        print("PASS", name, detail)
    else:
        FAILED.append(name)
        print("FAIL", name, detail)


def fake_chat(messages, key, base=None, model=None, **kwargs):
    PROMPTS.append(messages[-1]["content"])
    return json.dumps({
        "items": [
            {
                "stem": "同型题 %d：已知条件换成 %d" % (i, i * 7),
                "answer": str(i * 7),
                "solution": ["第 %d 道的第一步" % i, "第 %d 道的第二步" % i],
            }
            for i in range(1, 6)
        ]
    }, ensure_ascii=False)


original_chat = ai._post_chat
try:
    with TestClient(app) as client:
        page = client.get("/api/questions", params={"size": 1}).json()
        qid = page["items"][0]["id"]
        headers = {"X-LLM-Key": "unit-test-key"}

        ai._post_chat = fake_chat
        three = client.post("/api/ai/variant", json={"question_id": qid, "n": 3}, headers=headers)
        three_body = three.json()
        stems = [item.get("stem") for item in three_body.get("items", [])]
        check("FIX5-B1 n=3 status", three.status_code == 200, str(three.status_code))
        check("FIX5-B2 items/count", (
            len(three_body.get("items", [])) == 3 and three_body.get("count") == 3
        ), json.dumps(three_body, ensure_ascii=False)[:500])
        check("FIX5-B3 distinct stems", len(stems) == 3 and len(set(stems)) == 3, str(stems))
        check("FIX5-B4 prompt requests distinct variants", (
            "改成 3 道" in PROMPTS[-1] and "互不相同" in PROMPTS[-1]
            and "不同的数字或条件" in PROMPTS[-1]
        ))

        zero = client.post("/api/ai/variant", json={"question_id": qid, "n": 0}, headers=headers)
        high = client.post("/api/ai/variant", json={"question_id": qid, "n": 99}, headers=headers)
        check("FIX5-B5 n=0 clamps to 1", len(zero.json().get("items", [])) == 1,
              json.dumps(zero.json(), ensure_ascii=False)[:240])
        check("FIX5-B6 n=99 clamps to 5", len(high.json().get("items", [])) == 5,
              json.dumps(high.json(), ensure_ascii=False)[:240])

        legacy = client.post("/api/ai/variant", json={"question_id": qid}, headers=headers)
        legacy_body = legacy.json()
        check("FIX5-B7 omitted n returns one", len(legacy_body.get("items", [])) == 1,
              json.dumps(legacy_body, ensure_ascii=False)[:300])
        check("FIX5-B8 legacy top-level fields", all(
            legacy_body.get(field) == legacy_body["items"][0][field]
            for field in ("stem", "answer", "solution")
        ), str({k: legacy_body.get(k) for k in ("stem", "answer", "solution")}))

        ai._post_chat = lambda *args, **kwargs: (
            '模型输出被截断：{"items":['
            '{"stem":"可回收 1","answer":"1","solution":["步骤"]},'
            '{"stem":"可回收 2","answer":"2","solution":["步骤"]}'
        )
        partial = client.post("/api/ai/variant", json={"question_id": qid, "n": 3}, headers=headers)
        partial_body = partial.json()
        check("FIX5-B9 malformed JSON salvage", (
            partial.status_code == 200
            and len(partial_body.get("items", [])) == 2
            and partial_body.get("count") == 2
        ), json.dumps(partial_body, ensure_ascii=False)[:400])

        ai._post_chat = original_chat
        no_key = client.post("/api/ai/variant", json={"question_id": qid, "n": 3})
        no_key_body = no_key.json()
        check("FIX5-B10 no key fallback", (
            no_key.status_code == 200 and no_key_body.get("fallback") is True
            and bool(no_key_body.get("message"))
        ), json.dumps(no_key_body, ensure_ascii=False))

    print("\nPASS %d  FAIL %d" % (len(PASSED), len(FAILED)))
    sys.exit(1 if FAILED else 0)
finally:
    ai._post_chat = original_chat
    shutil.rmtree(tmp_dir, ignore_errors=True)
