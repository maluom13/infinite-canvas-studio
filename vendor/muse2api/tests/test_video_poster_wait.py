"""Offline poster-to-player checks. Never open a session or submit a real task."""
import json
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import engine
from video_daily import weekly_video_limit


def check(ready_at, task_end, expected_time, *, cancel_at=None, download=False):
    now = 0.0

    def sleep(seconds):
        nonlocal now
        now += seconds
        return cancel_at is not None and now >= cancel_at

    def evaluate(code):
        if "no-thumbnail" in code:
            return "clicked"
        if "function consider" in code:
            assert "blob:old" in code
            return json.dumps({"src": "blob:movie", "w": 1280, "h": 720} if now >= ready_at else None)

    with tempfile.TemporaryDirectory() as home:
        e = engine.MuseEngine(SimpleNamespace(profile_dir=home, media_dir=home))
        e.page = SimpleNamespace(js=evaluate)
        e._send = Mock(return_value="clicked")
        e._agent_count = lambda: 0
        e.attachments = lambda: [{"vSrc": "blob:old"}]
        e._wait_attachment = lambda *a, **kw: {"src": "blob:cover", "_posterOnly": True, "w": 200, "h": 100}
        e._card_download = Mock(return_value=download)
        if download:
            original = Path(home, "original.mp4")
            original.write_bytes(b"example")
            e._download_fallback = Mock(return_value=str(original))
        e.extract_bytes = Mock(return_value=(b"example", "video/mp4", "blob:movie"))
        event = SimpleNamespace(wait=sleep, is_set=lambda: cancel_at is not None and now >= cancel_at)
        clock = SimpleNamespace(monotonic=lambda: now, sleep=sleep)
        with patch.object(engine, "time", clock):
            try:
                result = e._generate_attached("test", "video", task_end, None, event, set())
                if download:
                    e._download_fallback.assert_called_once_with("blob:cover", timeout=120 - expected_time)
                    assert result["via"] == "download" and result["w"] is None
                else:
                    assert now == ready_at and (result["w"], result["h"]) == (1280, 720)
                    e.extract_bytes.assert_called_once_with("blob:movie", expect="video")
            except engine.MuseRetrievalError as exc:
                assert "超时" in str(exc) and ready_at > min(task_end, 120)
                e.extract_bytes.assert_not_called()
            except engine.MuseGenerationError as exc:
                assert cancel_at is not None and "取消" in str(exc)
        assert now == expected_time, (now, expected_time)
        e._send.assert_called_once()


check(2, 600, 2)
check(79, 600, 79)
check(128, 600, 120)
check(79, 41, 41)
check(30, 4, 4)
check(79, 600, 45, cancel_at=45)
check(200, 600, 48, download=True)
for message in ("近 7 天的视频额度已用完", "视频额度已达过去 7 天上限", "近 7 天的视频生成额度仍未恢复"):
    assert weekly_video_limit(message)
for message in ("近 7 天的视频额度已恢复", "过去 7 天的词元额度已用完", "视频生成暂时繁忙"):
    assert not weekly_video_limit(message)
print("PASS: poster delay, deadline, cancellation, one submission and explicit weekly limits")
