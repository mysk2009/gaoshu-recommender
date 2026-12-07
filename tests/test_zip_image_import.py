# -*- coding: utf-8 -*-
import csv
import asyncio
import io
import os
import shutil
import tempfile
import unittest
import uuid
import zipfile
from unittest import mock

from fastapi import UploadFile


TEST_DATA_DIR = tempfile.mkdtemp(prefix="gaoshu-zip-images-")

from app import db, import_csv, import_zip, paths, routes_admin  # noqa: E402


def tearDownModule():
    shutil.rmtree(TEST_DATA_DIR, ignore_errors=True)


class ZipImageImportTests(unittest.TestCase):
    def setUp(self):
        self.case_dir = tempfile.mkdtemp(prefix="zip-case-", dir=TEST_DATA_DIR)
        self.images_dir = os.path.join(self.case_dir, "images")
        self.upload_dir = os.path.join(self.case_dir, "upload")
        os.makedirs(self.upload_dir, exist_ok=True)
        self.old_db_path = db.DB_PATH
        db.DB_PATH = os.path.join(self.case_dir, "questions.db")
        db.init_db()
        self.patchers = [
            mock.patch.object(paths, "IMAGES_DIR", self.images_dir),
            mock.patch.object(routes_admin, "UPLOAD_DIR", self.upload_dir),
        ]
        for patcher in self.patchers:
            patcher.start()

    def tearDown(self):
        for patcher in reversed(self.patchers):
            patcher.stop()
        db.DB_PATH = self.old_db_path
        shutil.rmtree(self.case_dir, ignore_errors=True)

    def _question_rows(self, with_images=True):
        kp = next(iter(db.load_kps()))
        token = uuid.uuid4().hex
        header = ["题干", "答案", "解析", "知识点", "难度", "题型"]
        if with_images:
            header.append("配图")
        rows = [header]
        first = [
            "ZIP 测试题 A %s" % token,
            "2",
            "直接相加可得 2。",
            kp,
            "1",
            "计算题",
        ]
        second = [
            "ZIP 测试题 B %s" % token,
            "3",
            "直接相加可得 3。",
            kp,
            "1",
            "计算题",
        ]
        if with_images:
            first.append("图1.png，图2.PNG;图9.png,../x.png")
            second.append("根目录图.png")
        rows.extend([first, second])
        return rows

    def _make_zip(self, rows, files, wrapper=""):
        path = os.path.join(self.case_dir, "%s.zip" % uuid.uuid4().hex)
        table_name = "题目.csv" if not wrapper else "%s/题目.csv" % wrapper
        data = io.StringIO()
        csv.writer(data).writerows(rows)
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr(table_name, data.getvalue().encode("utf-8-sig"))
            for name, content in files.items():
                prefix = "%s/" % wrapper if wrapper else ""
                archive.writestr(prefix + name, content)
        return path

    def test_preview_and_restore_include_per_question_image_counts(self):
        root = "题目包"
        path = self._make_zip(
            self._question_rows(),
            {
                "images/图1.png": b"one",
                "images/图2.png": b"two",
                "根目录图.png": b"root",
            },
            wrapper=root,
        )
        with open(path, "rb") as source:
            upload = UploadFile(filename="我的题目.zip", file=source)
            with mock.patch.object(
                routes_admin,
                "require_admin_or_teacher",
                return_value={"role": "admin", "actor": "zip-test"},
            ):
                report = routes_admin.admin_import_preview(
                    upload,
                    x_admin_token="zip-test",
                    authorization=None,
                    x_llm_key=None,
                    x_llm_base=None,
                    x_llm_model=None,
                )

        self.assertEqual(report["images_imported"], 3)
        self.assertEqual(report["images_missing"], ["图9.png"])
        self.assertEqual(report["images_rejected"], ["../x.png"])
        self.assertEqual([item["images_count"] for item in report["items"]], [2, 1])
        self.assertEqual(report["items"][0]["images"], ["图1.png", "图2.png"])
        self.assertCountEqual(
            os.listdir(self.images_dir),
            ["根目录图.png", "图1.png", "图2.png"],
        )

        restored = routes_admin._preview_response(
            routes_admin._load_preview(report["token"])
        )
        self.assertEqual(restored["images_imported"], 3)
        self.assertEqual(restored["images_missing"], ["图9.png"])
        self.assertEqual([item["images_count"] for item in restored["items"]], [2, 1])

    def test_same_name_different_content_gets_suffix_without_overwrite(self):
        os.makedirs(self.images_dir, exist_ok=True)
        original = os.path.join(self.images_dir, "图1.png")
        with open(original, "wb") as output:
            output.write(b"old")
        path = self._make_zip(
            self._question_rows(),
            {"images/图1.png": b"new"},
        )
        with import_zip.prepare_zip_import(path) as prepared:
            self.assertEqual(prepared.images_missing, ["图2.PNG", "图9.png", "根目录图.png"])
            self.assertIn("图1_1.png", prepared.rows[0][1]["配图"])
        with open(original, "rb") as source:
            self.assertEqual(source.read(), b"old")
        with open(os.path.join(self.images_dir, "图1_1.png"), "rb") as source:
            self.assertEqual(source.read(), b"new")

    def test_same_name_same_content_is_not_written_twice(self):
        path = self._make_zip(
            self._question_rows(),
            {"images/图1.png": b"same"},
        )
        for _attempt in range(2):
            with import_zip.prepare_zip_import(path) as prepared:
                self.assertIn("图1.png", prepared.rows[0][1]["配图"])
        self.assertEqual(
            [name for name in os.listdir(self.images_dir) if name.startswith("图1")],
            ["图1.png"],
        )

    def test_non_zip_table_without_images_column_keeps_empty_image_report(self):
        path = os.path.join(self.case_dir, "plain.csv")
        data = io.StringIO()
        csv.writer(data).writerows(self._question_rows(with_images=False))
        with open(path, "w", encoding="utf-8-sig", newline="") as output:
            output.write(data.getvalue())
        report = import_csv.preview_file(path)
        routes_admin._ensure_image_report(report)
        self.assertEqual(report["images_imported"], 0)
        self.assertEqual(report["images_missing"], [])
        self.assertEqual(report["images_rejected"], [])
        self.assertEqual([item["images_count"] for item in report["items"]], [0, 0])

    def test_zip_path_traversal_is_rejected_before_extraction(self):
        path = os.path.join(self.case_dir, "evil.zip")
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr("../outside.csv", "题干\nbad")
        with self.assertRaises(ValueError) as raised:
            with import_zip.prepare_zip_import(path):
                pass
        self.assertIn("路径穿越", str(raised.exception))
        self.assertFalse(os.path.exists(os.path.join(TEST_DATA_DIR, "outside.csv")))

    def test_zip_absolute_path_is_rejected_before_extraction(self):
        path = os.path.join(self.case_dir, "absolute.zip")
        with zipfile.ZipFile(path, "w") as archive:
            archive.writestr("/outside.csv", "题干\nbad")
        with self.assertRaises(ValueError) as raised:
            with import_zip.prepare_zip_import(path):
                pass
        self.assertIn("绝对路径", str(raised.exception))

    def test_admin_import_returns_image_counts(self):
        path = self._make_zip(
            self._question_rows(),
            {
                "images/图1.png": b"one",
                "images/图2.png": b"two",
                "根目录图.png": b"root",
            },
        )
        with open(path, "rb") as source:
            upload = UploadFile(filename="题库.zip", file=source)
            with mock.patch.object(
                routes_admin,
                "require_admin_or_teacher",
                return_value={"role": "admin", "actor": "zip-test"},
            ):
                report = asyncio.run(
                    routes_admin.admin_import(
                        upload,
                        x_admin_token="zip-test",
                        authorization=None,
                    )
                )
        self.assertEqual(report["images_imported"], 3)
        self.assertEqual(report["images_missing"], ["图9.png"])
        self.assertEqual(report["images_rejected"], ["../x.png"])
        self.assertEqual(report["ok"], 2)


if __name__ == "__main__":
    unittest.main()
