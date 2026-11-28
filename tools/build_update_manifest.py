# -*- coding: utf-8 -*-
"""Build a local update manifest and optional static release directory.

The manifest lists externalized business Python files and the built frontend.
Dependencies, models, databases, and the executable remain part of the base
package.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
from pathlib import Path, PurePosixPath
from urllib.parse import quote


IGNORED_DIRS = {"__pycache__"}
IGNORED_SUFFIXES = {".pyc"}


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _web_source(root):
    """Return the installed frontend directory used by the frozen app."""
    for candidate in (root / "_internal" / "web" / "dist", root / "web" / "dist"):
        if candidate.is_dir():
            return candidate
    return None


def _iter_payload_files(source, relative_prefix, allowed_suffixes=None):
    if not source.is_dir():
        return
    for path in sorted(source.rglob("*")):
        if not path.is_file():
            continue
        relative_parts = path.relative_to(source).parts
        if any(part in IGNORED_DIRS for part in relative_parts):
            continue
        if path.suffix.lower() in IGNORED_SUFFIXES:
            continue
        if allowed_suffixes is not None and path.suffix.lower() not in allowed_suffixes:
            continue
        if path.stat().st_size == 0:
            continue
        relative = (
            PurePosixPath(relative_prefix) / PurePosixPath(*relative_parts)
        ).as_posix()
        yield relative, path


def collect_files(root, base_url=""):
    install = Path(root).resolve()
    app_dir = install / "runtime" / "app"
    if not app_dir.is_dir():
        raise SystemExit("missing runtime/app: %s" % app_dir)
    web_dir = _web_source(install)
    if web_dir is None:
        raise SystemExit("missing installed web/dist under %s" % install)

    files = []
    sources = (
        (app_dir, "app", {".py"}),
        (web_dir, "web/dist", None),
    )
    for source, relative_prefix, allowed_suffixes in sources:
        for relative, path in _iter_payload_files(
            source, relative_prefix, allowed_suffixes
        ):
            item = {
                "path": relative,
                "size": path.stat().st_size,
                "sha256": sha256(path),
            }
            if base_url:
                item["url"] = base_url.rstrip("/") + "/" + quote(relative)
            files.append(item)
    files.sort(key=lambda item: item["path"])
    return files


def copy_payload(root, release):
    install = Path(root).resolve()
    app_dir = install / "runtime" / "app"
    web_dir = _web_source(install)
    if not app_dir.is_dir() or web_dir is None:
        raise SystemExit("missing runtime/app or installed web/dist under %s" % install)

    for name, source in (("app", app_dir), ("web/dist", web_dir)):
        target = Path(release) / name
        if target.exists():
            shutil.rmtree(target)
        shutil.copytree(
            source,
            target,
            ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
        )


def write_json(path, payload):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(target.suffix + ".tmp")
    temp.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )
    os.replace(temp, target)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--root",
        default=os.getcwd(),
        help="install root containing runtime/app and web/dist",
    )
    parser.add_argument("--version", required=True)
    parser.add_argument(
        "--base-url",
        default="",
        help="public URL prefix containing app/ and web/dist/",
    )
    parser.add_argument(
        "--release-dir",
        default="",
        help="optional static release output directory",
    )
    args = parser.parse_args()

    root = Path(args.root).resolve()
    runtime = root / "runtime"
    files = collect_files(root, args.base_url)
    payload = {
        "schema": 1,
        "version": str(args.version),
        "generated_at": os.environ.get("SOURCE_DATE_EPOCH") or "",
        "files": files,
    }
    write_json(runtime / "manifest.json", payload)
    print("MANIFEST=%s" % (runtime / "manifest.json"))
    print("VERSION=%s" % args.version)
    print("FILES=%d" % len(files))
    print("APP_FILES=%d" % sum(item["path"].startswith("app/") for item in files))
    print(
        "WEB_FILES=%d"
        % sum(item["path"].startswith("web/dist/") for item in files)
    )
    print("BYTES=%d" % sum(item["size"] for item in files))

    if args.release_dir:
        release = Path(args.release_dir).resolve()
        copy_payload(root, release)
        write_json(release / "latest.json", payload)
        print("RELEASE_DIR=%s" % release)
        print("MANIFEST_URL=%s" % (release / "latest.json"))


if __name__ == "__main__":
    main()
