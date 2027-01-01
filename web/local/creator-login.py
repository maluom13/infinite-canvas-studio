"""Keep each creator login in its own browser profile. Never submit a post."""
import asyncio
import sys
from pathlib import Path
from urllib.parse import urlsplit

urls = {
    "xiaohongshu": "https://creator.xiaohongshu.com/publish/publish?from=homepage&target=video",
    "bilibili": "https://member.bilibili.com/platform/upload/video/frame",
}


async def open_creator(platform, root):
    url = urls[platform]
    folder = Path(root) / "accounts" / platform
    folder.mkdir(parents=True, exist_ok=True)
    state = folder / "creator-state"
    state.write_text("waiting")
    try:
        from playwright.async_api import async_playwright, Error, TimeoutError
        async with async_playwright() as pw:
            context = await pw.chromium.launch_persistent_context(
                str(folder / "creator-edge"), channel="msedge", headless=False)
            page = context.pages[0] if context.pages else await context.new_page()
            await page.bring_to_front()
            try:
                await page.goto(url, wait_until="domcontentloaded", timeout=45000)
            except TimeoutError:
                pass
            ready = False
            while context.pages:
                for tab in context.pages:
                    current = urlsplit(tab.url)
                    if current.hostname == "passport.bilibili.com" and platform == "bilibili" and ready:
                        state.write_text("waiting")
                        ready = False
                    if current.hostname != urlsplit(url).hostname or current.scheme != "https":
                        continue
                    try:
                        if "login" in current.path:
                            if ready:
                                state.write_text("waiting")
                                ready = False
                        elif not ready and ("upload" in current.path or "publish" in current.path) and any([await frame.locator('input[type=file]').count()
                                               for frame in tab.frames if urlsplit(frame.url).hostname == current.hostname]):
                            state.write_text("ready")
                            ready = True
                    except Error:
                        continue
                await asyncio.sleep(2)
            await context.close()
    except Exception:
        state.write_text("error")
        raise


if __name__ == "__main__":
    asyncio.run(open_creator(sys.argv[1], sys.argv[2]))
