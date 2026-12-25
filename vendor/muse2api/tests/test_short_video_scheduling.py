"""Offline tests for short-clip dispatch and parallel timing records."""
import asyncio
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
home = tempfile.TemporaryDirectory()
os.environ.update(MUSE2API_HOME=home.name, MUSE2API_PROFILE_ROOT=home.name,
                  MUSE2API_KEY="offline-test", MUSE2API_AUTO_UPDATE="0")
import app
import store
import video_daily
from generation_timing import TaskTiming
from store import VIDEO_QUOTA_CACHE_TTL


class ShortVideoTests(unittest.TestCase):
    def setUp(self):
        self.db = app.store
        self.db.accounts = []
        self.db.tasks = {}
        self.a, self.b = [self.db.add_account({"hatch_sess": n}, n)["id"] for n in ("a", "b")]
        self.pool = app.AccountPoolManager(self.db)
        self.now = int(time.time())

    def submit_video(self):
        from types import SimpleNamespace
        req = SimpleNamespace(prompt="测试", timeout=60, duration=5)
        with patch.object(app, "_parse_video_request", return_value=(req, "")), \
                patch.object(app, "_video_references", return_value=[]), \
                patch.object(app, "_prepare_reference_images", return_value=[]), \
                patch.object(app, "_validated_video_prompt", return_value="完整提示"):
            return asyncio.run(app.create_video(None))

    def test_initial_video_state_saved_once(self):
        with patch.object(store, "_write", wraps=store._write) as write, \
                patch.object(app, "_start_video_worker") as start:
            tid = self.submit_video()["id"]
            write.assert_called_once()
            start.assert_called_once()
            saved = json.loads(Path(self.db.cfg.tasks_file).read_text(encoding="utf-8"))[tid]
            self.assertEqual((saved["api_prompt"], saved["progress"], saved["queue_elapsed"]), ("完整提示", 10, 0))

    def test_save_failure_does_not_enqueue(self):
        with patch.object(store, "_write", side_effect=PermissionError()), \
                patch.object(app, "_start_video_worker") as start, self.assertLogs(app.log), \
                self.assertRaises(app.HTTPException) as raised:
            self.submit_video()
        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("尚未发送", raised.exception.detail)
        self.assertFalse(self.db.tasks)
        start.assert_not_called()

    def test_failed_worker_is_not_queued(self):
        with patch.object(app, "_start_video_worker", side_effect=RuntimeError()), \
                self.assertLogs(app.log), self.assertRaises(app.HTTPException):
            self.submit_video()
        self.assertEqual(next(iter(self.db.tasks.values()))["status"], "failed")

    def pick(self, **kwargs):
        return self.pool.acquire(timeout=0.2, record_use=False, video=True,
                                 short_video_seconds=5, **kwargs)["id"]

    def test_unsent_switches_but_uncertain_never_resubmits(self):
        result = {"filename": "ok.mp4", "kind": "video", "size": 8}
        with patch.object(app, "ACCOUNT_POOL", self.pool), patch.object(app, "_bind_account_proxy"), \
                patch.object(app, "_renew_and_persist", return_value=None), patch.object(app, "_sync_cookies"), \
                patch.object(app.engine, "start"), patch.object(app.engine, "close_current_page"), \
                patch.object(app.engine, "generate", side_effect=[
                    app.MuseVideoUnsent("未发出"), result, app.MuseVideoTimeout("等待视频超时")]) as generate:
            app._run_generation_locked("时长严格为 5 秒", "video", 60)
            self.assertNotEqual(*[call.kwargs["account_id"] for call in generate.call_args_list])
            with self.assertRaises(app.MuseVideoTimeout):
                app._run_generation_locked("时长严格为 5 秒", "video", 60)
            self.assertEqual(generate.call_count, 3)
            aid = generate.call_args.kwargs["account_id"]
            row = self.db.public_account(self.db.get_account(aid))["video_days"][0]
            self.assertEqual(row["timeouts"], 1)
            self.assertNotIn("firstLimit", row)

    def test_weekly_reply_affects_next_video_only_and_manual_success_recovers(self):
        error = app.MuseGenerationError("你已达到每周视频生成数量上限")
        result = {"filename": "ok.mp4", "kind": "video", "size": 8}
        with patch.object(app, "ACCOUNT_POOL", self.pool), patch.object(app, "_bind_account_proxy"), \
                patch.object(app, "_renew_and_persist", return_value=None), patch.object(app, "_sync_cookies"), \
                patch.object(app.engine, "start"), patch.object(app.engine, "close_current_page"), \
                patch.object(app.engine, "generate", side_effect=[error, result]) as generate:
            _, aid = app._run_generation_locked("时长严格为 5 秒", "video", 60)
            self.assertEqual(aid, self.b)
            self.assertEqual([call.kwargs["account_id"] for call in generate.call_args_list], [self.a, self.b])
            self.assertEqual(app._idle_account_count(), 1)
        self.assertEqual(self.pick(prefer_ids={self.a}), self.b)
        self.assertEqual(self.pool.acquire(timeout=0.2, video=False)["id"], self.a)
        self.pool.release(self.a)
        self.assertEqual(self.pick(account_id=self.a), self.a)
        self.db.record_video(self.a)
        self.pool.release(self.a)
        self.assertEqual(self.pick(), self.a)

    def test_quota_cache_and_exclusions(self):
        a, b = self.db.accounts
        a["quota"] = {"weekly_used_pct": 100, "extra_used_pct": 35, "checked_at": self.now}
        a["weekly_video_limited_at"] = self.now - VIDEO_QUOTA_CACHE_TTL - 1
        self.assertEqual(self.pick(), self.a)
        self.pool.release(self.a)
        a["weekly_video_limited_at"] = self.now
        with self.assertRaisesRegex(app.MuseGenerationError, "已尝试所有"):
            self.pick(exclude_ids={self.b})
        b["weekly_video_limited_at"] = self.now
        with self.assertRaisesRegex(app.MuseGenerationError, "本周视频次数已用完"):
            self.pick()
        self.assertFalse(video_daily.blocked_ids(self.db.accounts))

    def test_replay_ignores_unattributed_parallel_errors_and_later_success(self):
        submit = {"key": "submit", "account": self.a, "attempt": 1}
        error = {"key": "retry", "detail": "本周视频次数已用完", "at": self.now}
        done = {"key": "completed", "account": self.b, "at": self.now}
        cases = [
            ([submit, error, done], {self.a}),
            ([submit, dict(submit, account=self.b), error, done], set()),
            ([submit, dict(submit, account=self.b), dict(error, account=self.a), done], {self.a}),
            ([submit, error, dict(done, account=self.a)], set()),
            ([submit, dict(error, detail="上游过载"), done], set()),
        ]
        for steps, expected in cases:
            self.db.accounts[0].pop("weekly_video_limited_at", None)
            self.db.tasks = {"t": {"kind": "video", "steps": steps, "account": self.b}}
            video_daily.seed_weekly_limits(self.db)
            self.assertEqual(video_daily.weekly_limited_ids(self.db.accounts), expected)

    def test_weighted_rotation_uses_only_same_duration_and_never_waits_for_fastest(self):
        a, b = self.db.accounts
        a["last_used"] = self.now - 105
        b["last_used"] = self.now - 100
        self.db.record_video_capability(self.a, 5, True, 220)
        self.db.record_video_capability(self.b, 5, True, 90)
        self.db.record_video_capability(self.b, 10, True, 500)
        self.assertEqual(self.pick(), self.b)
        self.assertEqual(self.pick(), self.a)
        self.pool.release(self.a)
        self.pool.release(self.b)
        a["last_used"] = self.now - 300
        self.assertEqual(self.pick(), self.a)
        self.pool.release(self.a)
        a["last_used"] = self.now - 105
        self.db.record_video_capability(self.b, 5, False, 300)
        self.assertEqual(self.pick(), self.a)

    def test_parallel_errors_are_attributed_and_steps_commit_once(self):
        tid = self.db.create_task("video", "test")["id"]
        timing = TaskTiming(self.db, tid)
        barrier = threading.Barrier(2)
        def run(aid):
            timing.account(aid, 1)
            barrier.wait(timeout=5)
            timing.error("failure-" + aid)
        with patch.object(self.db, "update_task", wraps=self.db.update_task) as update:
            timing.queued(0)
            timing.acquired()
            with ThreadPoolExecutor(2) as executor:
                list(executor.map(run, (self.a, self.b)))
            timing.progress(40)
            timing.step("completed", "视频已生成", account_id=self.a)
            timing.progress(55)
            timing.error("late")
            self.assertEqual(update.call_count, 8)
        task = json.loads(Path(self.db.cfg.tasks_file).read_text(encoding="utf-8"))[tid]
        self.assertEqual(task["progress"], 40)
        self.assertEqual(task["steps"][0]["key"], "submitted")
        self.assertEqual(len(task["steps"]), 9)  # 初始提交 + 8 次更新
        failures = {s["account"]: s["detail"] for s in task["steps"] if s["key"] == "retry"}
        self.assertEqual(failures, {aid: "failure-" + aid for aid in (self.a, self.b)})


if __name__ == "__main__":
    unittest.main()
