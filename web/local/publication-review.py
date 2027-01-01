"""Open the creator console with a read-only copy of the local publisher session."""
import asyncio
import json
from pathlib import Path
import sys

from playwright.async_api import async_playwright


CONSOLES = {
    "douyin": "https://creator.douyin.com/creator-micro/home",
    "kuaishou": "https://cp.kuaishou.com/",
    "tencent": "https://channels.weixin.qq.com/",
}


async def open_console(platform):
    url = CONSOLES[platform]
    session = json.loads(Path("cookies", f"{platform}_default.json").read_text(encoding="utf-8-sig"))
    if isinstance(session, list):
        session = {"cookies": session, "origins": []}
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(channel="msedge", headless=False)
        closed = asyncio.Event()
        browser.on("disconnected", lambda *_: closed.set())
        context = await browser.new_context(storage_state=session, no_viewport=True)
        context.on("close", lambda *_: closed.set())
        page = await context.new_page()
        page.on("close", lambda *_: closed.set() if not context.pages else None)
        context.on("page", lambda p: p.on("close", lambda *_: closed.set() if not context.pages else None))
        await page.goto(url, wait_until="commit")
        print("READY", flush=True)
        await closed.wait()


if __name__ == "__main__":
    try:
        asyncio.run(open_console(sys.argv[1]))
    except Exception:
        # Never write the session or browser diagnostics to the canvas.
        sys.exit(1)
