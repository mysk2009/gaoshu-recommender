# -*- coding: utf-8 -*-
"""按 docs/image_map.json 把配图复制到 data/images 并只更新题目的 images 字段。"""
import argparse
import filecmp
import json
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from app import db, paths  # noqa: E402


def attach(map_path, source_dir):
    db.init_db()
    with open(map_path, encoding="utf-8") as f:
        mapping = json.load(f)
    if not isinstance(mapping, dict):
        raise ValueError("映射文件顶层必须是 {题目id: [文件名, ...]}")

    copied, changed, unchanged, errors = 0, 0, 0, []
    os.makedirs(paths.IMAGES_DIR, exist_ok=True)
    for qid, raw_names in mapping.items():
        names = [raw_names] if isinstance(raw_names, str) else list(raw_names or [])
        names = [os.path.basename(str(name).replace("\\", os.sep)) for name in names if str(name).strip()]
        q = db.get_question(qid)
        if not q:
            errors.append({"id": qid, "reason": "题目不存在"})
            continue
        missing = []
        for name in names:
            source = os.path.join(source_dir, name)
            target = os.path.join(paths.IMAGES_DIR, name)
            if not os.path.isfile(source):
                if not os.path.isfile(target):
                    missing.append(source)
                continue
            if os.path.abspath(source) == os.path.abspath(target):
                continue
            if os.path.isfile(target) and filecmp.cmp(source, target, shallow=False):
                continue
            shutil.copy2(source, target)
            copied += 1
        if missing:
            errors.append({"id": qid, "reason": "图片文件不存在：" + "、".join(missing)})
            continue
        if (q.get("images") or []) == names:
            unchanged += 1
        else:
            db.update_question(qid, {"images": names},
                               actor="attach_images", role="admin")
            changed += 1
    return {
        "mapped": len(mapping), "changed": changed, "unchanged": unchanged,
        "copied": copied, "errors": errors,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--map", default=os.path.join(ROOT, "docs", "image_map.json"))
    parser.add_argument("--source-dir", default=r"D:\_scratch\figs\final")
    args = parser.parse_args()
    try:
        report = attach(args.map, args.source_dir)
    except Exception as e:
        report = {"error": str(e)}
        print(json.dumps(report, ensure_ascii=False))
        return 1
    print(json.dumps(report, ensure_ascii=False))
    return 1 if report["errors"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
