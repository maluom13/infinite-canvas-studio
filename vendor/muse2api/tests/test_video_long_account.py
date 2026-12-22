"""15 秒视频优先派给能出 15 秒的 Muse 账号（2026-12-15 实测：同提示词，部分账号只出 10 秒）。"""
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))

import app
from config import Config
from store import Store


def _accounts():
    return [
        {"id": "long-a", "label": "L1", "enabled": True, "cookies": {"k": "v1"}, "ok": True,
         "last_used": 0, "use_count": 1},
        {"id": "long-b", "label": "L2", "enabled": True, "cookies": {"k": "v2"}, "ok": True,
         "last_used": 0, "use_count": 2},
        {"id": "short-c", "label": "S1", "enabled": True, "cookies": {"k": "v3"}, "ok": True,
         "last_used": 0, "use_count": 0},
    ]


def test_video_prefer_account_ids():
    fake = SimpleNamespace(
        accounts=_accounts(),
        get_account=lambda aid: next((a for a in _accounts() if a["id"] == aid), None),
    )
    orig_store, orig_dur, orig_acc = app.store, app.CFG.video_long_duration, app.CFG.video_long_accounts
    try:
        app.store = fake
        app.CFG.video_long_duration = 15
        app.CFG.video_long_accounts = "long-a,long-b"
        assert app._video_prefer_account_ids(15) == {"long-a", "long-b"}
        # 低于阈值 / 没传时长 → 不做偏好
        assert app._video_prefer_account_ids(10) is None
        assert app._video_prefer_account_ids(None) is None
        # 配置里写错/不存在的账号会被过滤掉
        app.CFG.video_long_accounts = "long-a,gone"
        assert app._video_prefer_account_ids(15) == {"long-a"}
        # 一个都不在账号池 → 回落普通轮换（None）
        app.CFG.video_long_accounts = "gone"
        assert app._video_prefer_account_ids(15) is None
    finally:
        app.store = orig_store
        app.CFG.video_long_duration = orig_dur
        app.CFG.video_long_accounts = orig_acc
    print("PASS: test_video_prefer_account_ids")


def test_short_video_ignores_stale_measured_preference():
    fake = SimpleNamespace(
        accounts=[dict(_accounts()[0], video_capabilities={"10": {"success": 8, "failure": 0}}),
                  dict(_accounts()[1], video_capabilities={"10": {"success": 1, "failure": 0}})],
        get_account=lambda aid: next((a for a in fake.accounts if a["id"] == aid), None),
    )
    orig_store, orig_dur = app.store, app.CFG.video_long_duration
    try:
        app.store = fake
        app.CFG.video_long_duration = 15
        # 即使历史里只有少数账号做过 10 秒，也要让短视频走全部空闲账号。
        assert app._video_prefer_account_ids(10) is None
    finally:
        app.store = orig_store
        app.CFG.video_long_duration = orig_dur
    print("PASS: short video ignores stale measured preference")


def test_pick_account_prefers_long_accounts():
    cfg = Config()
    cfg.base_dir = tempfile.mkdtemp()
    st = Store(cfg)
    st.accounts = _accounts()

    # 有 prefer_ids：只在优先账号里轮换，不去碰 short-c
    for _ in range(6):
        picked = st.pick_account(rotate=True, prefer_ids={"long-a", "long-b"}, record_use=False)
        assert picked["id"] in ("long-a", "long-b"), picked

    # 优先账号被排除（忙）时返回 None —— 调用方排队等待，不回落普通账号（否则可能出 10 秒）
    picked = st.pick_account(rotate=True, exclude_ids={"long-a", "long-b"},
                             prefer_ids={"long-a", "long-b"}, record_use=False)
    assert picked is None

    # 优先账号还在、只是被排除：硬等；但优先账号本身都不可用（这里全被禁用）时才回落
    st.accounts = [dict(a, enabled=(a["id"] != "long-a" and a["id"] != "long-b")) for a in _accounts()]
    picked = st.pick_account(rotate=True, prefer_ids={"long-a", "long-b"}, record_use=False)
    assert picked["id"] == "short-c"

    # 不带 prefer_ids：普通轮换可选中 short-c（按 use_count 最小）
    picked = st.pick_account(rotate=True, record_use=False)
    assert picked["id"] == "short-c"
    print("PASS: test_pick_account_prefers_long_accounts")


