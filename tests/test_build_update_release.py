from __future__ import annotations

import hashlib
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
    def test_cdn_files_use_versioned_jsdelivr_urls_and_other_files_use_render(self):
        with tempfile.TemporaryDirectory() as temp:
            release = Path(temp)
            app_file = release / "app/main.py"
            index_file = release / "web/dist/index.html"
            image_file = release / "web/dist/images/fig.png"
            asset_file = release / "web/dist/assets/index.js"
            for path, data in (
                (app_file, b"VALUE = 1\n"),
                (index_file, b"<!doctype html>\n"),
                (image_file, b"\x89PNG\r\n\x1a\n"),
                (asset_file, b"console.log('ok')\n"),
            ):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)

            files = build_update_release.collect_files(
                release,
                "https://gaoshu-update.onrender.com",
            )

        by_path = {item["path"]: item for item in files}
        index_digest = hashlib.sha256(b"<!doctype html>\n").hexdigest()
        image_digest = hashlib.sha256(b"\x89PNG\r\n\x1a\n").hexdigest()
        self.assertEqual(
            "https://cdn.jsdelivr.net/gh/mysk2009/gaoshu-update@main/"
            "web/dist/index.html?v=" + index_digest[:8],
            by_path["web/dist/index.html"]["url"],
        )
        self.assertEqual(
            "https://gcore.jsdelivr.net/gh/mysk2009/gaoshu-update@main/"
            "web/dist/images/fig.png?v=" + image_digest[:8],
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


if __name__ == "__main__":
    unittest.main()
