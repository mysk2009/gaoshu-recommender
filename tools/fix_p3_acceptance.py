# -*- coding: utf-8 -*-
"""P3-5 / P3-6 / P3-8 隔离库验收。

用法：
    python tools/fix_p3_acceptance.py p35
    python tools/fix_p3_acceptance.py p36
    python tools/fix_p3_acceptance.py p38
    python tools/fix_p3_acceptance.py all

每个场景使用独立临时目录，不读取或修改 data/questions.db。
"""
import json
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCENARIO = sys.argv[1] if len(sys.argv) > 1 else "all"
DATA_DIR = tempfile.mkdtemp(prefix="gaoshu-fix-p3-%s-" % SCENARIO)
os.environ["GS_DATA_DIR"] = DATA_DIR
os.environ.pop("DB_PATH", None)
sys.path.insert(0, str(ROOT))

from app import db, recommend  # noqa: E402


def add_question(qid, kp, level=2):
    db.upsert_question({
        "id": qid,
        "stem": "P3 验收题 %s" % qid,
        "answer": "1",
        "solution": ["测试"],
        "kp_main": kp,
        "level": level,
    })


def add_attempt(uid, qid, result, error_type="none", minutes_ago=0):
    created = (datetime.now() - timedelta(minutes=minutes_ago)).strftime("%Y-%m-%d %H:%M:%S")
    with db.conn() as c:
        c.execute(
            "INSERT INTO attempts(user_id,question_id,result,error_type,seconds,"
            "viewed_solution,created_at) VALUES(?,?,?,?,0,0,?)",
            (uid, qid, result, error_type, created),
        )


def reset_bank():
    with db.conn() as c:
        c.execute("DELETE FROM attempts")
        c.execute("DELETE FROM mastery")
        c.execute("DELETE FROM questions")


def reason_by_id(plan):
    return {x["id"]: x.get("reason") for x in plan["practice"]}


def run_p35():
    reset_bank()
    uid = db.create_user("p35_user", "test-password")
    for i in range(12):
        add_question("P35-ROT-%02d" % i, "旋转体", i % 6)
        add_question("P35-LIM-%02d" % i, "函数极限", i % 6)
    for i in range(8):
        add_attempt(uid, "P35-ROT-%02d" % i, "wrong", "dont_know", 10 - i)
    db.set_mastery(uid, "旋转体", 0.5)
    db.set_mastery(uid, "函数极限", 0.6)

    with_error = recommend.practice_plan(uid, 50)
    original_profile = db.error_type_profile
    try:
        db.error_type_profile = lambda _uid: {}
        without_error = recommend.practice_plan(uid, 50)
    finally:
        db.error_type_profile = original_profile

    with_error_non_rot = [x["id"] for x in with_error["practice"] if x["kp"] != "旋转体"]
    without_error_non_rot = [x["id"] for x in without_error["practice"] if x["kp"] != "旋转体"]
    checks = {
        "only_rotate_has_dominant_error": (
            recommend._dominant_error(db.error_type_profile(uid)["旋转体"]) == "dont_know"
            and "函数极限" not in db.error_type_profile(uid)
        ),
        "non_rotate_ids_identical": with_error_non_rot == without_error_non_rot,
        "non_rotate_count_12": len(with_error_non_rot) == 12,
    }
    if not all(checks.values()):
        raise AssertionError("P3-5 验收未通过：%s" % checks)
    return {
        "scenario": "P3-5",
        "with_error_non_rotate_ids": with_error_non_rot,
        "without_error_non_rotate_ids": without_error_non_rot,
        "checks": checks,
    }


def run_p36():
    reset_bank()
    uid_mixed = db.create_user("p36_mixed", "test-password")
    uid_deleted = db.create_user("p36_deleted_only", "test-password")
    add_question("P36-DELETED", "旋转体", 2)
    add_question("P36-VISIBLE", "旋转体", 2)
    add_attempt(uid_mixed, "P36-DELETED", "right", minutes_ago=45 * 24 * 60)
    add_attempt(uid_mixed, "P36-VISIBLE", "right", minutes_ago=24 * 60)
    db.set_mastery(uid_mixed, "旋转体", 0.8)
    db.soft_delete_question("P36-DELETED")

    add_question("P36-ONLY-DELETED", "函数极限", 2)
    add_attempt(uid_deleted, "P36-ONLY-DELETED", "right", minutes_ago=45 * 24 * 60)
    db.set_mastery(uid_deleted, "函数极限", 0.9)
    db.soft_delete_question("P36-ONLY-DELETED")

    mixed_topic = next(x for x in db.profile(uid_mixed)["topics"] if x["kp"] == "旋转体")
    deleted_topic = next(x for x in db.profile(uid_deleted)["topics"] if x["kp"] == "函数极限")
    checks = {
        "mixed_uses_one_day": mixed_topic["mastery_last_days"] == 1,
        "mixed_mastery_matches_day_one": (
            mixed_topic["mastery"] == round(recommend.effective_mastery(0.8, 1), 4)
        ),
        "deleted_only_is_null": deleted_topic["mastery_last_days"] is None,
        "deleted_only_falls_back_to_prior": deleted_topic["mastery"] == 0.5,
        "raw_mastery_preserved": (
            mixed_topic["mastery_raw"] == 0.8 and deleted_topic["mastery_raw"] == 0.9
        ),
    }
    if not all(checks.values()):
        raise AssertionError("P3-6 验收未通过：%s" % checks)
    return {
        "scenario": "P3-6",
        "mixed": mixed_topic,
        "deleted_only": deleted_topic,
        "checks": checks,
    }


