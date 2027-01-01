"""Open only the selected local Muse session in an isolated, temporary Edge window."""
import json
import sys
from pathlib import Path


def main():
    from playwright.sync_api import sync_playwright, Error
    records = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8-sig"))
    account = next((a for a in records if a["id"] == sys.argv[2]), None)
    if not account or not account.get("cookies", {}).get("hatch_sess"):
        print("missing", flush=True)
        return
    proxy = account.get("proxy") or {}
    options = {}
    if proxy.get("server") and proxy.get("enabled", True):
        options["proxy"] = {k: proxy[k] for k in ("server", "username", "password") if proxy.get(k)}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="msedge", headless=False, **options)
        context = browser.new_context(no_viewport=True)
        context.add_cookies([dict(name=k, value=v, secure=True, httpOnly=k=="hatch_sess",
                                  **({"url":"https://muse.ai/"} if k.startswith("__Host-") else {"domain":".muse.ai","path":"/"}))
                             for k, v in account["cookies"].items() if v])
        page = context.new_page()
        page.bring_to_front()
        try:
            page.goto("https://muse.ai/", wait_until="commit", timeout=15000)
            print("opened", flush=True)
        except Error:
            print("network", flush=True)
        while browser.is_connected() and context.pages:
            try:
                context.pages[0].wait_for_timeout(600)
            except Error:
                break


if __name__ == "__main__":
    try:
        main()
    except Exception:
        print("failed", flush=True)
