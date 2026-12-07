# -*- coding: utf-8 -*-
"""隔离库验收：掌握度时间衰减与错因推荐打分。

用法：
    python tools/algo_acceptance.py cold
    python tools/algo_acceptance.py mastery
    python tools/algo_acceptance.py error
    python tools/algo_acceptance.py all

脚本只写系统临时目录，不读取或修改 data/questions.db。
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
SCENARIO = sys.argv[1] if len(sys.argv) > 1 else "all"
BASELINE_COLD_IDS = [
    "GS1-03-4892", "GS1-03-8884", "GS1-04-0751", "GS1-05-7097",
    "GS1-07-3659", "GS1-07-5060", "GS1-07-8325", "GS1-01-5502",
    "GS1-03-4799", "GS1-03-6211", "GS1-04-5207", "GS1-05-4510",
    "GS1-05-5931", "GS1-05-9995", "GS1-06-2050", "GS1-03-4782",
    "GS1-05-2500", "GS1-05-3249", "GS1-06-9284", "GS1-01-0539",
    "GS1-04-8579", "GS1-06-2909", "GS1-07-0109", "GS1-07-9471",
    "GS1-02-2692", "GS1-02-3676", "GS1-02-5914", "GS1-03-2817",
    "GS1-07-7797", "GS1-01-1705", "GS1-03-5947", "GS1-06-1646",
    "GS1-07-1543", "GS1-01-7222", "GS1-01-9162", "GS1-02-5322",
    "GS1-03-2586", "GS1-04-5898", "GS1-04-9323", "GS1-01-6971",
]
BASELINE_COLD_PRACTICE = [
    "GS1-03-8884", "GS1-05-3249", "GS1-01-1705", "GS1-02-2692",
    "GS1-05-9995", "GS1-01-0539", "GS1-04-0751", "GS1-05-7097",
]


def _run_isolated():
    tmp = tempfile.mkdtemp(prefix="gaoshu-algo-%s-" % SCENARIO)
    os.environ["GS_DATA_DIR"] = tmp
    os.environ.pop("DB_PATH", None)
    sys.path.insert(0, str(ROOT))

    from app import db, import_csv, recommend

    db.init_db()
    for name in ("knowledge_points.json", "questions.csv"):
        src = ROOT / "data" / name
        dst = Path(tmp) / name
        if src.exists() and not dst.exists():
            shutil.copyfile(src, dst)

    def seed_bank():
        if db.count_questions(student_view=False):
            return
        rep = import_csv.import_file(str(ROOT / "data" / "questions.csv"))
        with db.conn() as c:
            c.execute("UPDATE questions SET proof_state='rendered' WHERE proof_state='pending'")
        if rep["ok"] != 63:
            raise AssertionError("种子导入数应为 63，实际 %s" % rep["ok"])

    def user(name):
        return db.create_user(name, "test-password")

    def add_seen_attempts(uid, question_ids, days_ago=0, result="right", error_type="none"):
        now = datetime.now() - timedelta(days=days_ago)
        with db.conn() as c:
            for i, qid in enumerate(question_ids):
                created = (now + timedelta(seconds=i)).strftime("%Y-%m-%d %H:%M:%S")
                c.execute(
                    "INSERT INTO attempts(user_id,question_id,result,error_type,seconds,"
                    "viewed_solution,created_at) VALUES(?,?,?,?,0,0,?)",
                    (uid, qid, result, error_type, created),
                )

    if SCENARIO == "p1_diagnostic":
        seed_bank()
        uid = user("alg_p1_diagnostic")
        diagnostic = recommend.diagnostic_ids(uid)
        answers = [
            {"question_id": q["id"], "result": "right" if index % 2 == 0 else "wrong"}
            for index, q in enumerate(diagnostic)
        ]
        topics = recommend.apply_diagnostic(uid, answers)
        attempts = db.attempts_of(uid, 100)
        effective = recommend.effective_mastery_map(uid)
        gaps = recommend.kp_gaps(uid)
        plan = recommend.practice_plan(uid, 8)
        diagnostic_kps = {q["kp_main"] for q in diagnostic}
        topic_mastery = {item["kp"]: item["mastery"] for item in topics}
        out = {
            "scenario": "p1_diagnostic",
            "tmp": tmp,
            "diagnostic_count": len(diagnostic),
            "answers_count": len(answers),
            "topics": topics,
            "attempts_count": len(attempts),
            "attempt_sources": sorted({str(a.get("source") or "missing") for a in attempts}),
            "effective_mastery": {kp: effective.get(kp) for kp in sorted(diagnostic_kps)},
            "kp_gaps_ge_0_6": {
                kp: gap for kp, gap in gaps.items()
                if kp in diagnostic_kps and gap >= 0.6
            },
            "practice": [
                {"id": item["id"], "kp": item["kp"], "tag": item["tag"]}
                for item in plan["practice"]
            ],
            "practice_tags": [item["tag"] for item in plan["practice"]],
        }
        checks = {
            "twelve_answers": len(diagnostic) == 12 and len(answers) == 12,
            "twelve_attempts": len(attempts) == 12,
            "all_attempts_tagged_diagnostic": (
                len(attempts) == 12
                and all(str(a.get("source") or "") == "diagnostic" for a in attempts)
            ),
            "effective_matches_diagnostic_mastery": (
                len(topic_mastery) >= 6
                and all(
                    abs(effective.get(kp, -1.0) - mastery) < 1e-9
                    for kp, mastery in topic_mastery.items()
                )
            ),
            "gaps_nonempty": bool(out["kp_gaps_ge_0_6"]),
            "practice_contains_gap": "gap" in out["practice_tags"],
        }
        out["checks"] = checks
        if not all(checks.values()):
            raise AssertionError("P1-1 诊断作答落库验收未通过：%s" % checks)
    elif SCENARIO == "p1_gap":
        seed_bank()
        old_uid = user("alg_p1_gap_old")
        recent_uid = user("alg_p1_gap_recent")
        old_ids = ["ALG-GAP-OLD-%02d" % i for i in range(5)]
        recent_ids = ["ALG-GAP-RECENT-%02d" % i for i in range(5)]
        weak_ids = ["ALG-GAP-WEAK-%02d" % i for i in range(4)]
        for ids, prefix in (
            (old_ids, "旧错题"),
            (recent_ids, "近期错题"),
            (weak_ids, "真实弱项"),
        ):
            for index, qid in enumerate(ids):
                kp = "连续性" if qid in weak_ids else "旋转体"
                db.upsert_question({
                    "id": qid,
                    "stem": "%s %d" % (prefix, index + 1),
                    "answer": "1",
                    "solution": ["测试"],
                    "kp_main": kp,
                    "level": index,
                })
        db.set_mastery(old_uid, "旋转体", 0.85)
        db.set_mastery(recent_uid, "旋转体", 0.85)
        add_seen_attempts(old_uid, old_ids[:1], days_ago=60, result="wrong",
                          error_type="calc")
        add_seen_attempts(recent_uid, recent_ids[:2], days_ago=3, result="wrong",
                          error_type="calc")
        # 旧错题用户另有一个真实弱项，用来验证“已掌握旧错题”不会挤进前三。
        db.set_mastery(old_uid, "连续性", 0.2)
        add_seen_attempts(old_uid, weak_ids[:1], days_ago=0, result="right")

        old_plan = recommend.practice_plan(old_uid, 8)
        recent_plan = recommend.practice_plan(recent_uid, 8)
        old_wrong = db.wrong_kp_counts(old_uid)
        recent_wrong = db.wrong_kp_counts(recent_uid)
        old_gaps = recommend.kp_gaps(old_uid)
        recent_gaps = recommend.kp_gaps(recent_uid)
        out = {
            "scenario": "p1_gap",
            "tmp": tmp,
            "old_wrong_count": old_wrong.get("旋转体", 0),
            "old_gap": old_gaps.get("旋转体"),
            "old_practice_top3": [
                {"id": item["id"], "tag": item["tag"]}
                for item in old_plan["practice"][:3]
            ],
            "recent_wrong_count": recent_wrong.get("旋转体", 0),
            "recent_gap": recent_gaps.get("旋转体"),
            "recent_practice_top3": [
                {"id": item["id"], "tag": item["tag"]}
                for item in recent_plan["practice"][:3]
            ],
        }
        checks = {
            "old_wrong_outside_30_day_window": out["old_wrong_count"] == 0,
            "old_mastered_not_gap": out["old_gap"] < 0.6,
            "old_not_in_practice_top3": not any(
                item["id"].startswith("ALG-GAP-OLD-")
                for item in out["old_practice_top3"]
            ),
            "recent_two_wrongs_are_gap": (
                out["recent_wrong_count"] == 2 and out["recent_gap"] >= 0.6
            ),
            "recent_mastered_enters_practice_top3": any(
                item["id"].startswith("ALG-GAP-RECENT-")
                for item in out["recent_practice_top3"]
            ),
        }
        out["checks"] = checks
        if not all(checks.values()):
            raise AssertionError("P1-2 错题时间窗验收未通过：%s" % checks)
    elif SCENARIO == "cold":
        seed_bank()
        cands = recommend.build_candidates(
            "brand_new_user_never_seen", 20, day_seed="cold-fixed"
        )
        plan = recommend.practice_plan("brand_new_user_never_seen", 8)
        out = {
            "scenario": "cold",
            "tmp": tmp,
            "count": len(cands),
            "ids": [x["id"] for x in cands],
            "practice_ids": [x["id"] for x in plan["practice"]],
            "levels": [x["level"] for x in cands],
            "tags": [x["tag"] for x in cands],
            "matches_baseline": (
                [x["id"] for x in cands] == BASELINE_COLD_IDS
                and [x["id"] for x in plan["practice"]] == BASELINE_COLD_PRACTICE
            ),
        }
        if not out["matches_baseline"]:
            raise AssertionError("零作答推荐顺序与改动前对照不一致")
    elif SCENARIO == "mastery":
        def make_kp_user(name, days):
            uid = user(name)
            qid = "ALG-MASTERY-%s" % name
            db.upsert_question({
                "id": qid, "stem": "测试题 %s" % name, "answer": "1",
                "solution": ["测试"], "kp_main": "旋转体", "level": 2,
            })
            add_seen_attempts(uid, [qid], days_ago=days, result="right")
            db.set_mastery(uid, "旋转体", 0.9)
            before = db.get_mastery(uid, "旋转体")
            first = recommend.effective_mastery_map(uid)["旋转体"]
            second = db.profile(uid)["topics"][0]
            after = db.get_mastery(uid, "旋转体")
            return {
                "days": days,
                "mastery": first,
                "profile_mastery": second["mastery"],
                "mastery_raw": second["mastery_raw"],
                "mastery_last_days": second["mastery_last_days"],
                "raw_before": before,
                "raw_after": after,
            }

        day0 = make_kp_user("alg_day0", 0)
        day21 = make_kp_user("alg_day21", 21)
        day45 = make_kp_user("alg_day45", 45)

        untouched = user("alg_untouched")
        db.set_mastery(untouched, "旋转体", 0.9)
        untouched_topic = db.profile(untouched)["topics"][0]
        with db.conn() as c:
            raw_row = c.execute(
                "SELECT value FROM mastery WHERE user_id=? AND kp='旋转体'",
                (untouched,),
            ).fetchone()
        expected_21 = 0.5 + 0.4 * (0.5 ** (21.0 / 10.0))
        expected_45 = 0.5 + 0.4 * (0.5 ** (45.0 / 10.0))
        weak_21 = recommend.effective_mastery(0.35, 21)
        weak_30 = recommend.effective_mastery(0.256, 30)
        weak_10000 = recommend.effective_mastery(0.35, 10000)
        strong_10000 = recommend.effective_mastery(0.9, 10000)
        out = {
            "scenario": "mastery",
            "tmp": tmp,
            "formula": {
                "day0": day0,
                "day21": day21,
                "day45": day45,
                "expected_21": expected_21,
                "expected_45": expected_45,
            },
            "asymmetric": {
                "eff_0.35_21": weak_21,
                "eff_0.256_30": weak_30,
                "eff_0.35_10000": weak_10000,
                "eff_0.9_10000": strong_10000,
            },
            "untouched": {
                "mastery": untouched_topic["mastery"],
                "mastery_raw": untouched_topic["mastery_raw"],
                "mastery_last_days": untouched_topic["mastery_last_days"],
                "raw_db": raw_row["value"],
            },
            "checks": {
                "day0_is_0.9": abs(day0["mastery"] - 0.9) < 1e-12,
                "day21_matches_10_day_halflife": abs(day21["mastery"] - expected_21) < 1e-12,
                "day45_matches_formula": abs(day45["mastery"] - expected_45) < 1e-12,
                "raw_unchanged": all(x["raw_before"] == x["raw_after"] == 0.9
                                     for x in (day0, day21, day45)),
                "weak_21_does_not_rise": weak_21 < 0.35,
                "weak_30_does_not_rise": weak_30 < 0.256,
                "weak_long_run_to_zero": weak_10000 < 1e-12,
                "strong_long_run_to_prior": abs(strong_10000 - 0.5) < 1e-12,
                "untouched_prior": (
                    untouched_topic["mastery"] == 0.5
                    and untouched_topic["mastery_last_days"] is None
                    and raw_row["value"] == 0.9
                ),
            },
        }
        if not all(out["checks"].values()):
            raise AssertionError("掌握度衰减验收未通过：%s" % out["checks"])
    elif SCENARIO == "level_balance":
        with db.conn() as c:
            c.execute("DELETE FROM attempts")
            c.execute("DELETE FROM mastery")
            c.execute("DELETE FROM questions")

        kps = ["旋转体", "连续性", "洛必达", "定积分", "特征方程", "极值"]
        qids_by_kp = {}
        for kp_index, kp in enumerate(kps):
            ids = ["ALG-BAL-%02d-%02d" % (kp_index, level) for level in range(5)]
            qids_by_kp[kp] = ids
            for level, qid in enumerate(ids):
                db.upsert_question({
                    "id": qid,
                    "stem": "%s L%d" % (kp, level),
                    "answer": "1",
                    "solution": ["测试"],
                    "kp_main": kp,
                    "level": level,
                })

        gap_uid = user("alg_level_balance")
        for kp in kps:
            db.set_mastery(gap_uid, kp, 0.35 if kp == "旋转体" else 0.6)
            result = "wrong" if kp == "旋转体" else "right"
            add_seen_attempts(
                gap_uid,
                qids_by_kp[kp][:2],
                days_ago=1,
                result=result,
                error_type="dont_know" if result == "wrong" else "none",
            )

        plan = recommend.practice_plan(gap_uid, 8)
        selected = plan["practice"]
        gap_selected = [item for item in selected if item["kp"] == "旋转体"]
        clamped_target = recommend._target_level(0.1, "gap", "dont_know", 2.0)
        out = {
            "scenario": "level_balance",
            "tmp": tmp,
            "bank": {"kps": len(kps), "levels_per_kp": 5},
            "level_bias": recommend.LEVEL_BIAS["dont_know"],
            "clamped_target": clamped_target,
            "selected": [
                {"id": item["id"], "kp": item["kp"], "level": item["level"],
                 "tag": item["tag"]}
                for item in selected
            ],
            "dont_know_gap_count": len(gap_selected),
            "checks": {
                "dont_know_gets_at_least_3_of_8": len(gap_selected) >= 3,
                "target_clamped_to_bank_min": clamped_target == 2.0,
            },
        }
        if not all(out["checks"].values()):
            raise AssertionError("P2-4 不会组题量验收未通过：%s" % out)
    elif SCENARIO == "error":
        with db.conn() as c:
            c.execute("DELETE FROM attempts")
            c.execute("DELETE FROM mastery")
            c.execute("DELETE FROM questions")

        levels = (1, 2, 3, 4, 5)
        qids = ["ALG-ROT-%02d" % i for i in range(1, 31)]
        for i, qid in enumerate(qids):
            db.upsert_question({
                "id": qid, "stem": "旋转体验收题 %02d" % (i + 1),
                "answer": "1", "solution": ["测试"],
                "kp_main": "旋转体", "level": levels[i % len(levels)],
            })

        users = {name: user("alg_%s" % name) for name in
                 ("dont_know", "calc", "misread", "none")}
        for uid in users.values():
            db.set_mastery(uid, "旋转体", 0.6)
            add_seen_attempts(uid, qids[:12], days_ago=1, result="right")

        # 不会组：更早 8 条是 calc，最近 5 条是 dont_know；
        # 最近 8 条窗口应统计为 dont_know=5、calc=3。
        add_seen_attempts(users["dont_know"], qids[12:20], days_ago=30,
                          result="wrong", error_type="calc")
        add_seen_attempts(users["dont_know"], qids[20:25], days_ago=0,
                          result="wrong", error_type="dont_know")
        add_seen_attempts(users["calc"], qids[25:30], days_ago=0,
                          result="wrong", error_type="calc")
        add_seen_attempts(users["misread"], qids[25:30], days_ago=0,
                          result="wrong", error_type="misread")

        plans = {}
        attempted = {}
        for name, uid in users.items():
            plan = recommend.practice_plan(uid, 8)
            selected = plan["practice"]
            attempted[name] = {a["question_id"] for a in db.attempts_of(uid, 200)}
            plans[name] = {
                "levels": [x["level"] for x in selected],
                "avg_level": round(sum(x["level"] for x in selected) / len(selected), 4),
                "fresh": sum(1 for x in selected if x["id"] not in attempted[name]),
                "fresh_rate": round(
                    sum(1 for x in selected if x["id"] not in attempted[name])
                    / len(selected), 4),
                "reasons": [x.get("reason") for x in selected],
            }

        profiles = {
            name: db.error_type_profile(uid)
            for name, uid in users.items()
        }
        expected_reason = {
            "dont_know": recommend.ERROR_REASON["dont_know"],
            "calc": recommend.ERROR_REASON["calc"],
            "misread": recommend.ERROR_REASON["misread"],
        }
        checks = {
            "recent_8_window": (
                profiles["dont_know"]["旋转体"]["dont_know"] == 5
                and profiles["dont_know"]["旋转体"]["calc"] == 3
                and profiles["dont_know"]["旋转体"]["total"] == 8
            ),
            "dont_know_lower_than_calc": (
                plans["dont_know"]["avg_level"] < plans["calc"]["avg_level"]
            ),
            "calc_more_fresh_than_dont_know": (
                plans["calc"]["fresh_rate"] > plans["dont_know"]["fresh_rate"]
            ),
            "reasons_match": all(
                all(reason == expected_reason[name] for reason in plans[name]["reasons"])
                for name in expected_reason
            ),
            "no_error_has_no_reason": all(
                reason is None for reason in plans["none"]["reasons"]
            ),
        }
        out = {
            "scenario": "error",
            "tmp": tmp,
            "profiles": profiles,
            "plans": plans,
            "checks": checks,
        }
        if not all(checks.values()):
            raise AssertionError("错因推荐验收未通过：%s" % checks)
    else:
        raise SystemExit("unknown scenario: %s" % SCENARIO)

    print(json.dumps(out, ensure_ascii=False, indent=2))


def main():
    if SCENARIO != "all":
        _run_isolated()
        return
    results = {}
    for name in (
        "cold", "mastery", "error", "level_balance", "p1_diagnostic", "p1_gap",
    ):
        env = dict(os.environ)
        env.pop("GS_DATA_DIR", None)
        env.pop("DB_PATH", None)
        proc = subprocess.run(
            [sys.executable, str(Path(__file__).resolve()), name],
            cwd=str(ROOT), env=env, capture_output=True, text=True, encoding="utf-8",
        )
        if proc.returncode:
            sys.stderr.write(proc.stderr)
            raise SystemExit(proc.returncode)
        results[name] = json.loads(proc.stdout)
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