def run_p38():
    reset_bank()
    for i in range(12):
        add_question("P38-%02d" % i, "旋转体", i % 6)

    improved = db.create_user("p38_improved", "test-password")
    for i in range(3):
        add_attempt(improved, "P38-%02d" % i, "wrong", "dont_know", 8 - i)
    for i in range(3, 8):
        add_attempt(improved, "P38-%02d" % i, "right", "none", 5 - (i - 3))
    improved_plan = recommend.practice_plan(improved, 50)
    improved_reasons = reason_by_id(improved_plan)
    improved_profile = db.error_type_profile(improved)["旋转体"]

    right_latest = db.create_user("p38_right_latest", "test-password")
    for i in range(1, 9):
        add_attempt(right_latest, "P38-%02d" % i, "wrong", "dont_know", 10 - i)
    add_attempt(right_latest, "P38-00", "right", "none", 0)
    right_latest_plan = recommend.practice_plan(right_latest, 50)
    right_latest_reasons = reason_by_id(right_latest_plan)

    wrong_latest = db.create_user("p38_wrong_latest", "test-password")
    for i in range(8):
        add_attempt(wrong_latest, "P38-%02d" % i, "wrong", "dont_know", 8 - i)
    wrong_latest_plan = recommend.practice_plan(wrong_latest, 50)
    wrong_latest_reasons = reason_by_id(wrong_latest_plan)

    normal = db.create_user("p38_normal", "test-password")
    for i in range(8):
        add_attempt(normal, "P38-%02d" % i, "wrong", "dont_know", 8 - i)
    normal_plan = recommend.practice_plan(normal, 50)
    normal_reasons = reason_by_id(normal_plan)

    dont_know_reason = recommend.ERROR_REASON["dont_know"]
    checks = {
        "right_majority_used": (
            improved_profile["recent_right"] == 5
            and improved_profile["recent_total"] == 8
        ),
        "right_majority_has_no_error_reason": all(
            reason != dont_know_reason for reason in improved_reasons.values()
        ),
        "right_latest_question_has_no_reason": right_latest_reasons.get("P38-00") is None,
        "wrong_latest_question_has_reason": (
            wrong_latest_reasons.get("P38-00") == dont_know_reason
        ),
        "all_wrong_text_unchanged": all(
            reason == dont_know_reason for reason in normal_reasons.values()
        ),
    }
    if not all(checks.values()):
        raise AssertionError("P3-8 验收未通过：%s" % checks)
    return {
        "scenario": "P3-8",
        "improved_profile": improved_profile,
        "improved_reasons": improved_reasons,
        "right_latest_reason_for_P38-00": right_latest_reasons.get("P38-00"),
        "wrong_latest_reason_for_P38-00": wrong_latest_reasons.get("P38-00"),
        "normal_unique_reasons": sorted(set(normal_reasons.values())),
        "checks": checks,
    }


SCENARIOS = {"p35": run_p35, "p36": run_p36, "p38": run_p38}


def main():
    if SCENARIO == "all":
        results = {}
        for name in ("p35", "p36", "p38"):
            env = dict(os.environ)
            env.pop("GS_DATA_DIR", None)
            env.pop("DB_PATH", None)
            proc = subprocess.run(
                [sys.executable, str(Path(__file__).resolve()), name],
                cwd=str(ROOT),
                env=env,
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            if proc.returncode:
                sys.stderr.write(proc.stderr)
                raise SystemExit(proc.returncode)
            results[name] = json.loads(proc.stdout)
        print(json.dumps(results, ensure_ascii=False, indent=2))
        return
    if SCENARIO not in SCENARIOS:
        raise SystemExit("unknown scenario: %s" % SCENARIO)
    db.init_db()
    print(json.dumps(SCENARIOS[SCENARIO](), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
