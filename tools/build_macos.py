# -*- coding: utf-8 -*-
"""Build an ad-hoc signed macOS app bundle and DMG on a real macOS runner."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
BUILD = ROOT / "build"
APP_NAME = "GaoshuTiku.app"
DMG_VOLUME = "GaoshuTiku"


def run(command, **kwargs):
    printable = " ".join(str(part) for part in command)
    print(">", printable, flush=True)
    subprocess.run(command, cwd=ROOT, check=True, **kwargs)


def safe_version(value):
    text = str(value or "").strip()
    if not re.fullmatch(r"[0-9A-Za-z._-]{1,64}", text):
        raise SystemExit("invalid version: %s" % text)
    return text


def reset_build_dir(path):
    target = Path(path).resolve()
    if ROOT not in target.parents:
        raise SystemExit("refusing to clean outside repository: %s" % target)
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def make_icon():
    source = ROOT / "assets" / "app-preview.png"
    iconset = BUILD / "GaoshuTiku.iconset"
    icon = BUILD / "GaoshuTiku.icns"
    reset_build_dir(iconset)
    sizes = (16, 32, 128, 256, 512)
    for size in sizes:
        for scale in (1, 2):
            pixels = size * scale
            suffix = "" if scale == 1 else "@2x"
            target = iconset / ("icon_%dx%d%s.png" % (size, size, suffix))
            run(
                [
                    "sips",
                    "-z",
                    str(pixels),
                    str(pixels),
                    str(source),
                    "--out",
                    str(target),
                ],
                stdout=subprocess.DEVNULL,
            )
    run(["iconutil", "-c", "icns", str(iconset), "-o", str(icon)])
    return icon


def prepare_manifest(version):
    seed = BUILD / "macos-seed"
    reset_build_dir(seed)
    shutil.copytree(
        ROOT / "app",
        seed / "runtime" / "app",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
    )
    shutil.copytree(ROOT / "web" / "dist", seed / "web" / "dist")
    manifest = seed / "runtime" / "manifest.json"
    run(
        [
            sys.executable,
            str(ROOT / "tools" / "build_update_manifest.py"),
            "--root",
            str(seed),
            "--version",
            version,
        ]
    )
    return manifest


def find_app():
    candidates = sorted(DIST.rglob(APP_NAME))
    if len(candidates) != 1:
        raise SystemExit(
            "expected one %s under dist, found %d" % (APP_NAME, len(candidates))
        )
    return candidates[0]


def validate_app(app, expected_arch):
    if not app.is_dir():
        raise SystemExit("app bundle missing: %s" % app)
    executable = app / "Contents" / "MacOS" / "GaoshuTiku"
    if not executable.is_file():
        raise SystemExit("app executable missing: %s" % executable)
    actual_arch = subprocess.check_output(
        ["file", "-b", str(executable)], text=True
    ).strip()
    if expected_arch and expected_arch not in actual_arch:
        raise SystemExit(
            "architecture mismatch: expected %s, got %s"
            % (expected_arch, actual_arch)
        )

    contents = app / "Contents"
    manifests = sorted(contents.rglob("runtime/manifest.json"))
    if len(manifests) != 1:
        for bundle_dir in ("Resources", "Frameworks", "MacOS"):
            for relative in ("runtime", "runtime/manifest.json"):
                candidate = contents / bundle_dir / relative
                print(
                    "BUNDLE_PATH=%s exists=%s symlink=%s"
                    % (
                        candidate.relative_to(app),
                        candidate.exists(),
                        candidate.is_symlink(),
                    ),
                    flush=True,
                )
        workpath = BUILD / "GaoshuTiku-macos"
        for toc_name in ("Analysis-00.toc", "COLLECT-00.toc", "BUNDLE-00.toc"):
            toc = workpath / toc_name
            if not toc.is_file():
                continue
            for line in toc.read_text(encoding="utf-8", errors="replace").splitlines():
                if "manifest.json" in line:
                    print("BUNDLE_TOC_%s=%s" % (toc_name, line), flush=True)
        raise SystemExit(
            "expected one bundled runtime manifest, found %d" % len(manifests)
        )
    manifest = json.loads(manifests[0].read_text(encoding="utf-8"))
    runtime_root = manifests[0].parent
    web_roots = sorted((app / "Contents").rglob("web/dist"))
    if len(web_roots) != 1:
        raise SystemExit("expected one bundled web/dist")
    required = (
        runtime_root / "app" / "__init__.py",
        runtime_root / "app" / "main.py",
        runtime_root / "app" / "routes_update.py",
        web_roots[0] / "index.html",
    )
    missing = [str(path) for path in required if not path.is_file()]
    if missing:
        raise SystemExit("app bundle missing seeded files: %s" % ", ".join(missing))
    if int(manifest.get("file_count") or len(manifest.get("files") or [])) < 100:
        raise SystemExit("bundled manifest unexpectedly small")

    frameworks = app / "Contents" / "Frameworks"
    dependency_files = list(frameworks.rglob("*")) if frameworks.is_dir() else []
    if not any(
        path.suffix in {".dylib", ".so"} or path.name == "Python.framework"
        for path in dependency_files
        if path.exists()
    ):
        raise SystemExit("no bundled native dependencies found under Contents/Frameworks")

    run(["codesign", "--force", "--deep", "--sign", "-", str(app)])
    run(["codesign", "--verify", "--deep", "--strict", "--verbose=2", str(app)])
    return {
        "executable": executable,
        "manifest": manifest,
        "manifest_path": manifests[0],
        "web_root": web_roots[0],
        "runtime_root": runtime_root,
        "architecture": actual_arch,
    }


def create_dmg(app, version, arch):
    stage = BUILD / ("macos-dmg-%s" % arch)
    reset_build_dir(stage)
    shutil.copytree(app, stage / APP_NAME, symlinks=True)
    os.symlink("/Applications", stage / "Applications")
    dmg = DIST / ("GaoshuTiku-%s-%s.dmg" % (version, arch))
    if dmg.exists():
        dmg.unlink()
    run(
        [
            "hdiutil",
            "create",
            "-volname",
            DMG_VOLUME,
            "-srcfolder",
            str(stage),
            "-ov",
            "-format",
            "UDZO",
            str(dmg),
        ]
    )
    run(["hdiutil", "verify", str(dmg)])
    return dmg


def main():
    if sys.platform != "darwin":
        raise SystemExit("macOS DMG build must run on macOS")
    parser = argparse.ArgumentParser()
    parser.add_argument("--version", default="2.0")
    parser.add_argument("--expected-arch", choices=("arm64", "x86_64"), default="")
    args = parser.parse_args()
    version = safe_version(args.version)
    machine = platform.machine()
    if args.expected_arch and machine != args.expected_arch:
        raise SystemExit(
            "runner architecture mismatch: expected %s, got %s"
            % (args.expected_arch, machine)
        )

    manifest = prepare_manifest(version)
    icon = make_icon()
    env = os.environ.copy()
    env["GAOSHU_MAC_MANIFEST"] = str(manifest)
    env["GAOSHU_MAC_ICON"] = str(icon)
    env["GAOSHU_APP_VERSION"] = version
    run(
        [
            sys.executable,
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            str(ROOT / "GaoshuTiku-macos.spec"),
        ],
        env=env,
    )
    app = find_app()
    validation = validate_app(app, args.expected_arch)
    dmg = create_dmg(app, version, machine)
    size_mb = dmg.stat().st_size / 1024 / 1024
    print("MACOS_ARCH=%s" % machine)
    print("APP=%s" % app)
    print("APP_EXECUTABLE=%s" % validation["executable"])
    print("RUNTIME_ROOT=%s" % validation["runtime_root"])
    print("WEB_DIST_ROOT=%s" % validation["web_root"])
    print("MANIFEST=%s" % validation["manifest_path"])
    print("MANIFEST_FILES=%d" % len(validation["manifest"].get("files") or []))
    print("DMG=%s" % dmg)
    print("DMG_BYTES=%d" % dmg.stat().st_size)
    print("DMG_MB=%.2f" % size_mb)
    print("DMG_SHA256=%s" % sha256(dmg))


if __name__ == "__main__":
    main()
