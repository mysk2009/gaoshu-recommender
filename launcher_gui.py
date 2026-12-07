# -*- coding: utf-8 -*-
"""桌面版启动入口。

跟 launcher.py 的区别：这个不开命令行窗口、不调浏览器，直接起一个原生窗口
（Windows 用系统自带的 WebView2），关掉窗口程序就结束。

对外表现就是普通的桌面软件：双击、出窗口、没有黑窗口、没有地址栏。
"""
import importlib
import json
import logging
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

FROZEN = bool(getattr(sys, "frozen", False))
INSTALL_ROOT = (
    os.path.dirname(os.path.abspath(sys.executable))
    if FROZEN
    else os.path.dirname(os.path.abspath(__file__))
)
if INSTALL_ROOT not in sys.path:
    sys.path.insert(0, INSTALL_ROOT)

# 外部 runtime 先入 sys.path，并优先从磁盘加载更新器本体：
# 这样更新器自己能被打包进 runtime/ 并被远程更新替换（exe 内那份只作兜底）。
_FROZEN = bool(getattr(sys, "frozen", False))
_RUNTIME_DIR_PRE = ""
if _FROZEN:
    _RUNTIME_DIR_PRE = os.path.join(INSTALL_ROOT, "runtime")
    if not os.path.isdir(_RUNTIME_DIR_PRE):
        _RUNTIME_DIR_PRE = os.path.join(INSTALL_ROOT, "_internal", "runtime")
    if os.path.isdir(_RUNTIME_DIR_PRE) and _RUNTIME_DIR_PRE not in sys.path:
        sys.path.insert(0, _RUNTIME_DIR_PRE)

_updater_ext = os.path.join(_RUNTIME_DIR_PRE, "remote_update.py")
if _RUNTIME_DIR_PRE and os.path.isfile(_updater_ext):
    import importlib.util as _ilu

    _spec = _ilu.spec_from_file_location("remote_update", _updater_ext)
    remote_update = _ilu.module_from_spec(_spec)
    sys.modules["remote_update"] = remote_update
    _spec.loader.exec_module(remote_update)
else:
    import remote_update  # noqa: E402

remote_update.configure(INSTALL_ROOT)
if sys.platform == "darwin":
    remote_update.ensure_macos_runtime()
    RUNTIME_DIR = remote_update.runtime_root()
elif _FROZEN:
    RUNTIME_DIR = os.path.join(INSTALL_ROOT, "runtime")
    if not os.path.isdir(RUNTIME_DIR):
        RUNTIME_DIR = os.path.join(INSTALL_ROOT, "_internal", "runtime")
else:
    # 源码模式（python launcher_gui.py / 启动高数题库.bat）：业务代码就在 INSTALL_ROOT\app
    RUNTIME_DIR = INSTALL_ROOT
if RUNTIME_DIR and os.path.isdir(RUNTIME_DIR) and RUNTIME_DIR not in sys.path:
    sys.path.insert(0, RUNTIME_DIR)
remote_update.configure(INSTALL_ROOT, runtime_dir=RUNTIME_DIR)

APP_PORT = 18345
APP_TITLE = "大学数学学科题目推荐系统"


def _load_runtime_module(suffix):
    """Import external business code without a static PyInstaller edge."""
    return importlib.import_module("app" + "." + suffix)


def _state_dir():
    if sys.platform == "darwin":
        d = remote_update.user_data_root()
        os.makedirs(d, exist_ok=True)
        return d
    base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
    d = os.path.join(base, "GaoshuTiku")
    os.makedirs(d, exist_ok=True)
    return d


def _state_file(name):
    return os.path.join(_state_dir(), name)


def _write_port_file(port):
    path = _state_file("port.txt")
    temp = path + ".tmp"
    with open(temp, "w", encoding="utf-8") as handle:
        handle.write(str(port))
    os.replace(temp, path)


def _patch_streams():
    """--windowed 打包后 sys.stdout / sys.stderr 是 None。

    pywebview 和 pythonnet 内部会往 stdout 写东西，一写就 AttributeError 直接崩，
    而且窗口模式下看不到任何报错。这里把它们接到文件上。
    """
    if sys.stdout is not None and sys.stderr is not None:
        return
    path = os.path.join(_state_dir(), "console.log")
    f = open(path, "a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = f
    if sys.stderr is None:
        sys.stderr = f


def _setup_logging():
    """无控制台模式下 stdout 是 None，所有输出只能进文件。"""
    logging.basicConfig(
        filename=os.path.join(_state_dir(), "app.log"),
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(message)s",
        encoding="utf-8",
    )


def _port_in_use(port):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.3)
    try:
        s.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def _health_payload(port):
    """Return (payload, error). Only the local app's own health shape is accepted."""
    try:
        with urllib.request.urlopen(
            "http://127.0.0.1:%d/health" % port,
            timeout=1.2,
        ) as response:
            raw = response.read(4096).decode("utf-8", "replace")
            data = json.loads(raw)
    except urllib.error.HTTPError as exc:
        return None, "HTTP %s" % exc.code
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        return None, str(exc)
    except (ValueError, UnicodeError) as exc:
        return None, "健康检查不是有效 JSON：%s" % exc
    if (
        isinstance(data, dict)
        and data.get("ok") is True
        and "questions" in data
    ):
        return data, ""
    return None, "健康检查返回的不是本项目"


