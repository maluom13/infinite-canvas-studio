"""快捷登录回归测试。浏览器用例使用本地模拟页面，不发送登录请求。"""
import io
import json
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import get_muse_cookie as login


class LoginEmailTest(unittest.TestCase):
    def test_navigation_before_form(self):
        tabs = [{"type": "page", "url": login.SITE,
                 "webSocketDebuggerUrl": "ws://127.0.0.1:9333/devtools/page/test"}]
        for origin, expected in [("null", "wait"), ("https://other.example.org", "skip")]:
            with patch.object(login.urllib.request, "urlopen", return_value=io.StringIO(json.dumps(tabs))), \
                    patch.object(login, "WS") as ws:
                call = ws.return_value.call
                call.return_value = {"result": {"value": origin}}
                self.assertEqual(login.fill_login_email(9333, "test@example.org"), expected)
                call.assert_called_once_with("Runtime.evaluate", {"expression": "location.origin"})

    def test_delayed_button(self):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError:
            self.skipTest("浏览器测试需要 Playwright")
        chrome = login.find_chrome()
        if not chrome:
            self.skipTest("未安装浏览器")
        with sync_playwright() as driver:
            browser = driver.chromium.launch(executable_path=chrome, headless=True)
            page = browser.new_page()
            page.route("**/*", lambda route: route.fulfill(content_type="text/html", body="<body></body>"))
            page.goto(login.SITE)
            email = "test@example.org"
            for edit in (False, True):
                page.set_content('<input placeholder="手机号或邮箱"><button disabled onclick="window.clicks++">继续</button>')
                page.evaluate("""() => {
                    window.clicks = 0;
                    Object.defineProperty(document, "readyState", {value: "interactive", configurable: true});
                }""")
                self.assertEqual(page.evaluate(login.EMAIL_FORM, email), "wait")
                self.assertEqual(page.locator("input").input_value(), "")
                page.evaluate("delete document.readyState")
                self.assertEqual(page.evaluate(login.EMAIL_FORM, email), "pending")
                self.assertEqual(page.locator("input").input_value(), email)
                if edit:
                    page.locator("input").fill("changed@example.org")
                for _ in range(2):
                    page.evaluate("""() => {
                        const button = document.querySelector('button');
                        button.disabled = true;
                        button.disabled = false;
                    }""")
                self.assertEqual(page.evaluate("window.clicks"), 0 if edit else 1)
            page.set_content('<input autocomplete="one-time-code" placeholder="邮箱验证码">')
            self.assertEqual(page.evaluate(login.EMAIL_FORM, email), "skip")
            self.assertEqual(page.locator("input").input_value(), "")
            browser.close()


if __name__ == "__main__":
    unittest.main()
