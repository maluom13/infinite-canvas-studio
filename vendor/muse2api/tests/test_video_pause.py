import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
home = tempfile.TemporaryDirectory()
os.environ.update(MUSE2API_HOME=home.name, MUSE2API_PROFILE_ROOT=home.name,
                  MUSE2API_KEY="offline-test", MUSE2API_AUTO_UPDATE="0")
import app
import video_daily


class VideoPauseTests(unittest.TestCase):
    def test_weekly_video_cap_does_not_resume_tomorrow(self):
        for error in ("视频生成额度已达近 7 天上限", "过去 7 天的视频额度昨天已经用完了",
                      "Muse：你已达到每周视频生成数量上限。立即升级", "weekly video generation limit",
                      "weekly limit for video generation", "Muse 该账号本周视频次数已用完"):
            self.assertTrue(video_daily.weekly_video_limit(error))
            self.assertFalse(video_daily.recoverable_limit(error))
        self.assertFalse(video_daily.weekly_video_limit("weekly quota"))

    def test_long_video_timeout(self):
        self.assertEqual(app._video_timeout(15), app.CFG.video_timeout)
        for seconds in (20, 30):
            self.assertGreaterEqual(app._video_timeout(seconds), 1800)

    def test_weekly_and_extra_quota_limit_is_recoverable(self):
        error = "Muse 账号的周额度与赠送额度都已用完，请刷新额度或等待额度恢复"
        self.assertTrue(video_daily.quota_limit(error))
        self.assertTrue(video_daily.recoverable_limit(error))
        self.assertFalse(video_daily.quota_limit("Muse 今日视频次数已用完"))

    def test_defer_keeps_reason_for_quota_wait(self):
        task = app.store.create_task("video", "test")
        video_daily.defer(app.store, app.CFG.data_dir, task["id"], ["frame"], 300, 6,
                          "周额度与赠送额度都已用完，等待额度恢复后自动继续")
        saved = app.store.get_task(task["id"])
        self.assertEqual(saved["status"], "waiting_quota")
        self.assertIn("周额度", saved["last_error"])

    def setUp(self):
        app.store.accounts = []
        app.store.tasks = {}
        self.a, self.b = [app.store.add_account({"hatch_sess": n}, n)["id"] for n in ["a", "b"]]
        self.pool = app.AccountPoolManager(app.store)

    def test_pinned_weekly_cap_stops_without_marking_duration_unsupported(self):
        error = app.MuseGenerationError("模型未生成媒体，仅返回文本: Muse：你已达到每周视频生成数量上限。")
        with patch.object(app, "ACCOUNT_POOL", self.pool), patch.object(app, "_renew_and_persist"), \
                patch.object(app.engine, "start"), patch.object(app.engine, "close_current_page"), \
                patch.object(app.engine, "generate", side_effect=error) as generate, \
                patch.object(app, "_record_video_capability") as capability:
            with self.assertRaisesRegex(app.MuseGenerationError, "本周视频次数已用完"):
                app._run_generation_locked("test", "video", 60, account_id=self.a)
            generate.assert_called_once()
            capability.assert_not_called()
            self.assertFalse(video_daily.blocked_ids(app.store.accounts))

    def test_weekly_cap_switches_even_with_one_preferred_long_video_account(self):
        error = app.MuseGenerationError("你已达到每周视频生成数量上限")
        result = {"filename": "ok.mp4", "kind": "video", "size": 8}
        with patch.object(app, "ACCOUNT_POOL", self.pool), patch.object(app, "_renew_and_persist", return_value=None), \
                patch.object(app.engine, "start"), patch.object(app, "_sync_cookies"), \
                patch.object(app.engine, "generate", side_effect=[error, result]) as generate:
            _, aid = app._run_generation_locked("时长严格为 15 秒", "video", 60, prefer_ids={self.a})
            self.assertEqual(aid, self.b)
            self.assertEqual([call.kwargs["account_id"] for call in generate.call_args_list], [self.a, self.b])
            self.assertFalse(self.pool.busy_accounts)
            self.assertFalse(video_daily.blocked_ids(app.store.accounts))

    def test_live_limit_switches_and_does_not_block_image(self):
        seen = []
        def generate(*args, **kwargs):
            seen.append(kwargs["account_id"])
            if len(seen) == 1:
                raise app.MuseGenerationError("每日视频生成数量上限")
            return {"filename":"ok.mp4","kind":"video","size":8}
        with patch.object(app, "ACCOUNT_POOL", self.pool), patch.object(app, "_renew_and_persist", return_value=None), patch.object(app,"_sync_cookies"), patch.object(app.engine,"start"), patch.object(app.engine,"close_current_page"), patch.object(app.engine,"generate",side_effect=generate):
            result, aid = app._run_generation_locked("test","video",60)
        self.assertEqual(seen, [self.a,self.b])
        self.assertEqual(aid,self.b)
        self.assertEqual(self.pool.acquire(video=True,prefer_ids={self.a},timeout=1)["id"],self.b)
        self.pool.release(self.b)
        app.store.record_video(self.b,limited=True)
        with self.assertRaisesRegex(app.MuseGenerationError,"次数已用完"):
            self.pool.acquire(video=True,timeout=1)
        self.assertEqual(self.pool.acquire(account_id=self.a)["id"],self.a)

    def test_restore_once_and_cancel(self):
        for cancel in [False,True]:
            task = app.store.create_task("video","test")
            tid = task["id"]
            app.store.update_task(tid,api_prompt="original")
            video_daily.defer(app.store,app.CFG.data_dir,tid,["frame"],300,6)
            app.store.tasks = app.Store(app.CFG).tasks
            with patch.object(app,"_start_video_worker") as worker:
                app._resume_waiting_videos()
                worker.assert_not_called()
                if cancel:
                    self.assertTrue(app.cancel_wait(tid)["cancelled"])
                app.store.update_task(tid,resume_day="2000-01-01")
                app._resume_waiting_videos()
                app._resume_waiting_videos()
                if cancel:
                    worker.assert_not_called()
                else:
                    worker.assert_called_once()
                    self.assertEqual(worker.call_args.args[1:],("original",["frame"],300,6))
            self.assertFalse(os.path.exists(video_daily.pending_path(app.CFG.data_dir,tid)))
