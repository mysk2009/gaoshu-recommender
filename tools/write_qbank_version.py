# -*- coding: utf-8 -*-
"""Generate the bundled qbank manifest from the real build inputs."""
import argparse
import json
import os
import sqlite3
import tempfile
from datetime import datetime


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def question_count(db_path):
    with sqlite3.connect(db_path) as connection:
        return int(connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0])


def knowledge_point_count(path):
    with open(path, "r", encoding="utf-8-sig") as handle:
        values = json.load(handle)
    if not isinstance(values, (dict, list)):
        raise ValueError("knowledge_points.json 必须是对象或数组")
    return len(values)


def write_manifest(output, version, db_path, knowledge_points, built_at=""):
    payload = {
        "version": str(version).strip(),
        "question_count": question_count(db_path),
        "knowledge_points": knowledge_point_count(knowledge_points),
        "built_at": built_at or datetime.now().astimezone().strftime(
            "%Y-%m-%dT%H:%M:%S%z"
        ),
    }
    if not payload["version"]:
        raise ValueError("题库版本不能为空")
    output_dir = os.path.dirname(os.path.abspath(output))
    os.makedirs(output_dir, exist_ok=True)
    fd, temporary = tempfile.mkstemp(
        prefix=".qbank-version-",
        suffix=".json.tmp",
        dir=output_dir,
    )
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, output)
    except Exception:
        try:
            os.remove(temporary)
        except OSError:
            pass
        raise
    return payload


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", default="20261204")
    parser.add_argument("--db", default=os.path.join(ROOT, "data", "questions.db"))
    parser.add_argument(
        "--knowledge-points",
        default=os.path.join(ROOT, "data", "knowledge_points.json"),
    )
    parser.add_argument(
        "--output",
        default=os.path.join(ROOT, "data", "qbank_version.json"),
    )
    parser.add_argument("--built-at", default="")
    args = parser.parse_args()
    payload = write_manifest(
        args.output,
        args.version,
        args.db,
        args.knowledge_points,
        args.built_at,
    )
    print(
        "QBANK_VERSION=%s QUESTIONS=%d KNOWLEDGE_POINTS=%d OUTPUT=%s"
        % (
            payload["version"],
            payload["question_count"],
            payload["knowledge_points"],
            os.path.abspath(args.output),
        )
    )


if __name__ == "__main__":
    main()