def _probe_service(port, wait_seconds=8.0):
    """Classify a fixed port without ever falling back to a different port."""
    if not _port_in_use(port):
        return "free", ""
    deadline = time.monotonic() + wait_seconds
    last_error = ""
    while True:
        data, error = _health_payload(port)
        if data is not None:
            return "owned", ""
        last_error = error or last_error
        # An HTTP response or a non-app payload is clearly a foreign service.
        if error.startswith("HTTP ") or error == "健康检查返回的不是本项目":
            return "foreign", error
        if time.monotonic() >= deadline:
            return "foreign", last_error or "端口有监听但没有健康检查响应"
        time.sleep(0.3)


def _show_message(title, text, error=False):
    if sys.platform == "darwin":
        try:
            script = (
                'display dialog %s with title %s buttons {"OK"} '
                'default button "OK" with icon %s'
            )
            icon = "stop" if error else "note"
            subprocess.run(
                [
                    "osascript",
                    "-e",
                    script
                    % (
                        json.dumps(str(text), ensure_ascii=False),
                        json.dumps(str(title), ensure_ascii=False),
                        icon,
                    ),
                ],
                check=False,
            )
            return
        except Exception:
            logging.getLogger("launcher").exception("show message box failed")
        print("%s\n%s" % (title, text), file=sys.stderr)
        return
    flags = 0x10 if error else 0x40
    try:
        import ctypes
        ctypes.windll.user32.MessageBoxW(None, text, title, flags)
        return
    except Exception:
        logging.getLogger("launcher").exception("show message box failed")
    print("%s\n%s" % (title, text), file=sys.stderr)


def _show_port_conflict(port, detail):
    reason = detail or "没有健康检查响应"
    _show_message(
        APP_TITLE,
        (
            "端口 %d 被其它程序占用了（可能是另一个 Web 服务，"
            "检测结果：%s）。\n\n"
            "请关闭占用该端口的程序后重试。程序不会自动换端口。"
        ) % (port, reason),
        error=True,
    )


def _serve(port):
    class LocalServer:
        def __init__(self):
            import uvicorn

            app = _load_runtime_module("main").app

            self.server = uvicorn.Server(
                uvicorn.Config(
                    app,
                    host="127.0.0.1",
                    port=port,
                    log_level="warning",
                    access_log=False,
                )
            )
            self.thread = threading.Thread(
                target=self.server.run,
                name="gaoshu-uvicorn",
                daemon=True,
            )

        def start(self):
            self.thread.start()

        def stop(self):
            self.server.should_exit = True
            self.thread.join(timeout=5)
            if self.thread.is_alive():
                self.server.force_exit = True
                self.thread.join(timeout=2)
            return not self.thread.is_alive()

    return LocalServer()


def _wait_ready(port, timeout=25.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        data, _error = _health_payload(port)
        if data is not None:
            return True
        time.sleep(0.2)
    return False


def _work_area():
    """可用工作区（不含任务栏），单位与窗口坐标一致。

    这台机器是 2560x1600、显示缩放 200%，程序没有声明 DPI 感知时读到的就是
    1280x800 这一档，正好也是 pywebview 用的坐标系。所以这里不能再调
    SetProcessDpiAwareness——一调单位就变成物理像素，和窗口坐标对不上。
    """
    if sys.platform == "darwin":
        try:
            from AppKit import NSScreen

            frame = NSScreen.mainScreen().visibleFrame()
            return (
                int(frame.origin.x),
                int(frame.origin.y),
                int(frame.size.width),
                int(frame.size.height),
            )
        except Exception:
            return 0, 0, 1440, 900
    import ctypes
    import ctypes.wintypes as wt

    user32 = ctypes.windll.user32
    r = wt.RECT()
    try:
        if user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0):  # SPI_GETWORKAREA
            w, h = r.right - r.left, r.bottom - r.top
            if w > 200 and h > 200:
                return r.left, r.top, w, h
    except Exception:
        pass
    return 0, 0, user32.GetSystemMetrics(0), user32.GetSystemMetrics(1)


