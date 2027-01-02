"""只在豆包专用浏览器里等待本人登录，确认后原子替换本机登录态。"""

import asyncio
import json
import os
import tempfile
import time
from contextlib import suppress
from pathlib import Path

ROOT = Path(os.environ.get("DOUBAO_HOME") or os.path.join(os.environ.get("CANVAS_DATA_ROOT", "D:/CodexData/.codex/infinite-canvas"), "doubao"))
PROFILE = ROOT / "profile"
SESSION = ROOT / "session.json"
STATUS = ROOT / "status.json"
LOGIN_URL = "https://www.doubao.com/chat/"


def save_json(target: Path, data: dict) -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=ROOT, prefix=target.name, delete=False) as file:
        temporary = Path(file.name)
    try:
        temporary.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)


def write_status(state: str, message: str, code: str = "") -> None:
    data = {"state": state, "message": message, "at": int(time.time()), "pid": os.getpid()}
    if code:
        data["code"] = code
    save_json(STATUS, data)


def has_session(cookies) -> bool:
    """避免把游客、空值或其他站点的同名凭据当作成功登录。"""
    now = time.time()
    for cookie in cookies:
        if cookie.get("name") != "sessionid" or not cookie.get("value"):
            continue
        domain = str(cookie.get("domain", "")).lower().lstrip(".")
        if domain != "doubao.com" and not domain.endswith(".doubao.com"):
            continue
        expires = cookie.get("expires")
        if expires is None or expires < 0 or expires > now:
            return True
    return False


async def launch(p):
    # 登录桥接已关闭生成用的后台窗口。仅启动专用配置，不接管同端口的其他浏览器。
    options = dict(headless=False, viewport=None, args=["--window-position=0,0"])
    binary = os.environ.get("DOUBAO_CHROME", "").strip().strip('"')
    if binary and Path(binary).is_file() and os.access(binary, os.X_OK):
        return await p.chromium.launch_persistent_context(str(PROFILE), executable_path=binary, **options)
    try:
        return await p.chromium.launch_persistent_context(str(PROFILE), channel="chrome", **options)
    except Exception:
        return await p.chromium.launch_persistent_context(str(PROFILE), channel="msedge", **options)


async def login(context, timeout_error) -> int:
    page = context.pages[0] if context.pages else await context.new_page()
    closed = "登录窗口已关闭，还没有完成登录。"
    visible = False
    try:
        await page.bring_to_front()
        if page.is_closed():
            write_status("closed", closed)
            return 0
        write_status("waiting", "请在弹出的窗口里登录豆包，检测到登录后窗口会自动关闭。")
        print("DOUBAO_LOGIN_VISIBLE", flush=True)
        visible = True
        try:
            await page.goto(LOGIN_URL, wait_until="domcontentloaded", timeout=60000)
        except timeout_error:
            write_status("waiting", "豆包页面加载较慢，请在窗口里刷新或直接完成登录。")
        deadline = time.time() + 900
        while time.time() < deadline:
            if page.is_closed():
                write_status("closed", closed)
                return 0
            if has_session(await context.cookies()):
                state = await context.storage_state()
                if not has_session(state.get("cookies", [])):
                    write_status("error", "登录状态未确认，请重新登录豆包。")
                    return 1
                save_json(SESSION, state)
                write_status("done", "豆包登录成功。")
                await asyncio.sleep(1.5)
                return 0
            await asyncio.sleep(3)
        write_status("timeout", "等待登录超时，请重新点击「登录豆包」。")
        return 0
    except Exception:
        if page.is_closed():
            write_status("closed", closed)
            return 0
        if not visible:
            raise
        write_status("error", "豆包登录未完成，请检查网络和本机数据目录是否可写。")
        return 1


async def main() -> int:
    code = "runtime"
    try:
        from playwright.async_api import TimeoutError as PlaywrightTimeoutError
        from playwright.async_api import async_playwright

        async with async_playwright() as p:
            code = "browser"
            context = await launch(p)
            try:
                return await login(context, PlaywrightTimeoutError)
            finally:
                with suppress(Exception):
                    await context.close()
    except Exception:
        message = "豆包登录组件缺失或启动失败，请修复登录组件后重试。" if code == "runtime" else "无法打开豆包登录窗口，请检查浏览器是否安装、是否被占用。"
        with suppress(OSError):
            write_status("error", message, code)
        return 1


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
