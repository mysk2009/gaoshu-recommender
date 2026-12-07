# -*- coding: utf-8 -*-
"""Regression tests for upgrading an existing user's qbank in place."""
import contextlib
import importlib.util
import io
import json
import os
import shutil
import sqlite3
import stat
import tempfile
import unittest
from unittest import mock

from app import paths


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DB = os.path.join(ROOT, "data", "questions.db")
SOURCE_KP = os.path.join(ROOT, "data", "knowledge_points.json")
_TOOL_PATH = os.path.join(ROOT, "tools", "write_qbank_version.py")
_TOOL_SPEC = importlib.util.spec_from_file_location("write_qbank_version", _TOOL_PATH)
_TOOL = importlib.util.module_from_spec(_TOOL_SPEC)
_TOOL_SPEC.loader.exec_module(_TOOL)
write_manifest = _TOOL.write_manifest

PROTECTED_TABLES = (
    "attempts",
    "favorites",
    "mastery",
    "users",
    "settings",
    "roster",
    "classes",
    "edit_log",
    "import_batches",
    "kp_stats",
    "kp_reports",
    "practice_reasons",
    "wrongbook_dismissed",
    "user_hidden",
    "diagnostic_sessions",
    "diagnostic_submissions",
    "sync_devices",
    "sync_attempts",
    "review_archive",
    "leaderboard_daily",
)
USER_QIDS = ("user-custom-001", "user-custom-002", "legacy-q-003")


def _rows(db_path, table):
    with sqlite3.connect(db_path) as connection:
        return connection.execute(
            'SELECT * FROM "%s" ORDER BY 1' % table.replace('"', '""')
        ).fetchall()


class QbankUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.mkdtemp(prefix="gaoshu-qbank-upgrade-")
        self.data_dir = os.path.join(self.temp, "user-data")
        self.bundle_dir = os.path.join(self.temp, "bundle")
        self.bundle_data = os.path.join(self.bundle_dir, "data")
        os.makedirs(self.data_dir)
        os.makedirs(self.bundle_data)

        shutil.copy2(SOURCE_DB, os.path.join(self.bundle_data, "questions.db"))
        shutil.copy2(SOURCE_KP, os.path.join(self.bundle_data, "knowledge_points.json"))
        self.bundle_manifest = write_manifest(
            os.path.join(self.bundle_data, "qbank_version.json"),
            "20261204",
            SOURCE_DB,
            SOURCE_KP,
            "2026-12-04T20:00:00+0800",
        )

        self.local_db = os.path.join(self.data_dir, "questions.db")
        shutil.copy2(SOURCE_DB, self.local_db)
        with sqlite3.connect(self.local_db) as connection:
            connection.execute(
                "DELETE FROM questions WHERE id NOT IN "
                "(SELECT id FROM questions ORDER BY id LIMIT 342)"
            )
            for table in (
                "attempts",
                "favorites",
                "mastery",
                "users",
                "edit_log",
                "import_batches",
            ):
                connection.execute("DELETE FROM %s" % table)
            for index, qid in enumerate(USER_QIDS, start=1):
                self._insert_question(
                    connection,
                    qid=qid,
                    stem="用户自建题 %d" % index,
                    origin="student",
                    origin_user=77,
                )
            connection.executemany(
                "INSERT INTO attempts"
                "(id,user_id,question_id,result,error_type,seconds,viewed_solution,"
                "source,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
                [
                    (9001, 77, USER_QIDS[0], "right", "none", 20, 0,
                     "practice", "2026-12-01 10:00:00"),
                    (9002, 77, USER_QIDS[1], "wrong", "算错", 31, 1,
                     "practice", "2026-12-01 10:01:00"),
                    (9003, 77, USER_QIDS[2], "right", "none", 18, 0,
                     "review", "2026-12-01 10:02:00"),
                ],
            )
            connection.executemany(
                "INSERT INTO favorites(user_id,question_id,created_at) VALUES(?,?,?)",
                [
                    (77, USER_QIDS[0], "2026-12-01 10:03:00"),
                    (77, USER_QIDS[1], "2026-12-01 10:04:00"),
                ],
            )
            connection.execute(
                "INSERT INTO mastery(user_id,kp,value,updated_at) VALUES(?,?,?,?)",
                (77, "极限", 0.73, "2026-12-01 10:05:00"),
            )
            connection.execute(
                "INSERT INTO import_batches(id,actor,file,qids,created_at) "
                "VALUES(?,?,?,?,?)",
                (
                    "user-batch-1",
                    "student:77",
                    "用户自建题.json",
                    json.dumps(USER_QIDS, ensure_ascii=False),
                    "2026-12-01 10:06:00",
                ),
            )
            connection.execute(
                "DELETE FROM settings WHERE k IN (?,?)",
                (paths.QBANK_VERSION_SETTING, paths.QBANK_UPGRADE_RESULT_SETTING),
            )
            connection.execute(
                "INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)",
                ("legacy_keep", "一条都不能丢"),
            )
        with open(os.path.join(self.data_dir, "knowledge_points.json"), "w",
                  encoding="utf-8") as handle:
            json.dump({"旧知识点": {}}, handle, ensure_ascii=False)

    def tearDown(self):
        try:
            os.chmod(self.local_db, stat.S_IWRITE | stat.S_IREAD)
        except OSError:
            pass
        shutil.rmtree(self.temp, ignore_errors=True)

    @staticmethod
    def _insert_question(
        connection,
        *,
        qid,
        stem,
        origin="student",
        origin_user=77,
        created_at="2026-12-01 09:00:00",
    ):
        connection.execute(
            "INSERT INTO questions("
            "id,stem,options,answer,solution,kp_main,kp_rel,level,level_fit,"
            "type,source,origin,origin_user,proof_state,created_at,updated_at,"
            "stats,images) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (
                qid,
                stem,
                "[]",
                "答案",
                json.dumps(["步骤一"], ensure_ascii=False),
                "极限",
                "[]",
                2,
                None,
                "calc",
                "用户自建",
                origin,
                origin_user,
                "rendered",
                created_at,
                created_at,
                json.dumps({
                    "attempts": 0,
                    "correct_rate": None,
                    "level_fit": None,
                }),
                "[]",
            ),
        )

    def _snapshot_protected(self):
        snapshot = {}
        with sqlite3.connect(self.local_db) as connection:
            table_names = {
                row[0] for row in connection.execute(
                    "SELECT name FROM sqlite_master WHERE type='table'"
                )
            }
        for table in PROTECTED_TABLES:
            if table not in table_names:
                continue
            rows = _rows(self.local_db, table)
            if table == "settings":
                ignored = {
                    paths.QBANK_VERSION_SETTING,
                    paths.QBANK_UPGRADE_RESULT_SETTING,
                }
                rows = [row for row in rows if row[0] not in ignored]
            snapshot[table] = rows
        return snapshot

    def _run_upgrade(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            changed = paths._upgrade_qbank_if_needed(
                data_dir=self.data_dir,
                bundle_dir=self.bundle_dir,
            )
        return changed, output.getvalue()

    def _backup_names(self):
        backup_dir = os.path.join(self.data_dir, "backups")
        names = []
        if os.path.isdir(backup_dir):
            names.extend(
                name for name in os.listdir(backup_dir)
                if name.startswith("questions_before_qbank_upgrade_")
            )
        names.extend(
            name for name in os.listdir(self.data_dir)
            if name.startswith("knowledge_points_backup_")
        )
        return sorted(names)

    def _question_rows(self, ids):
        with sqlite3.connect(self.local_db) as connection:
            placeholders = ",".join("?" for _ in ids)
            return connection.execute(
                "SELECT id,stem,created_at,origin,origin_user "
                "FROM questions WHERE id IN (%s) ORDER BY id" % placeholders,
                tuple(ids),
            ).fetchall()

    def _upgrade_result(self):
        with sqlite3.connect(self.local_db) as connection:
            row = connection.execute(
                "SELECT v FROM settings WHERE k=?",
                (paths.QBANK_UPGRADE_RESULT_SETTING,),
            ).fetchone()
        return json.loads(row[0]) if row else None

    def test_upgrade_keeps_user_questions_attempts_and_protected_tables(self):
        before = self._snapshot_protected()
        user_before = self._question_rows(USER_QIDS)
        changed, output = self._run_upgrade()

        self.assertTrue(changed)
        self.assertIn("内置 1522，用户自建 3", output)
        with sqlite3.connect(self.local_db) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
                1525,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT v FROM settings WHERE k='qbank_version'"
                ).fetchone()[0],
                "20261204",
            )
            joined = connection.execute(
                "SELECT a.id,a.question_id,q.id FROM attempts a "
                "JOIN questions q ON q.id=a.question_id ORDER BY a.id"
            ).fetchall()
        self.assertEqual([row[1] for row in joined], list(USER_QIDS))
        self.assertTrue(all(row[1] == row[2] for row in joined))
        self.assertEqual(self._question_rows(USER_QIDS), user_before)
        self.assertEqual(self._snapshot_protected(), before)
        self.assertEqual(len(self._backup_names()), 2)
        self.assertIsNone(self._upgrade_result())

        changed_again, output_again = self._run_upgrade()
        self.assertFalse(changed_again)
        self.assertNotIn("题库已升级", output_again)
        self.assertEqual(len(self._backup_names()), 2)

    def test_package_id_collision_keeps_user_question_and_logs_it(self):
        with sqlite3.connect(self.local_db) as connection:
            collision_id = connection.execute(
                "SELECT id FROM questions ORDER BY id LIMIT 1"
            ).fetchone()[0]
            connection.execute(
                "UPDATE questions SET stem=?,origin='student',origin_user=77,"
                "created_at=?,updated_at=? WHERE id=?",
                (
                    "与安装包同号的用户题",
                    "2026-12-02 08:00:00",
                    "2026-12-02 08:00:00",
                    collision_id,
                ),
            )
            connection.execute(
                "UPDATE import_batches SET qids=? WHERE id='user-batch-1'",
                (json.dumps([*USER_QIDS, collision_id], ensure_ascii=False),),
            )

        changed, output = self._run_upgrade()

        self.assertTrue(changed)
        self.assertIn("题号冲突", output)
        self.assertIn(collision_id, output)
        with sqlite3.connect(self.local_db) as connection:
            row = connection.execute(
                "SELECT stem,origin,origin_user,created_at FROM questions WHERE id=?",
                (collision_id,),
            ).fetchone()
            count = connection.execute(
                "SELECT COUNT(*) FROM questions"
            ).fetchone()[0]
        self.assertEqual(
            row,
            ("与安装包同号的用户题", "student", 77, "2026-12-02 08:00:00"),
        )
        self.assertEqual(count, 1525)

    def test_readonly_database_generates_no_backup_even_across_two_starts(self):
        os.chmod(self.local_db, stat.S_IREAD)
        output = io.StringIO()
        with (
            mock.patch.object(paths, "DATA_DIR", self.data_dir),
            mock.patch.object(paths, "IMAGES_DIR", os.path.join(self.data_dir, "images")),
            mock.patch.object(paths, "RES_DIR", self.bundle_dir),
            contextlib.redirect_stdout(output),
        ):
            paths.ensure_runtime_files()
            paths.ensure_runtime_files()
        text = output.getvalue()

        self.assertIn("题库升级失败（写入被拒）", text)
        self.assertIn("已回滚并清理临时备份", text)
        self.assertEqual(self._backup_names(), [])
        with sqlite3.connect(self.local_db) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
                345,
            )
        sidecar = os.path.join(
            self.data_dir,
            paths.QBANK_UPGRADE_RESULT_FILE,
        )
        self.assertTrue(os.path.isfile(sidecar))
        with open(sidecar, encoding="utf-8") as handle:
            self.assertEqual(json.load(handle)["status"], "failed")
        self.assertTrue(paths.qbank_upgrade_status(self.data_dir)["failed"])

    def test_invalid_local_version_is_treated_as_zero(self):
        with sqlite3.connect(self.local_db) as connection:
            connection.execute(
                "INSERT OR REPLACE INTO settings(k,v) VALUES(?,?)",
                (paths.QBANK_VERSION_SETTING, "garbage"),
            )

        changed, _output = self._run_upgrade()

        self.assertTrue(changed)
        with sqlite3.connect(self.local_db) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
                1525,
            )

    def test_corrupt_package_manifest_logs_and_keeps_old_qbank(self):
        manifest_path = os.path.join(
            self.bundle_data,
            paths.QBANK_VERSION_FILE,
        )
        with open(manifest_path, "w", encoding="utf-8") as handle:
            handle.write("{not-json")

        changed, output = self._run_upgrade()

        self.assertFalse(changed)
        self.assertIn("[qbank] 包内版本文件损坏，跳过升级", output)
        with sqlite3.connect(self.local_db) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
                345,
            )
        result = self._upgrade_result()
        self.assertEqual(result["status"], "failed")
        self.assertIn("包内版本文件损坏", result["reason"])
        self.assertEqual(self._backup_names(), [])

    def test_backup_failure_leaves_old_qbank_and_records_failure(self):
        before = self._snapshot_protected()
        with open(os.path.join(self.data_dir, "backups"), "w",
                  encoding="utf-8") as handle:
            handle.write("not a directory")

        changed, output = self._run_upgrade()

        self.assertFalse(changed)
        self.assertIn("题库备份失败", output)
        with sqlite3.connect(self.local_db) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
                345,
            )
        self.assertEqual(self._snapshot_protected(), before)
        self.assertEqual(self._upgrade_result()["status"], "failed")

    def test_insert_failure_rolls_back_and_cleans_new_backups(self):
        with sqlite3.connect(self.local_db) as connection:
            connection.execute(
                "CREATE TRIGGER force_qbank_upgrade_failure "
                "BEFORE INSERT ON questions BEGIN "
                "SELECT RAISE(ABORT, 'forced upgrade failure'); END"
            )
        before = self._snapshot_protected()
        old_kp = os.path.join(self.data_dir, "knowledge_points.json")
        with open(old_kp, "rb") as handle:
            old_kp_bytes = handle.read()

        changed, output = self._run_upgrade()

        self.assertFalse(changed)
        self.assertIn("forced upgrade failure", output)
        with sqlite3.connect(self.local_db) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM questions").fetchone()[0],
                345,
            )
        with open(old_kp, "rb") as handle:
            self.assertEqual(handle.read(), old_kp_bytes)
        self.assertEqual(self._snapshot_protected(), before)
        self.assertEqual(self._backup_names(), [])
        result = self._upgrade_result()
        self.assertEqual(result["status"], "failed")
        self.assertIn("forced upgrade failure", result["reason"])
        self.assertTrue(result["at"])

    def test_first_seed_records_version_and_does_not_upgrade_again(self):
        fresh_data = os.path.join(self.temp, "fresh-data")
        os.makedirs(fresh_data)
        with (
            mock.patch.object(paths, "DATA_DIR", fresh_data),
            mock.patch.object(paths, "IMAGES_DIR", os.path.join(fresh_data, "images")),
            mock.patch.object(paths, "RES_DIR", self.bundle_dir),
        ):
            output = io.StringIO()
            with contextlib.redirect_stdout(output):
                paths.ensure_runtime_files()
                first_changed = paths._upgrade_qbank_if_needed()
                paths.ensure_runtime_files()

        self.assertFalse(first_changed)
        self.assertNotIn("题库已升级", output.getvalue())
        fresh_db = os.path.join(fresh_data, "questions.db")
        with sqlite3.connect(fresh_db) as connection:
            self.assertEqual(
                connection.execute(
                    "SELECT v FROM settings WHERE k='qbank_version'"
                ).fetchone()[0],
                "20261204",
            )
        self.assertFalse(os.path.exists(os.path.join(fresh_data, "backups")))


if __name__ == "__main__":
    unittest.main()
