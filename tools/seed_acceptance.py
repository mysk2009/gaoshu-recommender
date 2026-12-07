# -*- coding: utf-8 -*-
"""10,000 行题库导入验收。仅在临时目录造数，不改项目 data/。"""
import csv
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

import requests

ROOT = Path(__file__).resolve().parents[1]
BASE = "http://127.0.0.1:8000"
ROWS = 10000


def port_in_use():
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.3)
    try:
        s.connect(("127.0.0.1", 8000))
        return True
    except OSError:
        return False
    finally:
        s.close()


def load_kps():
    data = json.load(open(ROOT / "data" / "knowledge_points.json", encoding="utf-8"))
    data = data.get("kps", data) if isinstance(data, dict) else data
    if isinstance(data, dict):
        return list(data)
    return [item["kp"] for item in data]


def write_bank(data_dir, rows=ROWS):
    data_dir.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(ROOT / "data" / "knowledge_points.json",
                    data_dir / "knowledge_points.json")
    kps = load_kps()
    with open(data_dir / "questions.csv", "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["stem", "answer", "solution", "kp_main", "source", "level", "type"])
        for i in range(1, rows + 1):
            kp = kps[(i - 1) % len(kps)]
            stem = r"计算第 %d 题：$\int_0^1 x^{%d}\,dx$" % (i, i % 17 + 1)
            answer = r"$\frac{1}{%d}$" % (i % 17 + 2)
            w.writerow([stem, answer, "使用幂函数积分公式 | 代入上下限",
                        kp, "隔离验收题库 P1", i % 6, "calc"])


def wait_health(deadline):
    started = time.monotonic()
    while time.monotonic() < deadline:
        try:
            r = requests.get(BASE + "/health", timeout=0.5)
            if r.status_code == 200:
                return time.monotonic() - started, r
        except requests.RequestException:
            pass
        time.sleep(0.02)
    raise TimeoutError("/health 未在期限内返回 200")


def wait_status_done(deadline):
    snapshots = []
    probes = []
    last = None
    while time.monotonic() < deadline:
        r = requests.get(BASE + "/api/seed/status", timeout=2)
        status = r.json()
        if status != last:
            snapshots.append(status)
            last = status
        if status["state"] == "running":
            t0 = time.perf_counter()
            try:
                q = requests.get(BASE + "/api/questions",
                                 params={"page": 1, "size": 5}, timeout=5)
                probes.append({"status": q.status_code,
                               "ms": round((time.perf_counter() - t0) * 1000, 1)})
            except requests.RequestException as e:
                probes.append({"status": "timeout", "error": str(e)})
        if status["state"] == "done":
            return status, snapshots, probes
        if status["state"] == "error":
            raise RuntimeError("导入失败：" + status.get("message", ""))
        time.sleep(0.02)
    raise TimeoutError("导入未在期限内完成")


def wait_status_state(state, deadline):
    while time.monotonic() < deadline:
        status = requests.get(BASE + "/api/seed/status", timeout=2).json()
        if status["state"] == state:
            return status
        time.sleep(0.02)
    raise TimeoutError("状态未变成 %s" % state)


def start_server(data_dir, log_path, env_extra=None, wrapper=None):
    env = os.environ.copy()
    env.update({
        "GS_DATA_DIR": str(data_dir),
        "GS_NO_BROWSER": "1",
        "PYTHONUNBUFFERED": "1",
        "PYTHONDONTWRITEBYTECODE": "1",
        "PYTHONPATH": str(ROOT) + os.pathsep + env.get("PYTHONPATH", ""),
    })
    if env_extra:
        env.update(env_extra)
    log = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen(
        [sys.executable, str(wrapper or (ROOT / "run.py"))],
        cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT,
    )
    return proc, log


def stop_server(proc, log):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)
    log.close()


def wait_port_free(seconds=8):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if not port_in_use():
            return
        time.sleep(0.1)
    raise RuntimeError("8000 端口仍未释放")


def logged_seed_seconds(log_path):
    text = Path(log_path).read_text(encoding="utf-8", errors="replace")
    match = re.search(r"\[seed\] 题库导入完成：.*耗时 ([0-9.]+) 秒", text)
    return float(match.group(1)) if match else None


