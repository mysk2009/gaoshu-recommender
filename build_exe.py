# -*- coding: utf-8 -*-
"""一键把项目打成免安装离线版 exe（onedir + zip）。

用法：build\\venv\\Scripts\\python.exe build_exe.py
产物：dist\\大学数学学科题目推荐系统-离线版\\ 与 dist\\大学数学学科题目推荐系统-离线版.zip
"""
import hashlib
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import time
import zipfile

ROOT = os.path.dirname(os.path.abspath(__file__))
NAME = "GaoshuTiku"
EXE_NAME = "大学数学学科题目推荐系统.exe"
OFFICIAL_BEFORE = "2026-11-15"  # 这之后入库的题属于使用者导入，不算官方批次
OUT_DIR = os.path.join(ROOT, "dist", "大学数学学科题目推荐系统-离线版")
ZIP_PATH = os.path.join(ROOT, "dist", "大学数学学科题目推荐系统-离线版.zip")
ADMIN_TOKEN_FILE = "admin_token.txt"
TEACHER_TOKEN_FILE = "teacher_admin_token.txt"
FORBIDDEN_TOKEN_FILES = (TEACHER_TOKEN_FILE,)
EXTERNAL_APP_FILES = ("runtime/app/__init__.py", "runtime/app/main.py", "runtime/app/routes_update.py")
UPDATE_CONFIG = {
    "manifest_url": "https://gaoshu-update.onrender.com/latest.json",
    "auto_check": True,
    "auto_apply": True,
    "auto_restart": False,
}
UPDATE_CONFIG_EXAMPLE = {
    "_comment": "示例配置，可按实际部署环境修改 manifest_url 和自动更新选项。",
    **UPDATE_CONFIG,
}

README = """大学数学学科题目推荐系统 · 离线版

怎么用
1. 把整个文件夹解压到任意位置（桌面、D 盘都行，别放 C:\\Program Files）。
2. 双击「大学数学学科题目推荐系统.exe」。会弹一个黑窗口，几秒后自动打开浏览器。
3. 用完关掉黑窗口就停了（不是卸载，数据还在）。

数据存在哪
  这个文件夹里的 data\\ 目录：题库、账号、作答记录都在里面。
  想连进度一起搬走，把整个文件夹拷过去就行。

管理员口令
  安装包已内置发布者指定的管理员口令，首次运行不会随机生成。
  口令文件固定放在 %LOCALAPPDATA%\\GaoshuTiku\\data\\admin_token.txt。
  修改口令后，同一台电脑上的所有端口和副本共用这一把。

换题库
  运营页 → 拖入 CSV / Excel / TXT，列名认中文别名（题干、答案、知识点、难度…）。

系统要求
  Windows 10 / 11，64 位。不需要装 Python，不需要联网。
"""


def run(cmd, **kw):
    print(">", " ".join(cmd) if isinstance(cmd, list) else cmd)
    subprocess.check_call(cmd, cwd=ROOT, **kw)


def question_count(db_path):
    with sqlite3.connect(db_path) as conn:
        return conn.execute("SELECT COUNT(*) FROM questions").fetchone()[0]


def _remove_forbidden_package_files(*roots):
    removed = []
    for root in roots:
        for relative in ("data", "_internal/data"):
            for name in FORBIDDEN_TOKEN_FILES:
                path = os.path.join(root, *relative.split("/"), name)
                if os.path.isfile(path):
                    os.remove(path)
                    removed.append(os.path.relpath(path, ROOT))
    for path in removed:
        print("TOKEN_REMOVED=%s" % path.replace(os.sep, "/"))
    return removed


def _copy_repo_admin_token(destination_dir):
    """Copy the release administrator token byte-for-byte; never generate one."""
    source = os.path.join(ROOT, "data", ADMIN_TOKEN_FILE)
    if not os.path.isfile(source):
        raise SystemExit("缺少管理员口令源文件：%s" % source)
    with open(source, "rb") as handle:
        expected = handle.read()
    if not expected.strip():
        raise SystemExit("管理员口令源文件为空：%s" % source)
    os.makedirs(destination_dir, exist_ok=True)
    destination = os.path.join(destination_dir, ADMIN_TOKEN_FILE)
    shutil.copy2(source, destination)
    print("ADMIN_TOKEN_COPIED=%s" % os.path.abspath(destination).replace(os.sep, "/"))
    return expected


