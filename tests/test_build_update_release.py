from __future__ import annotations

import importlib.util
import tempfile
import unittest
from pathlib import Path


BUILDER_PATH = (
    Path(__file__).resolve().parents[1] / "tools" / "build_update_release.py"
)
BUILDER_SPEC = importlib.util.spec_from_file_location(
    "gaoshu_build_update_release", BUILDER_PATH
)
build_update_release = importlib.util.module_from_spec(BUILDER_SPEC)
BUILDER_SPEC.loader.exec_module(build_update_release)


class UpdateReleaseBuilderTests(unittest.TestCase):
    def test_files_use_render_urls_and_data_uses_exact_allowlist(self):
        with tempfile.TemporaryDirectory() as temp:
            release = Path(temp)
            app_file = release / "app/main.py"
            index_file = release / "web/dist/index.html"
            image_file = release / "web/dist/images/fig.png"
            asset_file = release / "web/dist/assets/index.js"
            data_file = release / "app/_data_updates/update_20261209.json"
            stale_data_file = release / "app/_data_updates/update_20261208.json"
            unexpected_data_file = release / "app/_data_updates/other.json"
            forbidden_db = release / "data/questions.db"
            forbidden_app_db = release / "app/_data_updates/questions.db"
            for path, data in (
                (app_file, b"VALUE = 1\n"),
                (index_file, b"<!doctype html>\n"),
                (image_file, b"\x89PNG\r\n\x1a\n"),
                (asset_file, b"console.log('ok')\n"),
                (data_file, b'{"questions":[],"exam_meta":{}}\n'),
                (stale_data_file, b'{"questions":[],"exam_meta":{}}\n'),
                (unexpected_data_file, b'{"must":"stay out"}\n'),
                (forbidden_db, b"SQLite format 3\x00"),
                (forbidden_app_db, b"SQLite format 3\x00"),
            ):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)

            files = build_update_release.collect_files(
                release,
                "https://gaoshu-update.onrender.com",
            )

        by_path = {item["path"]: item for item in files}
        self.assertEqual(
            "https://gaoshu-update.onrender.com/web/dist/index.html",
            by_path["web/dist/index.html"]["url"],
        )
        self.assertEqual(
            "https://gaoshu-update.onrender.com/web/dist/images/fig.png",
            by_path["web/dist/images/fig.png"]["url"],
        )
        self.assertEqual(
            "https://gaoshu-update.onrender.com/app/main.py",
            by_path["app/main.py"]["url"],
        )
        self.assertEqual(
            "https://gaoshu-update.onrender.com/web/dist/assets/index.js",
            by_path["web/dist/assets/index.js"]["url"],
        )
        self.assertIn("app/_data_updates/update_20261209.json", by_path)
        self.assertNotIn("app/_data_updates/update_20261208.json", by_path)
        self.assertNotIn("app/_data_updates/other.json", by_path)
        self.assertNotIn("data/questions.db", by_path)
        self.assertNotIn("app/_data_updates/questions.db", by_path)


if __name__ == "__main__":
    unittest.main()
