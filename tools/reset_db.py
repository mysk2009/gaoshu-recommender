# -*- coding: utf-8 -*-
"""把数据库恢复成初始状态（63 道题、0 用户、无任何记录）。

用法：双击「重置数据库.bat」，或
     python tools/reset_db.py

做的事：
  1. 停掉占用 8000 端口的服务（只杀监听 8000 的那个进程树）
  2. 用 data/questions.db.initial 覆盖 data/questions.db
  3. 提示你重新启动服务（bat 会自动拉起）

不会动：代码、题库源文件 data/questions.csv、管理员口令 data/admin_token.txt
"""
import os
import shutil
import subprocess
import sys

BASE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DB = os.path.join(BASE, "data", "questions.db")
INIT = DB + ".initial"


def find_listener(port=8000):
    """返回监听该端口的 PID 列表（找不到就是空）。"""
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "Get-NetTCPConnection -LocalPort %d -State Listen | ForEach-Object { $_.OwningProcess }" % port],
            capture_output=True, text=True, timeout=20).stdout
    except Exception:
        return []
    return [x for x in out.split() if x.isdigit()]


def main():
    if not os.path.exists(INIT):
        print("找不到 %s" % INIT)
        print("这份基线文件丢了的话，直接删掉 questions.db 再启动也会从 data/questions.csv 重新导入。")
        return 1

    pids = find_listener(8000)
    if pids:
        for pid in pids:
            subprocess.run(["taskkill", "/F", "/T", "/PID", pid], capture_output=True)
        print("已停掉占用 8000 的进程：%s" % ",".join(pids))
    else:
        print("8000 端口没在监听，继续。")

    for suffix in ("", "-wal", "-shm", "-journal"):
        f = DB + suffix
        if os.path.exists(f):
            os.remove(f)
            print("删除 %s" % os.path.basename(f))

    shutil.copy2(INIT, DB)
    print("已用初始数据库覆盖：data/questions.db")
    print("现在重启服务即可（双击「启动大学数学学科题目推荐系统.bat」或运行 python run.py）。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
