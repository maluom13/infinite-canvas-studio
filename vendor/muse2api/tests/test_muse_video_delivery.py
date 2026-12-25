"""Offline regressions for MUSE page readiness and video delivery waits."""
import ast
import importlib.util
import json
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
spec = importlib.util.spec_from_file_location("muse_engine_candidate", ROOT / "engine.py")
engine_module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(engine_module)

tree = ast.parse((ROOT / "engine.py").read_text(encoding="utf-8"))
method = next(n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == "_wait_ws_ready")
expression = next(n.args[0].value for n in ast.walk(method)
                  if isinstance(n, ast.Call) and isinstance(n.func, ast.Attribute) and n.func.attr == "js")

for name, connecting, hydrated, disabled, expected in (
        ("empty_connected", False, True, False, "ready"),
        ("connecting", True, True, False, "connecting"),
        ("hydrating", False, False, False, "hydrating"),
        ("disabled_input", False, True, True, "input-disabled")):
    script = """const c=%s;const ta={disabled:c.disabled};const document={readyState:'complete',body:{innerText:c.connecting?'Connecting...':''},querySelector:s=>s==='textarea'?ta:s==='[data-hatch-shell-hydration-state]'?{getAttribute:()=>c.hydrated?'hydrated':'server'}:null};console.log(%s);""" % (
        json.dumps(dict(connecting=connecting, hydrated=hydrated, disabled=disabled)), expression)
    result = subprocess.check_output(["node", "-e", script], text=True).strip()
    assert result == expected, (name, result, expected)

with tempfile.TemporaryDirectory() as profile:
    engine = engine_module.MuseEngine(SimpleNamespace(profile_dir=profile, login_wait=2))
    clock = [0.0]
    engine_module.time = SimpleNamespace(time=lambda: clock[0], sleep=lambda n: clock.__setitem__(0, clock[0] + n))
    engine.page = SimpleNamespace(js=lambda _: json.dumps({
        "cnt": 0, "txt": "", "stop": True, "tail": "Still sending"}))
    engine.attachments = lambda: []
    try:
        engine._wait_attachment("", 60, "video")
    except engine_module.MuseGenerationError as exc:
        assert "未成功送达" in str(exc)
        assert clock[0] < 32, clock[0]
    else:
        raise AssertionError("undelivered video request waited for the full timeout")

print("PASS: composer readiness and undelivered video fast-fail")


class FakeClock:
    def __init__(self):
        self.now = 0.0
    def time(self):
        return self.now
    def sleep(self, seconds):
        self.now += seconds


def wait_case(states, timeout=600, expect="video"):
    clock = FakeClock()
    calls = {"n": 0}
    def js(_script):
        index = min(calls["n"], len(states) - 1)
        calls["n"] += 1
        state = dict(states[index])
        state.setdefault("cnt", 0)
        state.setdefault("txt", "")
        state.setdefault("stop", False)
        state.setdefault("tail", "")
        state.setdefault("path", "/thread/new")
        return json.dumps(state)
    page = SimpleNamespace(js=js)
    e = engine_module.MuseEngine(SimpleNamespace(profile_dir=tempfile.gettempdir()))
    e.page = page
    e.attachments = lambda: []
    e._scroll_bottom = lambda: None
    with patch.object(engine_module, "time", clock):
        return e._wait_attachment("", timeout, expect)


refusal = "视频没生成成功：你这个账号所在的国家/地区目前不支持视频生成，这是持续限制。"
try:
    wait_case([
        {"stop": True, "tail": "正在处理", "path": "/thread/new"},
        {"stop": False, "tail": refusal, "path": "/thread/new"},
    ])
except engine_module.MuseModelRefusalError as exc:
    assert refusal in str(exc), str(exc)
else:
    raise AssertionError("explicit region refusal was not returned promptly")

# Generic page chrome containing region/video words is not sufficient evidence.
assert engine_module.MuseEngine._media_refusal_text(
    "Settings\\nRegion: US\\nVideo", "video") == ""

# A completed submission that remains idle on /thread/new stops before 600s,
# but only after the Stop lifecycle and a long quiet period.
try:
    wait_case([
        {"stop": True, "tail": "", "path": "/thread/new"},
        {"stop": False, "tail": "", "path": "/thread/new"},
    ])
except engine_module.MuseGenerationError as exc:
    assert "未建立视频任务线程" in str(exc), str(exc)
else:
    raise AssertionError("idle /thread/new task waited for full timeout")

