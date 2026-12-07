# -*- coding: utf-8 -*-
"""导出 PDF 的 LaTeX 源码与缺图占位自检。"""
import json
import os
import re
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import pymupdf  # noqa: E402

from app import db, export  # noqa: E402

ENV_RE = re.compile(r"\\begin\{(?:array|cases|(?:p|b|v)?matrix|aligned)\}")
FORBIDDEN = ("\\begin{", "\\end{", "\\frac", "\\dfrac", "\\int", "$$")
SAMPLE_PATH = os.path.join(ROOT, "output", "pdf", "pdf_latex_fix_10.pdf")


def _question_text(q):
    return " ".join([
        str(q.get("stem") or ""),
        str(q.get("answer") or ""),
        json.dumps(q.get("solution") or [], ensure_ascii=False),
    ])


def _build(qids, path, per_page=4):
    questions = [q for qid in qids if (q := db.get_visible_question(qid))]
    pdf = export.build_pdf(questions, mode="both", per_page=per_page, blank_lines=0,
                           title="PDF LaTeX 修复自检卷")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as stream:
        stream.write(pdf)
    return questions


def main():
    with db.conn() as conn:
        rows = conn.execute(
            "SELECT id FROM questions WHERE deleted_at IS NULL ORDER BY id"
        ).fetchall()
    qids = [row["id"] for row in rows]
    questions = [db.get_visible_question(qid) for qid in qids]
    questions = [q for q in questions if q]

    array_ids = [q["id"] for q in questions if ENV_RE.search(_question_text(q))][:6]
    plain_ids = [q["id"] for q in questions if q["id"] not in array_ids
                 and not ENV_RE.search(_question_text(q))][:4]
    sample_ids = array_ids + plain_ids
    if len(sample_ids) != 10:
        raise RuntimeError("题目不足，无法生成 6+4 抽检卷")

    _build(sample_ids, SAMPLE_PATH)
    fd, all_path = tempfile.mkstemp(prefix="pdf_latex_fix_all_", suffix=".pdf",
                                    dir=tempfile.gettempdir())
    os.close(fd)
    try:
        _build(qids, all_path, per_page=6)
        doc = pymupdf.open(all_path)
        text = "".join(page.get_text() for page in doc)
        page_count = doc.page_count
        image_count = sum(len(page.get_images()) for page in doc)
        doc.close()
    finally:
        if os.path.exists(all_path):
            os.remove(all_path)

    counts = {token: text.count(token) for token in FORBIDDEN}
    report = {
        "sample_ids": sample_ids,
        "sample_pdf": os.path.relpath(SAMPLE_PATH, ROOT),
        "all_questions": len(qids),
        "all_pdf_pages": page_count,
        "all_pdf_images": image_count,
        "forbidden_counts": counts,
        "forbidden_total": sum(counts.values()),
        "figure_placeholder_source_count": text.count(export.FIGURE_PLACEHOLDER),
        "figure_alert_count": text.count(export.FIGURE_ALERT),
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["forbidden_total"] == 0 else 2


if __name__ == "__main__":
    raise SystemExit(main())
