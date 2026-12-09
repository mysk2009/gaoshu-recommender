from __future__ import annotations

import hashlib
import importlib.util
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import remote_update
import build_exe


BUILDER_PATH = Path(__file__).resolve().parents[1] / "tools" / "build_update_manifest.py"
BUILDER_SPEC = importlib.util.spec_from_file_location(
    "gaoshu_build_update_manifest", BUILDER_PATH
)
build_update_manifest = importlib.util.module_from_spec(BUILDER_SPEC)
BUILDER_SPEC.loader.exec_module(build_update_manifest)


def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()


def canonical_path(name):
    if name.startswith(("app/", "web/dist/")):
        return name
    return "app/" + name


def installed_target(install, relative):
    if relative.startswith("web/dist/"):
        return Path(install) / "_internal" / relative
    return Path(install) / "runtime" / relative


def write_manifest(root, version, files):
    payload = {"schema": 1, "version": version, "files": files}
    path = Path(root) / "latest.json"
    path.write_text(json.dumps(payload), encoding="utf-8")
    return payload


def prepare_runtime(install, content, version="1.0.0"):
    runtime = Path(install) / "runtime"
    (runtime / "app").mkdir(parents=True, exist_ok=True)
    items = []
    for name, data in content.items():
        relative = canonical_path(name)
        target = installed_target(install, relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        items.append(
            {
                "path": relative,
                "size": len(data),
                "sha256": sha256_bytes(data),
            }
        )
    local = {"schema": 1, "version": version, "files": items}
    (runtime / "manifest.json").write_text(json.dumps(local), encoding="utf-8")


def prepare_remote(root, version, content):
    items = []
    for name, data in content.items():
        relative = canonical_path(name)
        target = Path(root) / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        items.append(
            {
                "path": relative,
                "size": len(data),
                "sha256": sha256_bytes(data),
                "url": relative,
            }
        )
    return write_manifest(root, version, items)


class QuietHandler(SimpleHTTPRequestHandler):
    requests = []

    def do_GET(self):
        self.__class__.requests.append(self.path)
        super().do_GET()

    def log_message(self, *_args):
        pass


class RemoteUpdateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.install = self.base / "install"
        self.remote = self.base / "remote"
        self.state = self.base / "state"
        QuietHandler.requests = []
        handler = lambda *args, **kwargs: QuietHandler(  # noqa: E731
            *args, directory=str(self.remote), **kwargs
        )
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.manifest_url = "http://127.0.0.1:%d/latest.json" % self.server.server_port
        remote_update.configure(
            install_root=str(self.install),
            runtime_dir=str(self.install / "runtime"),
            state_dir=str(self.state),
        )
        remote_update._restart_requested.clear()
        self.env = mock.patch.dict(
            os.environ,
            {
                "GS_UPDATE_MANIFEST_URL": self.manifest_url,
                "GS_UPDATE_STATE_DIR": str(self.state),
                "GS_RUNTIME_ROOT": str(self.install / "runtime"),
                "GS_WEB_DIST_ROOT": str(self.install / "_internal/web/dist"),
                "GS_UPDATE_SUPPRESS_RESTART": "1",
            },
            clear=False,
        )
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.server.shutdown()
        self.server.server_close()
        self.temp.cleanup()

    def test_data_payload_allowlist_excludes_question_database(self):
        self.assertEqual(
            "app/_data_updates/update_20261209.json",
            remote_update._validate_relative_path(
                "app/_data_updates/update_20261209.json"
            ),
        )
        self.assertEqual(
            "data/update_20261209.json",
            remote_update._validate_relative_path("data/update_20261209.json"),
        )
        with self.assertRaises(remote_update.UpdateError):
            remote_update._validate_relative_path("data/questions.db")

    def wait_state(self, wanted, timeout=8):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            status = remote_update.get_status()
            if status.get("state") in wanted:
                return status
            time.sleep(0.05)
        self.fail(
            "update state did not reach %s: %s"
            % (wanted, remote_update.get_status())
        )

    def download_paths(self):
        return [
            path
            for path in QuietHandler.requests
            if path.startswith(("/app/", "/web/dist/"))
        ]

    def test_only_changed_app_file_is_downloaded_and_backup_is_kept(self):
        initial = {"a.py": b"A=1\n", "b.py": b"B=1\n"}
        remote = {"a.py": b"A=1\n", "b.py": b"B=2\n"}
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.1.0", remote)

        remote_update.check_for_updates(auto_apply=True)
        status = self.wait_state({"updated", "failed", "failed_rolled_back"})
        self.assertEqual("updated", status["state"])
        self.assertEqual("1.1.0", remote_update.current_version())
        self.assertEqual(b"B=2\n", (self.install / "runtime/app/b.py").read_bytes())
        self.assertEqual(["/app/b.py"], self.download_paths())
        backups = list((self.state / "backup").glob("*/app/b.py"))
        self.assertEqual(1, len(backups))
        self.assertEqual(b"B=1\n", backups[0].read_bytes())

    def test_backend_change_requests_restart_when_auto_restart_is_disabled(self):
        initial = {"main.py": b"VALUE=1\n"}
        changed = {"main.py": b"VALUE=2\n"}
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.1.0", changed)
        normalized = remote_update._fetch_manifest(self.manifest_url)

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("GS_UPDATE_SUPPRESS_RESTART", None)
            remote_update._apply(
                normalized,
                {"auto_restart": False},
                True,
            )

        self.assertTrue(remote_update.restart_requested())

    def test_frontend_change_requests_restart_when_auto_restart_is_disabled(self):
        initial = {"web/dist/assets/app.js": b"old();\n"}
        changed = {"web/dist/assets/app.js": b"new();\n"}
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.1.0", changed)
        normalized = remote_update._fetch_manifest(self.manifest_url)

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("GS_UPDATE_SUPPRESS_RESTART", None)
            remote_update._apply(
                normalized,
                {"auto_restart": False},
                True,
            )

        self.assertTrue(remote_update.restart_requested())

    def test_data_only_change_does_not_force_restart(self):
        initial = {
            "app/_data_updates/update_20261209.json": b'{"questions":[]}\n'
        }
        changed = {
            "app/_data_updates/update_20261209.json": b'{"questions":[1]}\n'
        }
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.1.0", changed)
        normalized = remote_update._fetch_manifest(self.manifest_url)

        with mock.patch.dict(os.environ, {}, clear=False):
            os.environ.pop("GS_UPDATE_SUPPRESS_RESTART", None)
            remote_update._apply(
                normalized,
                {"auto_restart": False},
                True,
            )

        self.assertFalse(remote_update.restart_requested())

    def test_corrupt_app_download_keeps_original_runtime(self):
        initial = {"a.py": b"A=1\n", "b.py": b"B=1\n"}
        prepare_remote(
            self.remote,
            "1.2.0",
            {"a.py": b"A=1\n", "b.py": b"B=2\n"},
        )
        (self.remote / "app/b.py").write_bytes(b"BAD!")
        prepare_runtime(self.install, initial)

        remote_update.check_for_updates(auto_apply=True)
        status = self.wait_state(
            {"updated", "failed", "failed_rolled_back", "offline"}
        )
        self.assertEqual("failed_rolled_back", status["state"])
        self.assertEqual(b"B=1\n", (self.install / "runtime/app/b.py").read_bytes())
        self.assertEqual("1.0.0", remote_update.current_version())
        self.assertIn("sha256", status["error"])

    def test_replace_failure_restores_all_original_app_files(self):
        initial = {"a.py": b"A=1\n", "b.py": b"B=1\n", "c.py": b"C=1\n"}
        changed = {"a.py": b"A=2\n", "b.py": b"B=2\n", "c.py": b"C=2\n"}
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.3.0", changed)
        normalized = remote_update._fetch_manifest(self.manifest_url)
        real_replace = os.replace

        def fail_on_c(source, destination):
            if str(destination).endswith(os.sep + "c.py"):
                raise OSError("injected replace failure")
            return real_replace(source, destination)

        with mock.patch.object(
            remote_update.os, "replace", side_effect=fail_on_c
        ):
            with self.assertRaises(OSError):
                remote_update._apply(normalized, remote_update.load_config(), True)

        self.assertEqual("failed_rolled_back", remote_update.get_status()["state"])
        for name, data in initial.items():
            self.assertEqual(
                data, (self.install / "runtime/app" / name).read_bytes()
            )
        self.assertEqual("1.0.0", remote_update.current_version())

    def test_frontend_rotation_downloads_only_new_payload_and_backs_up_old_files(self):
        initial = {
            "main.py": b"MARK='old'\n",
            "web/dist/index.html": b'<script src="/assets/app-old.js"></script>',
            "web/dist/assets/app-old.js": b"console.log('old')\n",
            "web/dist/assets/font.woff2": b"stable-font",
        }
        changed = {
            "main.py": b"MARK='old'\n",
            "web/dist/index.html": b'<script src="/assets/app-new.js"></script>',
            "web/dist/assets/app-new.js": b"console.log('new frontend')\n",
            "web/dist/assets/font.woff2": b"stable-font",
        }
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.4.0", changed)

        remote_update.check_for_updates(auto_apply=True)
        status = self.wait_state({"updated", "failed", "failed_rolled_back"})
        self.assertEqual("updated", status["state"])
        self.assertCountEqual(
            ["/web/dist/index.html", "/web/dist/assets/app-new.js"],
            self.download_paths(),
        )
        bundle = self.install / "_internal/web/dist"
        self.assertTrue((bundle / "assets/app-new.js").is_file())
        self.assertFalse((bundle / "assets/app-old.js").exists())
        backup = self.state / "backup/1.0.0/web/dist"
        self.assertEqual(
            b"console.log('old')\n", (backup / "assets/app-old.js").read_bytes()
        )

    def test_mixed_change_downloads_only_one_python_and_one_frontend_file(self):
        initial = {
            "main.py": b"VALUE=1\n",
            "web/dist/assets/app.js": b"old();\n",
            "web/dist/assets/font.woff2": b"font",
        }
        changed = {
            "main.py": b"VALUE=2\n",
            "web/dist/assets/app.js": b"newFrontend();\n",
            "web/dist/assets/font.woff2": b"font",
        }
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.5.0", changed)

        remote_update.check_for_updates(auto_apply=True)
        status = self.wait_state({"updated", "failed", "failed_rolled_back"})
        self.assertEqual("updated", status["state"])
        self.assertCountEqual(
            ["/app/main.py", "/web/dist/assets/app.js"],
            self.download_paths(),
        )
        self.assertEqual(
            b"VALUE=2\n", (self.install / "runtime/app/main.py").read_bytes()
        )
        self.assertEqual(
            b"newFrontend();\n",
            (self.install / "_internal/web/dist/assets/app.js").read_bytes(),
        )

    def test_corrupt_frontend_sha_keeps_old_ui_files(self):
        initial = {
            "main.py": b"OK=1\n",
            "web/dist/assets/app.js": b"oldFrontend();\n",
        }
        prepare_remote(
            self.remote,
            "1.6.0",
            {
                "main.py": b"OK=1\n",
                "web/dist/assets/app.js": b"newFrontend();\n",
            },
        )
        expected_size = len(b"newFrontend();\n")
        (self.remote / "web/dist/assets/app.js").write_bytes(
            b"X" * expected_size
        )
        prepare_runtime(self.install, initial)

        remote_update.check_for_updates(auto_apply=True)
        status = self.wait_state(
            {"updated", "failed", "failed_rolled_back", "offline"}
        )
        self.assertEqual("failed_rolled_back", status["state"])
        self.assertIn("sha256", status["error"])
        self.assertEqual(
            b"oldFrontend();\n",
            (self.install / "_internal/web/dist/assets/app.js").read_bytes(),
        )
        self.assertEqual("1.0.0", remote_update.current_version())

    def test_frontend_replace_failure_rolls_back_python_and_ui(self):
        initial = {
            "main.py": b"VALUE=1\n",
            "web/dist/assets/app.js": b"oldFrontend();\n",
        }
        changed = {
            "main.py": b"VALUE=2\n",
            "web/dist/assets/app.js": b"newFrontend();\n",
        }
        prepare_runtime(self.install, initial)
        prepare_remote(self.remote, "1.7.0", changed)
        normalized = remote_update._fetch_manifest(self.manifest_url)
        real_replace = os.replace

        def fail_on_frontend(source, destination):
            if str(destination).endswith(os.sep + "app.js"):
                raise OSError("injected frontend replace failure")
            return real_replace(source, destination)

        with mock.patch.object(
            remote_update.os, "replace", side_effect=fail_on_frontend
        ):
            with self.assertRaises(OSError):
                remote_update._apply(normalized, remote_update.load_config(), True)

        self.assertEqual("failed_rolled_back", remote_update.get_status()["state"])
        self.assertEqual(
            b"VALUE=1\n", (self.install / "runtime/app/main.py").read_bytes()
        )
        self.assertEqual(
            b"oldFrontend();\n",
            (self.install / "_internal/web/dist/assets/app.js").read_bytes(),
        )
        self.assertEqual("1.0.0", remote_update.current_version())

    def test_macos_seeds_from_app_then_updates_only_user_data(self):
        app_bundle = self.base / "GaoshuTiku.app" / "Contents"
        frameworks = app_bundle / "Frameworks"
        app_executable = app_bundle / "MacOS"
        bundle_runtime = frameworks / "runtime"
        bundle_web = frameworks / "web/dist"
        (bundle_runtime / "app").mkdir(parents=True)
        bundle_web.mkdir(parents=True)
        (bundle_runtime / "app/main.py").write_bytes(b"VALUE=1\n")
        (bundle_web / "index.html").write_bytes(b"old-ui")
        manifest_files = []
        for relative, path in (
            ("app/main.py", bundle_runtime / "app/main.py"),
            ("web/dist/index.html", bundle_web / "index.html"),
        ):
            data = path.read_bytes()
            manifest_files.append(
                {
                    "path": relative,
                    "size": len(data),
                    "sha256": sha256_bytes(data),
                }
            )
        bundle_manifest = write_manifest(bundle_runtime, "2.0", manifest_files)
        (bundle_runtime / "manifest.json").write_text(
            json.dumps(bundle_manifest), encoding="utf-8"
        )
        user_root = self.base / "Library/Application Support/GaoshuTiku"
        mac_state = self.base / "mac-state"
        prepare_remote(
            self.remote,
            "2.1",
            {
                "main.py": b"VALUE=2\n",
                "web/dist/index.html": b"new-ui",
            },
        )
        env = mock.patch.dict(
            os.environ,
            {
                "GS_RUNTIME_ROOT": "",
                "GS_WEB_DIST_ROOT": "",
                "GS_USER_DATA_ROOT": str(user_root),
                "GS_UPDATE_STATE_DIR": str(mac_state),
            },
        )
        env.start()
        try:
            with mock.patch.object(sys, "platform", "darwin"), mock.patch.object(
                remote_update, "bundle_root", return_value=str(frameworks)
            ):
                remote_update.configure(
                    install_root=str(app_executable), runtime_dir=None
                )
                seed = remote_update.ensure_macos_runtime()
                self.assertEqual(4, seed["copied"])
                self.assertEqual(
                    b"VALUE=1\n",
                    (user_root / "runtime/app/main.py").read_bytes(),
                )
                self.assertEqual(
                    b"old-ui", (user_root / "web/dist/index.html").read_bytes()
                )
                self.assertEqual(
                    str(user_root / "runtime"),
                    remote_update.runtime_root(),
                )
                self.assertEqual(
                    str(user_root / "runtime/app/main.py"),
                    remote_update._manifest_file("app/main.py"),
                )

                remote_update.check_for_updates(auto_apply=True)
                status = self.wait_state(
                    {"updated", "failed", "failed_rolled_back"}
                )
                self.assertEqual("updated", status["state"], status)
                self.assertEqual(
                    b"VALUE=2\n",
                    (user_root / "runtime/app/main.py").read_bytes(),
                )
                self.assertEqual(
                    b"new-ui", (user_root / "web/dist/index.html").read_bytes()
                )
                self.assertEqual(
                    b"VALUE=1\n", (bundle_runtime / "app/main.py").read_bytes()
                )
                self.assertEqual(b"old-ui", (bundle_web / "index.html").read_bytes())
        finally:
            env.stop()
            remote_update.configure(
                install_root=str(self.install),
                runtime_dir=str(self.install / "runtime"),
                state_dir=str(self.state),
            )


class UpdateManifestBuilderTests(unittest.TestCase):
    def test_collects_frontend_and_skips_empty_and_bytecode(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            app = root / "runtime/app"
            web = root / "_internal/web/dist"
            app.mkdir(parents=True)
            web.mkdir(parents=True)
            (app / "__init__.py").write_bytes(b"")
            (app / "main.py").write_text("VALUE = 1\n", encoding="utf-8")
            cache = app / "__pycache__"
            cache.mkdir()
            (cache / "main.cpython-313.pyc").write_bytes(b"bytecode")
            (web / "index.html").write_text("<div>ok</div>", encoding="utf-8")
            assets = web / "assets"
            assets.mkdir()
            (assets / "app.js").write_bytes(b"console.log('ok')\n")
            (assets / "empty.css").write_bytes(b"")
            web_cache = web / "__pycache__"
            web_cache.mkdir()
            (web_cache / "ignored.pyc").write_bytes(b"cache")

            files = build_update_manifest.collect_files(root)

        self.assertEqual(
            [
                "app/main.py",
                "web/dist/assets/app.js",
                "web/dist/index.html",
            ],
            [item["path"] for item in files],
        )
        self.assertTrue(all(item["size"] > 0 for item in files))


class UpdateConfigTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.old_install = remote_update._install_root_override
        self.old_runtime = remote_update._runtime_root_override
        remote_update.configure(
            install_root=str(self.root),
            runtime_dir=str(self.root / "runtime"),
        )
        self.env = mock.patch.dict(os.environ, {}, clear=False)
        self.env.start()
        for name in ("GS_UPDATE_CONFIG", "GS_UPDATE_MANIFEST_URL"):
            os.environ.pop(name, None)

    def tearDown(self):
        self.env.stop()
        remote_update.configure(
            install_root=self.old_install,
            runtime_dir=self.old_runtime,
        )
        self.temp.cleanup()

    def test_uses_explicit_update_config(self):
        config_path = self.root / "update_config.json"
        config_path.write_text(
            json.dumps(
                {
                    "manifest_url": "https://config.example/latest.json",
                    "auto_check": False,
                    "auto_apply": False,
                    "auto_restart": True,
                }
            ),
            encoding="utf-8",
        )

        config = remote_update.load_config()

        self.assertEqual(
            "https://config.example/latest.json", config["manifest_url"]
        )
        self.assertEqual(str(config_path), config["config_path"])
        self.assertFalse(config["auto_check"])
        self.assertFalse(config["auto_apply"])
        self.assertTrue(config["auto_restart"])

    def test_missing_update_config_uses_builtin_default(self):
        config = remote_update.load_config()

        self.assertEqual(remote_update.DEFAULT_MANIFEST_URL, config["manifest_url"])
        self.assertEqual(
            "https://gaoshu-update.onrender.com/latest.json",
            config["manifest_url"],
        )

    def test_environment_manifest_url_has_highest_priority(self):
        (self.root / "update_config.json").write_text(
            json.dumps({"manifest_url": "https://config.example/latest.json"}),
            encoding="utf-8",
        )
        os.environ["GS_UPDATE_MANIFEST_URL"] = "https://env.example/latest.json"

        config = remote_update.load_config()

        self.assertEqual("https://env.example/latest.json", config["manifest_url"])

    def test_build_writer_overwrites_with_utf8_without_bom(self):
        build_dir = self.root / "dist/GaoshuTiku"
        build_dir.mkdir(parents=True)
        (build_dir / "update_config.json").write_text(
            '{"manifest_url": "https://stale.example/latest.json"}',
            encoding="utf-8",
        )

        config_path, example_path = build_exe.write_update_config(str(build_dir))
        config_bytes = Path(config_path).read_bytes()
        example = json.loads(Path(example_path).read_text(encoding="utf-8"))

        self.assertFalse(config_bytes.startswith(b"\xef\xbb\xbf"))
        self.assertEqual(build_exe.UPDATE_CONFIG, json.loads(config_bytes))
        self.assertEqual(build_exe.UPDATE_CONFIG["manifest_url"], example["manifest_url"])
        self.assertTrue(example["_comment"])


if __name__ == "__main__":
    unittest.main()