def _window_box(prefer_w=1320, prefer_h=880, margin=40):
    """算出窗口尺寸和位置：优先用偏好尺寸，装不下就按可用区收，然后居中。

    写死 1320x880 在 200% 缩放的机器上会比可用区（1280x752）还大，居中算出来
    是负坐标，窗口就被推出去一截——这就是“歪”的来源。
    """
    left, top, aw, ah = _work_area()
    w = min(prefer_w, max(800, aw - margin * 2))
    h = min(prefer_h, max(560, ah - margin * 2))
    x = left + max(0, (aw - w) // 2)
    y = top + max(0, (ah - h) // 2)
    return w, h, x, y


def _open_window(port, log, reused=False):
    import webview

    w, h, x, y = _window_box()
    log.info("window box: %sx%s at (%s,%s)", w, h, x, y)

    win = webview.create_window(
        APP_TITLE,
        "http://127.0.0.1:%d/home" % port,
        width=w,
        height=h,
        x=x,
        y=y,
        min_size=(min(1024, w), min(700, h)),
        background_color="#F5F7FD",
    )

    def _ensure_shown(w_):
        """兜底：窗口若还是落在可见区外，按算好的位置强制挪回来再显示。"""
        try:
            time.sleep(0.8)
            try:
                cx, cy = w_.x, w_.y
            except Exception:
                cx, cy = x, y
            left, top, aw, ah = _work_area()
            off = (
                cx < left - 200
                or cy < top - 200
                or cx > left + aw - 100
                or cy > top + ah - 100
            )
            if off:
                w_.move(x, y)
                log.info("window was off-screen (%s,%s), moved to (%s,%s)", cx, cy, x, y)
            w_.show()
            log.info("window shown at (%s,%s) size %sx%s", w_.x, w_.y, w, h)
        except Exception:
            log.exception("show window failed")

    # pywebview 默认 private_mode=True，会把 WebView2 配置放进临时目录并在退出时删除，
    # localStorage 也就跟着丢了。固定 origin 之外还必须固定并保留浏览器存储目录。
    storage_path = os.path.join(_state_dir(), "webview")
    os.makedirs(storage_path, exist_ok=True)
    stop_monitor = threading.Event()

    def _watch_update_restart():
        while not stop_monitor.is_set():
            if remote_update.wait_for_restart(0.25):
                log.info("update installed; closing window for restart")
                try:
                    win.destroy()
                except Exception:
                    log.exception("failed to close window for update restart")
                return

    threading.Thread(
        target=_watch_update_restart,
        name="gaoshu-update-window",
        daemon=True,
    ).start()
    if not reused:
        remote_update.start_auto_check()
    webview.start(
        _ensure_shown,
        win,
        private_mode=False,
        storage_path=storage_path,
    )
    stop_monitor.set()
    log.info("window closed, %s", "existing server left running" if reused else "exiting")
    return remote_update.restart_requested()


def _restart_self(log):
    log.info("restarting application executable")
    remote_update.clear_restart_request()
    env = os.environ.copy()
    env.pop("GAOSHU_UPDATE_SUPPRESS_RESTART", None)
    subprocess.Popen(
        [sys.executable] + list(sys.argv),
        cwd=INSTALL_ROOT,
        env=env,
        close_fds=True,
    )


def main():
    _patch_streams()
    _setup_logging()
    log = logging.getLogger("launcher")

    recovery = remote_update.recover_pending_update()
    if recovery.get("recovered"):
        log.warning("update recovery result: %s", recovery)

    paths = _load_runtime_module("paths")
    paths.ensure_runtime_files()

    state, detail = _probe_service(APP_PORT)
    if state == "owned":
        log.info("reusing existing instance on fixed port %s", APP_PORT)
        _write_port_file(APP_PORT)
        _open_window(APP_PORT, log, reused=True)
        return
    if state == "foreign":
        log.error("fixed port %s is occupied by another program: %s", APP_PORT, detail)
        _show_port_conflict(APP_PORT, detail)
        return

    log.info("starting server on fixed port 127.0.0.1:%s", APP_PORT)
    server = None
    restart_requested = False
    startup_failed = False
    try:
        server = _serve(APP_PORT)
        server.start()
        if not _wait_ready(APP_PORT):
            startup_failed = True
            raise RuntimeError("server did not become ready in time")
            log.error("server did not become ready in time on port %s", APP_PORT)
            _show_message(
                APP_TITLE,
                "启动失败：服务没能正常起来。\n\n日志在：%s" % _state_file("app.log"),
                error=True,
            )
            return

        _write_port_file(APP_PORT)
        remote_update.mark_install_healthy()
        log.info("server ready on fixed port %s, opening window", APP_PORT)
        restart_requested = _open_window(APP_PORT, log)
    except Exception:
        startup_failed = True
        log.exception("application startup failed")
    finally:
        if server is not None:
            stopped = server.stop()
            if stopped:
                log.info("local server stopped")
            else:
                log.error("local server did not stop cleanly")

    if restart_requested:
        _restart_self(log)
        return
    if startup_failed:
        if remote_update.rollback_installed_update():
            _show_message(APP_TITLE, "新版本未能正常启动，已自动回滚。")
            _restart_self(log)
            return
        _show_message(
            APP_TITLE,
            "启动失败：服务没能正常起来。\n\n日志：%s" % _state_file("app.log"),
            error=True,
        )


if __name__ == "__main__":
    try:
        main()
    except Exception:
        logging.exception("launcher crashed")
        raise
