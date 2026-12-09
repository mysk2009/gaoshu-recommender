# -*- coding: utf-8 -*-
"""Build the update payload from app/ and web/dist without rebuilding the exe."""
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
DATA_UPDATE_FILES = ("app/_data_updates/update_20261209.json",)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_json(path, payload):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    temp = target.with_suffix(target.suffix + ".tmp")
    with temp.open("w", encoding="utf-8", newline="\n") as handle:
        handle.write(
            json.dumps(payload, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
        )
    os.replace(temp, target)


def file_url(base_url, rel_path):
    return f"{base_url.rstrip('/')}/{quote(rel_path)}"


def collect_files(release, base_url=""):
    files = []
    sources = (
        (release / "app", "app", {".py"}),
        (release / "web" / "dist", "web/dist", None),
    )
    for source, relative_prefix, allowed_suffixes in sources:
        if not source.is_dir():
            continue
        for path in sorted(source.rglob("*")):
            if not path.is_file():
                continue
            relative_parts = path.relative_to(source).parts
            if any(part in IGNORED_DIRS for part in relative_parts):
                continue
            if path.suffix.lower() in IGNORED_SUFFIXES:
                continue
            if (
                allowed_suffixes is not None
                and path.suffix.lower() not in allowed_suffixes
            ):
                continue
            if path.stat().st_size == 0:
                continue
            relative = (
                PurePosixPath(relative_prefix) / PurePosixPath(*relative_parts)
            ).as_posix()
            digest = sha256(path)
            item = {
                "path": relative,
                "size": path.stat().st_size,
                "sha256": digest,
            }
            if base_url:
                item["url"] = file_url(base_url, relative)
            files.append(item)
    # 根目录的更新器本体不在 sources 里，单独收进清单，避免更新时遗漏。
    root_updater = release / "remote_update.py"
    if root_updater.is_file() and root_updater.stat().st_size > 0:
        relative = "remote_update.py"
        item = {
            "path": relative,
            "size": root_updater.stat().st_size,
            "sha256": sha256(root_updater),
        }
        if base_url:
            item["url"] = file_url(base_url, relative)
        files.append(item)
    # Data uses an exact allowlist, never a directory scan. In particular,
    # data/questions.db must never become part of an update payload.
    for relative in DATA_UPDATE_FILES:
        path = release.joinpath(*PurePosixPath(relative).parts)
        if not path.is_file() or path.stat().st_size == 0:
            continue
        item = {
            "path": relative,
            "size": path.stat().st_size,
            "sha256": sha256(path),
        }
        if base_url:
            item["url"] = file_url(base_url, relative)
        files.append(item)
    files.sort(key=lambda item: item["path"])
    return files


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", required=True)
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--out", default=os.path.join("dist", "update-release"))
    parser.add_argument("--app-dir", default="app")
    parser.add_argument("--web-dist", default="web/dist")
    parser.add_argument("--previous-manifest", default="")
    parser.add_argument("--manifest-url", default="")
    args = parser.parse_args()

    app_dir = Path(args.app_dir).resolve()
    web_dist = Path(args.web_dist).resolve()
    release = Path(args.out).resolve()
    if not app_dir.is_dir():
        raise SystemExit("missing app directory: %s" % app_dir)
    if not web_dist.is_dir():
        raise SystemExit("missing frontend build directory: %s" % web_dist)

    target_app = release / "app"
    if target_app.exists():
        shutil.rmtree(target_app)
    shutil.copytree(
        app_dir,
        target_app,
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "_data_updates"),
    )
    target_web = release / "web"
    if target_web.exists():
        shutil.rmtree(target_web)
    (target_web / "dist").parent.mkdir(parents=True, exist_ok=True)
    shutil.copytree(
        web_dist,
        target_web / "dist",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )

    # Remove payloads produced by older builders so a rebuild cannot leave a
    # stale data/ directory beside the new app-local allowlisted file.
    target_legacy_data = release / "data"
    if target_legacy_data.exists():
        shutil.rmtree(target_legacy_data)

    for relative in DATA_UPDATE_FILES:
        relative_path = PurePosixPath(relative)
        if relative_path.parts[0] == "app":
            source = app_dir.joinpath(*relative_path.parts[1:])
        else:
            source = app_dir.parent.joinpath(*relative_path.parts)
        if not source.is_file() or source.stat().st_size == 0:
            raise SystemExit("missing data update payload: %s" % source)
        destination = release.joinpath(*relative_path.parts)
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, destination)

    # 更新器本体也要能远程更新：它不在 app/ 下，单独带上
    root_updater = app_dir.parent / "remote_update.py"
    if root_updater.is_file():
        shutil.copy2(root_updater, release / "remote_update.py")

    files = collect_files(release, args.base_url.rstrip("/"))
    payload = {
        "schema": 1,
        "version": str(args.version),
        "generated_at": "",
        "files": files,
    }
    manifest_path = release / "latest.json"
    write_json(manifest_path, payload)
    manifest_text = manifest_path.read_text(encoding="utf-8")
    if "cdn.jsdelivr.net" in manifest_text.lower():
        raise SystemExit("manifest contains forbidden cdn.jsdelivr.net URL")

    if args.manifest_url:
        write_json(
            release / "update_config.json",
            {
                "manifest_url": args.manifest_url,
                "auto_check": True,
                "auto_apply": True,
                "auto_restart": True,
            },
        )

    changed = files
    removed = []
    if args.previous_manifest:
        previous = json.loads(
            Path(args.previous_manifest).read_text(encoding="utf-8-sig")
        )
        before = {
            item["path"]: item
            for item in previous.get("files") or []
            if isinstance(item, dict) and item.get("path")
        }
        changed = [
            item
            for item in files
            if item["path"] not in before
            or item["sha256"] != before[item["path"]].get("sha256")
        ]
        after_paths = {item["path"] for item in files}
        removed = sorted(
            path
            for path in before
            if path not in after_paths
            and (
                path.startswith("app/")
                or path.startswith("web/dist/")
                or path == "remote_update.py"
                or path in DATA_UPDATE_FILES
            )
        )

    print("RELEASE_DIR=%s" % release)
    print("MANIFEST=%s" % manifest_path)
    print("VERSION=%s" % args.version)
    print("FILES=%d" % len(files))
    print("APP_FILES=%d" % sum(item["path"].startswith("app/") for item in files))
    print(
        "WEB_FILES=%d"
        % sum(item["path"].startswith("web/dist/") for item in files)
    )
    print(
        "DATA_FILES=%d"
        % sum(item["path"] in DATA_UPDATE_FILES for item in files)
    )
    print("PAYLOAD_BYTES=%d" % sum(item["size"] for item in files))
    print("CHANGED_FILES=%d" % len(changed))
    print("CHANGED_BYTES=%d" % sum(item["size"] for item in changed))
    print("REMOVED_FILES=%d" % len(removed))
    print("MANIFEST_BYTES=%d" % manifest_path.stat().st_size)
    for item in changed:
        print("CHANGED=%s:%d" % (item["path"], item["size"]))
    for path in removed:
        print("REMOVED=%s" % path)


if __name__ == "__main__":
    main()