# No observed submission lifecycle must not trigger the early no-thread error.
assert wait_case([{"stop": False, "tail": "", "path": "/thread/new"}], timeout=20) is None
print("PASS: explicit refusal propagated; idle no-thread stopped; normal wait preserved")


def recovery_case(*, active=False, disconnected=False, result=False, redirect=False, old=False):
    clock = FakeClock()
    reloads, events = [], []
    thread = "https://muse.ai/thread/shot-17"
    def js(script):
        if script == "location.origin + location.pathname":
            return thread + "-other" if reloads and redirect else thread
        return json.dumps({"path": "/thread/shot-17", "cnt": 1, "stop": active or clock.now < 10,
                           "tail": "连接错误" if disconnected else ""})
    def send(method, params):
        assert method == "Page.reload" and params == {}
        reloads.append(clock.now)
    e = engine_module.MuseEngine(SimpleNamespace(profile_dir=tempfile.gettempdir()))
    e.page = SimpleNamespace(js=js, send=send)
    e._scroll_bottom = lambda: None
    e._debug_dump = lambda *_: None
    e._click_send = lambda: (_ for _ in ()).throw(AssertionError("unexpected resend"))
    e.attachments = lambda: [{"src": "clip.mp4", "w": 640, "h": 360}] if result and reloads else []
    with patch.object(engine_module, "time", clock):
        try:
            hit = e._wait_attachment("", 600, "video", base_att_cnt=int(old),
                                     on_stage=lambda key, *_: events.append(key))
        except engine_module.MuseRetrievalError:
            assert redirect
            hit = None
    assert len(reloads) == (0 if old or (active and not disconnected) else 1)
    assert events == ["recover"] * len(reloads)
    assert not reloads or reloads[0] >= 180
    assert clock.now < 601
    assert bool(hit) == (result and not redirect)


recovery_case(result=True)
recovery_case(result=True, active=True, disconnected=True)
recovery_case(result=True, redirect=True)
recovery_case(active=True)
recovery_case(old=True)
recovery_case()
print("PASS: single same-thread recovery, no resend, no deadline extension")

for count, matches in [("0", True), ("1", True), ("0", False), (None, True)]:
    e = engine_module.MuseEngine(SimpleNamespace(profile_dir=tempfile.gettempdir()))
    def composer(script):
        if script == e._USER_COUNT_JS:
            return count
        if "?.value ===" in script:
            return matches
        return json.dumps({"path": "/thread/new", "cnt": 0, "stop": False})
    e.page = SimpleNamespace(js=composer)
    e._scroll_bottom = lambda: None
    e.attachments = lambda: []
    e._composer_unsent = lambda: "提示词"
    with patch.object(engine_module, "time", FakeClock()), patch.object(e, "_click_send") as click:
        try:
            e._wait_attachment("", 65, "video", recovery={"prompt": "test"})
        except engine_module.MuseVideoUnsent:
            assert matches and count == "0"
            click.assert_called_once()
        else:
            assert not matches or count != "0"
            click.assert_not_called()
print("PASS: unsent requires matching draft and confirmed zero user messages")

# A previous card or an empty player can follow the new video in DOM order.
with tempfile.TemporaryDirectory() as directory:
    e = engine_module.MuseEngine(SimpleNamespace(profile_dir=directory, media_dir=directory))
    e._scroll_bottom = lambda: None
    e._agent_count = lambda: 0
    e._send = lambda prompt: "clicked"
    old = {"src": "blob:old", "vSrc": "blob:old", "hasVideo": True}
    new = {"src": "https://example.invalid/clip.MP4?sign=fixture", "w": 640, "h": 360}
    cover = {"src": "blob:cover", "tid": "presentation-video", "hasImg": True}
    e.extract_bytes = lambda src, expect: (b"fixture", "video/mp4", src)
    events = []
    with patch.object(e, "attachments", side_effect=[[old], [new, old, cover]]), \
            patch.object(e, "_full_video_src", side_effect=AssertionError("unnecessary viewer")), \
            patch.object(engine_module.time, "monotonic", return_value=0, create=True):
        result = e._generate_attached("test", "video", float("inf"), None, None, set(),
                                      lambda key, *_: events.append(key))
    assert events == ["submit", "retrieve"], events
    assert result["kind"] == "video" and Path(result["path"]).read_bytes() == b"fixture"
    print("PASS: signed video returned immediately ahead of unrelated old player and cover")