def _assert_zip_has_no_tokens(zip_path):
    bad = []
    with zipfile.ZipFile(zip_path) as archive:
        for name in archive.namelist():
            parts = name.replace("\\", "/").split("/")
            if len(parts) >= 2 and parts[-2] == "data" and parts[-1] in FORBIDDEN_TOKEN_FILES:
                bad.append(name)
    if bad:
        raise SystemExit("打包产物含口令文件：%s" % ", ".join(bad))
    return bad


def _assert_zip_admin_token(zip_path, expected):
    suffix = "_internal/data/" + ADMIN_TOKEN_FILE
    with zipfile.ZipFile(zip_path) as archive:
        matches = [
            name for name in archive.namelist()
            if name.replace("\\", "/").endswith(suffix)
        ]
        if len(matches) != 1:
            raise SystemExit(
                "离线包中的管理员口令文件数量异常：期望 1，实际 %d" % len(matches)
            )
        actual = archive.read(matches[0])
    if actual != expected:
        raise SystemExit("离线包中的管理员口令与原文件不一致")
    print("PACKAGED_ADMIN_TOKEN=ok")


def _assert_external_runtime(exe_path, built_dir):
    """Verify business modules moved out of the executable and into runtime/."""
    viewer = os.path.join(os.path.dirname(sys.executable), "pyi-archive_viewer.exe")
    if not os.path.isfile(viewer):
        viewer = shutil.which("pyi-archive_viewer")
    if not viewer:
        raise SystemExit("缺少 pyi-archive_viewer，无法自检打包模块")
    completed = subprocess.run(
        [viewer, "-r", "-b", exe_path],
        cwd=ROOT,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if completed.returncode != 0:
        raise SystemExit("exe 模块自检失败：%s" % completed.stderr.strip())
    names = {line.strip() for line in completed.stdout.splitlines()}
    leaked = sorted(name for name in names if name == "app" or name.startswith("app."))
    if leaked:
        raise SystemExit("业务模块仍被打进 exe：%s" % ", ".join(leaked[:20]))
    missing = [
        relative for relative in EXTERNAL_APP_FILES
        if not os.path.isfile(os.path.join(built_dir, *relative.split("/")))
    ]
    if missing:
        raise SystemExit("外置 app 文件缺失：%s" % ", ".join(missing))
    print("EXTERNAL_APP_RUNTIME=ok（%d files checked）" % len(EXTERNAL_APP_FILES))
    return leaked


def write_update_config(build_dir):
    """Write the fixed updater config into the build root and log its source."""
    os.makedirs(build_dir, exist_ok=True)
    config_path = os.path.join(build_dir, "update_config.json")
    example_path = os.path.join(build_dir, "update_config.example.json")
    for path, payload in (
        (config_path, UPDATE_CONFIG),
        (example_path, UPDATE_CONFIG_EXAMPLE),
    ):
        with open(path, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
    print(
        "[update] update_config.json written: %s"
        % UPDATE_CONFIG["manifest_url"]
    )
    return config_path, example_path


def main():
    py = sys.executable
    started = time.time()
    built = os.path.join(ROOT, "dist", NAME)

    # 打包前清掉上次遗留的产物，口令文件绝不进入离线包。
    _remove_forbidden_package_files(built, OUT_DIR)

    # 正常构建会备份桌面真实库；自测或不需要时可用环境变量显式跳过。
    if os.environ.get("GS_SKIP_DB_BACKUP") == "1":
        print("BACKUP_DB=skipped（GS_SKIP_DB_BACKUP=1）")
    else:
        backup = subprocess.run(
            [py, os.path.join(ROOT, "scripts", "backup_db.py"), "--quiet"],
            cwd=ROOT, check=False,
        )
        if backup.returncode != 0:
            print("BACKUP_DB=FAILED（真实库备份没做成，打包继续，换包前请手动跑 scripts/backup_db.py）")
        else:
            print("BACKUP_DB=ok")
    frontend = subprocess.run(
        ["npm.cmd", "run", "build"], cwd=os.path.join(ROOT, "web"), check=False
    )
    if frontend.returncode:
        print("FRONTEND_BUILD_FAILED", file=sys.stderr)
        raise SystemExit(1)
    run([
        py,
        os.path.join(ROOT, "tools", "write_qbank_version.py"),
        "--version",
        os.environ.get("GAOSHU_QBANK_VERSION", "20261204"),
    ])
    # 打包前重新生成指纹，避免指纹和要打进包的库不一致。
    # 必须带 --before：不带的话会把使用者后来自己导入/恢复的题也算成"出厂就有"，
    # 老师发布时这些题就会被判成"没改动"而漏发。
    official_script = os.path.join(ROOT, "tools", "make_official_hashes.py")
    if os.environ.get("GS_SKIP_OFFICIAL_HASHES") == "1":
        print("OFFICIAL_HASHES=skipped（GS_SKIP_OFFICIAL_HASHES=1）")
    elif os.path.isfile(official_script):
        run([py, official_script, "--before", OFFICIAL_BEFORE])

    # The spec is the source of truth.  Using it directly prevents PyInstaller
    # from regenerating and overwriting the project's packaging configuration.
    run([py, "-m", "PyInstaller", "--noconfirm", "--clean", os.path.join(ROOT, "GaoshuTiku.spec")])

    # PyInstaller places non-binary data under _internal.  Move the business
    # package one level up so it is obviously replaceable and update paths stay
    # stable across future onedir builds.
    internal_runtime = os.path.join(built, "_internal", "runtime")
    internal_app = os.path.join(internal_runtime, "app")
    external_runtime = os.path.join(built, "runtime")
    external_app = os.path.join(external_runtime, "app")
    if not os.path.isdir(internal_app):
        raise SystemExit("PyInstaller 未生成外置业务包：%s" % internal_app)
    if os.path.isdir(external_app):
        shutil.rmtree(external_app)
    os.makedirs(external_runtime, exist_ok=True)
    shutil.move(internal_app, external_app)
    # 更新器本体同样挪到外部 runtime，让它能被远程更新替换
    internal_updater = os.path.join(internal_runtime, "remote_update.py")
    if os.path.isfile(internal_updater):
        shutil.move(internal_updater, os.path.join(external_runtime, "remote_update.py"))
    try:
        os.rmdir(internal_runtime)
    except OSError:
        pass

    # 兜底：PyInstaller 的 --add-data 在部分环境会静默失效（只收 web/dist 不收 data/*），
    # 这里显式把数据文件补进 _internal/data，避免后面的题库校验因缺库而失败。
    internal_data = os.path.join(built, "_internal", "data")
    os.makedirs(internal_data, exist_ok=True)
    for _name in (
        "questions.db",
        "questions.csv",
        "knowledge_points.json",
        "qbank_official.json",
        "qbank_version.json",
    ):
        _src = os.path.join(ROOT, "data", _name)
        if os.path.isfile(_src):
            shutil.copy2(_src, os.path.join(internal_data, _name))
    images_src = os.path.join(ROOT, "data", "images")
    if os.path.isdir(images_src):
        shutil.copytree(
            images_src,
            os.path.join(internal_data, "images"),
            dirs_exist_ok=True,
        )
    admin_token_bytes = _copy_repo_admin_token(internal_data)
    _remove_forbidden_package_files(built)

    built_exe_src = os.path.join(built, NAME + ".exe")
    built_exe_dst = os.path.join(built, EXE_NAME)
    if os.path.exists(built_exe_src):
        os.replace(built_exe_src, built_exe_dst)
    if not os.path.isfile(built_exe_dst):
        raise SystemExit("未找到打包后的可执行文件：%s" % built_exe_dst)
    # 安装器会把 dist/GaoshuTiku 整目录装到安装根目录；配置必须在这里，
    # 且在复制到离线版目录之前写，保证两种产物都带同一份固定配置。
    write_update_config(built)
    if os.path.isdir(OUT_DIR):
        shutil.rmtree(OUT_DIR)
    shutil.copytree(built, OUT_DIR)
    update_version = os.environ.get("GAOSHU_UPDATE_VERSION", "2.0")
    run([
        py,
        os.path.join(ROOT, "tools", "build_update_manifest.py"),
        "--root", OUT_DIR,
        "--version", update_version,
    ])
    bundled_db = os.path.join(built, "_internal", "data", "questions.db")
    packaged_db = os.path.join(OUT_DIR, "data", "questions.db")
    os.makedirs(os.path.dirname(packaged_db), exist_ok=True)
    shutil.copy2(bundled_db, packaged_db)
    for _name in ("knowledge_points.json", "qbank_version.json"):
        _src = os.path.join(ROOT, "data", _name)
        if os.path.isfile(_src):
            shutil.copy2(_src, os.path.join(OUT_DIR, "data", _name))
    # 官方题库指纹要放在 exe 同级 data 目录——运行时就是从这里读的。
    # 少了它，老师发布时会退回"整份题库全推"，白推 347 道。
    official_src = os.path.join(ROOT, "data", "qbank_official.json")
    official_dst = os.path.join(OUT_DIR, "data", "qbank_official.json")
    if os.path.isfile(official_src):
        shutil.copy2(official_src, official_dst)
    else:
        print(
            "WARN: 缺少 data/qbank_official.json，发布时会退回全量推送",
            file=sys.stderr,
        )
    source_count = question_count(os.path.join(ROOT, "data", "questions.db"))
    packaged_count = question_count(packaged_db)
    if packaged_count != source_count:
        print(
            "题库校验失败：打包库 %d != 源库 %d" % (packaged_count, source_count),
            file=sys.stderr,
        )
        raise SystemExit(1)
    # 离线版把配图放在 exe 同级 data/images；安装版另从
    # _internal/data/images 首次启动时复制到用户可写数据目录。
    images_out = os.path.join(OUT_DIR, "data", "images")
    os.makedirs(images_out, exist_ok=True)
    if os.path.isdir(images_src):
        for name in os.listdir(images_src):
            src = os.path.join(images_src, name)
            if os.path.isfile(src):
                shutil.copy2(src, os.path.join(images_out, name))
    exe_dst = os.path.join(OUT_DIR, EXE_NAME)
    if not os.path.isfile(exe_dst) or os.path.getmtime(exe_dst) < started - 5:
        print("EXE_NOT_REBUILT", file=sys.stderr)
        raise SystemExit(1)
    _assert_external_runtime(exe_dst, OUT_DIR)
    with open(os.path.join(OUT_DIR, "使用说明.txt"), "w", encoding="utf-8") as f:
        f.write(README)
    _remove_forbidden_package_files(OUT_DIR)

    if os.path.exists(ZIP_PATH):
        os.remove(ZIP_PATH)
    with zipfile.ZipFile(ZIP_PATH, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for base, _dirs, files in os.walk(OUT_DIR):
            for fn in files:
                full = os.path.join(base, fn)
                rel = os.path.relpath(full, os.path.join(ROOT, "dist")).replace(os.sep, "/")
                parts = rel.split("/")
                if len(parts) >= 2 and parts[-2] == "data" and parts[-1] in FORBIDDEN_TOKEN_FILES:
                    continue
                z.write(full, rel)
    _assert_zip_admin_token(ZIP_PATH, admin_token_bytes)
    _assert_zip_has_no_tokens(ZIP_PATH)
    print("PACKAGED_TEACHER_ADMIN_TOKEN=absent")

    size = os.path.getsize(ZIP_PATH) / 1024 / 1024
    print("\n库题数 %d = %d" % (packaged_count, source_count))
    print("\n完成：%s（%.1f MB）" % (ZIP_PATH, size))
    print("文件夹：%s" % OUT_DIR)
    print("FRONTEND_BUILD=ok")
    print("EXE_PATH=%s" % exe_dst)
    print("EXE_MTIME=%s" % time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(os.path.getmtime(exe_dst))))
    with open(exe_dst, "rb") as f:
        print("EXE_MD5=%s" % hashlib.md5(f.read()).hexdigest())


if __name__ == "__main__":
    main()
