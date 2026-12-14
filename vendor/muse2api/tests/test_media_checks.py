"""Run with the Muse venv. No account, network request or generation required."""
import os
import sys
import tempfile
import threading
import time
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as home:
    os.environ["MUSE2API_HOME"] = home
    import app

    accounts = [dict(id=str(i)) for i in range(5)]
    gate = threading.Barrier(5)
    def concurrent(prompt, kind, timeout, account_id, **kwargs):
        with app.GEN_LOCK:
            gate.wait(timeout=3)
            return dict(kind=kind, size=100, filename="demo"), account_id

    with patch.object(app.store, "list_accounts", return_value=accounts), patch.object(app, "_run_generation", side_effect=concurrent):
        jobs = [dict(id=a["id"], kind="image") for a in accounts]
        app._test_media_batch(jobs)
        assert all(j["status"] == "done" for j in jobs), jobs
        accounts[0]["enabled"] = False
        assert app.GEN_LOCK.limit == 4

    barrier = threading.Barrier(2)
    def generate(prompt, kind, timeout, account_id, on_acquired, on_progress):
        on_acquired()
        if kind == "image" and not barrier.broken:
            barrier.wait(timeout=3)
        on_progress(25)
        if account_id == "a" and kind == "video":
            raise RuntimeError("video failed")
        return dict(kind=kind, size=100, filename="demo"), account_id

    with patch.object(app.store, "list_accounts", return_value=[dict(id="a"), dict(id="b")]), \
         patch.object(app, "_run_generation", side_effect=generate) as run, \
         patch.object(app.CFG, "max_concurrency", 2):
        def start(payload):
            jobs = app.start_media_tests(payload)
            for _ in range(500):
                if all(j["status"] in ("done", "failed") for j in jobs):
                    return jobs
                time.sleep(.01)
            raise AssertionError("worker timed out")
        rows = start(dict(ids=["a", "b", "a"], mode="both"))
        assert [row["status"] for row in rows] == ["done", "failed", "done", "done"]
        assert sorted([(c.kwargs["account_id"], c.args[1]) for c in run.call_args_list], key=lambda pair: pair[0]) == [
            ("a", "image"), ("a", "video"), ("b", "image"), ("b", "video")]
        assert all(row["stage"] == "生成中 25%" for row in rows)
        barrier.abort()
        for kind in ("image", "video"):
            rows = start(dict(ids=["b"], mode=kind))
            assert len(rows) == 1 and rows[0]["kind"] == kind and rows[0]["status"] == "done"
        try:
            app.start_media_tests(dict(ids=["missing"], mode="both"))
        except app.HTTPException as error:
            assert error.status_code == 400
        else:
            raise AssertionError("unavailable account accepted")
print("media test routing passed")
