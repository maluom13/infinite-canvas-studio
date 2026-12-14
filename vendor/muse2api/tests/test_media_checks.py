"""Run with the Muse venv. No account, network request or generation required."""
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with tempfile.TemporaryDirectory() as home:
    os.environ["MUSE2API_HOME"] = home
    import app

    def generate(prompt, kind, timeout, account_id):
        if account_id == "a" and kind == "video":
            raise RuntimeError("video failed")
        return dict(kind=kind, size=100, filename="demo"), account_id

    with patch.object(app.store, "list_accounts", return_value=[dict(id="a"), dict(id="b")]), \
         patch.object(app, "_run_generation", side_effect=generate) as run, \
         patch.object(app.threading.Thread, "start", lambda thread: thread.run()):
        rows = app.start_media_tests(dict(ids=["a", "b", "a"], mode="both"))
        assert [row["status"] for row in rows] == ["done", "failed", "done", "done"]
        assert [(c.kwargs["account_id"], c.args[1]) for c in run.call_args_list] == [
            ("a", "image"), ("a", "video"), ("b", "image"), ("b", "video")]
        for kind in ("image", "video"):
            rows = app.start_media_tests(dict(ids=["b"], mode=kind))
            assert len(rows) == 1 and rows[0]["kind"] == kind and rows[0]["status"] == "done"
        try:
            app.start_media_tests(dict(ids=["missing"], mode="both"))
        except app.HTTPException as error:
            assert error.status_code == 400
        else:
            raise AssertionError("unavailable account accepted")
print("media test routing passed")