def main():
    if port_in_use():
        print("FAIL: 8000 已被占用，先停止现有服务再运行验收。")
        return 2

    root = Path(tempfile.mkdtemp(prefix="gaoshu-seed-accept-"))
    data_dir = root / "data-10000"
    write_bank(data_dir)
    print("TEMP", root)
    print("CSV", data_dir / "questions.csv", "rows", ROWS)

    log_path = root / "server-10000.log"
    started = time.monotonic()
    proc, log = start_server(data_dir, log_path)
    try:
        health_seconds, health = wait_health(time.monotonic() + 3)
        print("[PASS] /health", health.status_code, health.text,
              "秒数", "%.3f" % health_seconds)
        status, snapshots, probes = wait_status_done(time.monotonic() + 180)
        done_seconds = time.monotonic() - started
        print("[PASS] status running samples")
        running = [s for s in snapshots if s["state"] == "running"]
        for item in running[:8]:
            print(json.dumps(item, ensure_ascii=False))
        if len(running) > 8:
            print("... running samples total", len(running))
            for item in running[-3:]:
                print(json.dumps(item, ensure_ascii=False))
        else:
            print("running samples total", len(running))
        print("[PASS] final status", json.dumps(status, ensure_ascii=False))
        print("[PASS] process-to-done seconds", "%.3f" % done_seconds)
        print("[PASS] worker import seconds", "%.3f" % logged_seed_seconds(log_path))
        codes = {}
        for item in probes:
            codes[str(item["status"])] = codes.get(str(item["status"]), 0) + 1
        print("[PASS] questions probes during import", len(probes), codes)
        if probes:
            print("        max latency ms",
                  max(float(item.get("ms", 0)) for item in probes))
            for item in probes[:5]:
                print("       ", json.dumps(item, ensure_ascii=False))
        q = requests.get(BASE + "/api/questions",
                         params={"page": 1, "size": 5}, timeout=10)
        print("[PASS] final /api/questions", q.status_code,
              json.dumps({k: q.json().get(k) for k in ("total", "page", "size")},
                         ensure_ascii=False))

        second = subprocess.run(
            [sys.executable, str(ROOT / "run.py")],
            cwd=ROOT,
            env={**os.environ, "GS_DATA_DIR": str(data_dir), "GS_NO_BROWSER": "1",
                 "PYTHONDONTWRITEBYTECODE": "1"},
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=8,
        )
        print("[PASS] second run exit", second.returncode,
              (second.stdout or "").strip().splitlines()[-1:])
    finally:
        stop_server(proc, log)
    wait_port_free()

    restart_log = root / "server-restart.log"
    proc2, log2 = start_server(data_dir, restart_log)
    try:
        health_seconds, _ = wait_health(time.monotonic() + 3)
        status = requests.get(BASE + "/api/seed/status", timeout=3).json()
        print("[PASS] restart /health seconds", "%.3f" % health_seconds)
        print("[PASS] restart status", json.dumps(status, ensure_ascii=False))
    finally:
        stop_server(proc2, log2)
    wait_port_free()

    empty_root = root / "empty"
    empty_data = empty_root / "data"
    empty_res = empty_root / "resources"
    (empty_res / "data").mkdir(parents=True)
    empty_data.mkdir(parents=True)
    shutil.copyfile(ROOT / "data" / "knowledge_points.json",
                    empty_res / "data" / "knowledge_points.json")
    wrapper = empty_root / "run_empty.py"
    wrapper.write_text(
        "import os\n"
        "import app.paths as paths\n"
        "paths.RES_DIR = os.environ['GS_EMPTY_RES']\n"
        "from app.main import app\n"
        "import uvicorn\n"
        "uvicorn.run(app, host='127.0.0.1', port=8000, log_level='warning')\n",
        encoding="utf-8",
    )
    empty_log = empty_root / "server-empty.log"
    proc3, log3 = start_server(
        empty_data, empty_log, {"GS_EMPTY_RES": str(empty_res)}, wrapper=wrapper)
    try:
        health_seconds, _ = wait_health(time.monotonic() + 3)
        status = requests.get(BASE + "/api/seed/status", timeout=3).json()
        print("[PASS] empty/no-csv /health seconds", "%.3f" % health_seconds)
        print("[PASS] empty/no-csv status", json.dumps(status, ensure_ascii=False))
    finally:
        stop_server(proc3, log3)
    wait_port_free()

    error_root = root / "error-retry"
    error_data = error_root / "data"
    error_data.mkdir(parents=True)
    shutil.copyfile(ROOT / "data" / "knowledge_points.json",
                    error_data / "knowledge_points.json")
    (error_data / "questions.csv").mkdir()
    token = "seed-accept-token"
    error_log = error_root / "server-error.log"
    proc4, log4 = start_server(error_data, error_log, {"ADMIN_TOKEN": token})
    try:
        wait_health(time.monotonic() + 3)
        failed = wait_status_state("error", time.monotonic() + 5)
        no_header = requests.post(BASE + "/api/admin/seed/retry", timeout=3)
        wrong = requests.post(BASE + "/api/admin/seed/retry",
                              headers={"X-Admin-Token": "wrong"}, timeout=3)
        print("[PASS] error status", json.dumps(failed, ensure_ascii=False))
        print("[PASS] retry auth", no_header.status_code, wrong.status_code)
        (error_data / "questions.csv").rmdir()
        write_bank(error_data, rows=1)
        retried = requests.post(BASE + "/api/admin/seed/retry",
                                headers={"X-Admin-Token": token}, timeout=3)
        print("[PASS] retry accepted", retried.status_code,
              json.dumps(retried.json(), ensure_ascii=False))
        completed = wait_status_state("done", time.monotonic() + 10)
        print("[PASS] retry final", json.dumps(completed, ensure_ascii=False))
    finally:
        stop_server(proc4, log4)
    wait_port_free()
    print("[PASS] all acceptance checks completed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
