# -*- coding: utf-8 -*-
"""生成「官方基础题库指纹」data/qbank_official.json

用途：老师发布题库改动时，用它判断"哪些题相对官方版被改过"，
      这样新班第一次发布只推改动的那几道，而不是全量 347 道。

什么时候跑：每次打包前跑一次（对将打进包的那份 questions.db 生成）。
跑法：python tools/make_official_hashes.py --before 2026-11-15

--before 是必须想清楚的一件事：
  指纹代表「出厂就有的官方基础题」。老师后来自己导入的题绝不能被算进去，
  否则系统会把老师导入的新题当成官方题——老师发布时它就成了"改动"，
  也不再作为新题推给学生。所以用入库时间把官方批次和后来的导入分开。
"""
import argparse
import hashlib
import json
import os
import sqlite3
import sys
from datetime import datetime

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, REPO)
os.environ["PYTHONPATH"] = ""

from app import db as D  # noqa: E402
from app.routes_qbank import _question_hash, _is_locally_visible  # noqa: E402


def _official_ids(before):
    """只把 before 之前入库的题当作官方基础题。不传就不过滤（老行为）。"""
    if not before:
        return None
    con = sqlite3.connect("file:%s?mode=ro" % D.DB_PATH.replace("\\", "/"), uri=True)
    try:
        rows = con.execute(
            "SELECT id FROM questions WHERE created_at IS NOT NULL AND created_at < ?",
            (before,),
        ).fetchall()
    finally:
        con.close()
    return {str(row[0]) for row in rows}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--before",
        default=None,
        help="只把这个时间之前入库的题算作官方基础库，例如 2026-11-15。" \
             "不传 = 库里所有题都算官方（只在纯净的出厂库上适用）。",
    )
    args = parser.parse_args()

    allowed = _official_ids(args.before)
    questions = D.qbank_question_snapshot()
    skipped = []
    if allowed is not None:
        skipped = [str(q["id"]) for q in questions if str(q["id"]) not in allowed]
        questions = [q for q in questions if str(q["id"]) in allowed]

    visible = {}
    hidden = []
    for question in questions:
        qid = str(question["id"])
        if _is_locally_visible(question):
            visible[qid] = _question_hash(question)
        else:
            hidden.append(qid)

    payload = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "count": len(questions),
        "visible_count": len(visible),
        "hidden_count": len(hidden),
        "visible": visible,
        "hidden": sorted(hidden),
        "excluded_count": len(skipped),
        "excluded_sample": sorted(skipped)[:20],
    }
    # 必须和运行时读取的位置一致：题库文件所在目录（不是笼统的 data 目录）
    out_path = os.path.join(os.path.dirname(os.path.abspath(D.DB_PATH)), "qbank_official.json")
    with open(out_path, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=1, sort_keys=True)
    print("已生成 %s" % out_path)
    print("总题数 %d（可见 %d、隐藏 %d）" % (len(questions), len(visible), len(hidden)))
    if skipped:
        print("排除掉的非官方题 %d 道（老师导入的，不算官方基础库）：%s"
              % (len(skipped), ", ".join(sorted(skipped)[:8])))


if __name__ == "__main__":
    main()
