"""Regression checks for maintenance activity and keepalive cadence."""
import asyncio
import os
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
os.environ.setdefault("MUSE2API_KEY", "test-only")
sys.path.insert(0, str(ROOT))

from config import Config
from store import Store
import app


def test_maintenance_selection_does_not_count_as_use():
    with tempfile.TemporaryDirectory() as home:
        cfg = Config(base_dir=home)
        cfg.ensure_dirs()
        store = Store(cfg)
        acc = store.add_account({"hatch_sess": "fixture"}, "fixture")
        acc["last_used"] = 1234
        acc["use_count"] = 7
        selected = store.pick_account(record_use=False)
        assert selected["id"] == acc["id"]
        assert acc["last_used"] == 1234
        assert acc["use_count"] == 7
        store.pick_account()
        assert acc["use_count"] == 8


def test_keepalive_only_runs_when_due():
    now = 1_900_000_000
    original_store, original_cfg = app.store, app.CFG
    class FakeStore:
        def list_accounts(self):
            return [
                {"id": "fresh", "label": "fresh", "enabled": True,
                 "expires_at": now + 72 * 3600, "last_keepalive": now - 900, "ok": True,
                 "quota": {"found": True, "checked_at": now - 900, "weekly_used_pct": 0}},
                {"id": "due", "label": "due", "enabled": True,
                 "expires_at": now + 24 * 3600, "last_keepalive": now - 7 * 3600, "ok": True,
                 "quota": {"found": True, "checked_at": now - 900, "weekly_used_pct": 0}},
            ]
    app.store = FakeStore()
    app.CFG = SimpleNamespace(keepalive_disabled_accounts=False)
    called = []
    def fake_probe(aid, check_quota=False):
        called.append(aid)
        return {"id": aid, "ok": True}
    try:
        with patch.object(app, "_probe_account_sync", side_effect=fake_probe), \
             patch.object(app.asyncio, "sleep", return_value=None), \
             patch.object(app.time, "time", return_value=now):
            result = asyncio.run(app.run_keepalive_all())
        assert called == ["due"]
        assert result["refreshed_count"] == 1
        assert result["skipped_count"] == 1
    finally:
        app.store, app.CFG = original_store, original_cfg


def test_keepalive_refreshes_missing_quota_without_waiting_for_session_expiry():
    now = 1_900_000_000
    original_store, original_cfg = app.store, app.CFG
    class FakeStore:
        def list_accounts(self):
            return [{"id": "needs-quota", "label": "needs-quota", "enabled": True,
                     "expires_at": now + 72 * 3600, "last_keepalive": now - 60,
                     "ok": True}]
    app.store = FakeStore()
    app.CFG = SimpleNamespace(keepalive_disabled_accounts=False)
    called = []
    def fake_probe(aid, check_quota=False):
        called.append((aid, check_quota))
        return {"id": aid, "ok": True, "quota": {"found": True}}
    try:
        with patch.object(app, "_probe_account_sync", side_effect=fake_probe), \
             patch.object(app.asyncio, "sleep", return_value=None), \
             patch.object(app.time, "time", return_value=now):
            result = asyncio.run(app.run_keepalive_all())
        assert called == [("needs-quota", True)]
        assert result["refreshed"][0]["quota_refreshed"] is True
    finally:
        app.store, app.CFG = original_store, original_cfg


def test_single_keepalive_refreshes_stale_quota():
    original_store = app.store
    original_probe = app._probe_account_sync
    class FakeStore:
        def get_account(self, aid):
            return {"id": aid, "enabled": True}
    calls = []
    app.store = FakeStore()
    app._probe_account_sync = lambda aid, check_quota=False: calls.append((aid, check_quota)) or {"id": aid, "ok": True}
    try:
        result = asyncio.run(app.trigger_keepalive_single("stale", None))
        assert result["ok"] is True
        assert calls == [("stale", True)]
    finally:
        app.store = original_store
        app._probe_account_sync = original_probe


if __name__ == "__main__":
    test_maintenance_selection_does_not_count_as_use()
    test_keepalive_only_runs_when_due()
    test_keepalive_refreshes_missing_quota_without_waiting_for_session_expiry()
    test_single_keepalive_refreshes_stale_quota()
    print("PASS: maintenance use tracking and keepalive cadence")