def test_pool_waits_for_preferred_account():
    """优先账号忙时，acquire 应排队等它，而不是把 15 秒请求落到普通账号上。"""
    import threading
    import time

    cfg = Config()
    cfg.base_dir = tempfile.mkdtemp()
    st = Store(cfg)
    st.accounts = _accounts()
    pool = app.AccountPoolManager(st)
    got = []

    with pool.cond:
        pool.busy_accounts.add("long-a")

    def worker():
        acc = pool.acquire(prefer_ids={"long-a"}, timeout=5, record_use=False)
        got.append(acc["id"])

    t = threading.Thread(target=worker)
    t.start()
    time.sleep(0.8)
    assert got == [], f"long-a 忙时不应回落到别的账号，实际拿到了 {got}"
    with pool.cond:
        pool.busy_accounts.discard("long-a")
        pool.cond.notify_all()
    t.join(timeout=5)
    assert got == ["long-a"], got
    pool.release("long-a")
    print("PASS: test_pool_waits_for_preferred_account")


def test_quota_blocked_ids_only_uses_fresh_exhausted_cache():
    cfg = Config()
    cfg.base_dir = tempfile.mkdtemp()
    st = Store(cfg)
    now = 1_800_000_000
    st.accounts = [
        dict(_accounts()[0], quota={"found": True, "checked_at": now - 60,
                                    "weekly_used_pct": 100, "extra_used_pct": 100}),
        dict(_accounts()[1], quota={"found": True, "checked_at": now - 60,
                                    "weekly_used_pct": 100, "extra_left": "7.9 亿个词元"}),
        dict(_accounts()[2], quota={"found": True, "checked_at": now - 13 * 3600,
                                    "weekly_used_pct": 100, "extra_used_pct": 100}),
    ]
    assert st.video_quota_blocked_ids(now) == {"long-a"}
    print("PASS: fresh exhausted quota is blocked, extra and stale quota are not")


def test_measured_capability_overrides_static_account_list():
    fake = SimpleNamespace(
        accounts=[
            dict(_accounts()[0], video_capabilities={"30": {"success": 2, "failure": 0}}),
            dict(_accounts()[1], video_capabilities={"30": {"success": 0, "failure": 2}}),
        ],
        get_account=lambda aid: next((a for a in fake.accounts if a["id"] == aid), None),
    )
    orig_store, orig_dur, orig_acc = app.store, app.CFG.video_long_duration, app.CFG.video_long_accounts
    try:
        app.store = fake
        app.CFG.video_long_duration = 15
        app.CFG.video_long_accounts = "long-b"
        assert app._video_prefer_account_ids(30) == {"long-a"}
    finally:
        app.store = orig_store
        app.CFG.video_long_duration = orig_dur
        app.CFG.video_long_accounts = orig_acc
    print("PASS: measured capability wins over static preference")


def test_record_video_capability_keeps_recent_samples():
    cfg = Config()
    cfg.base_dir = tempfile.mkdtemp()
    st = Store(cfg)
    st.accounts = [_accounts()[0]]
    for index in range(10):
        st.record_video_capability("long-a", 30, index % 3 != 0, elapsed=index + 0.5)
    row = st.get_account("long-a")["video_capabilities"]["30"]
    assert len(row["samples"]) == 8
    assert row["success"] == sum(1 for sample in row["samples"] if sample["ok"])
    assert row["failure"] == sum(1 for sample in row["samples"] if not sample["ok"])
    print("PASS: capability samples are bounded and summarized")


if __name__ == "__main__":
    test_video_prefer_account_ids()
    test_short_video_ignores_stale_measured_preference()
    test_pick_account_prefers_long_accounts()
    test_pool_waits_for_preferred_account()
    test_quota_blocked_ids_only_uses_fresh_exhausted_cache()
    test_measured_capability_overrides_static_account_list()
    test_record_video_capability_keeps_recent_samples()
    print("ALL VIDEO LONG ACCOUNT TESTS PASSED!")
