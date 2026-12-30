"""离线验证登录、工作模式、下载和音频校验，不连接真实账号。"""
import asyncio
import base64
import importlib.util
import io
import json
import tempfile
import wave
from pathlib import Path
from types import SimpleNamespace

from playwright.async_api import async_playwright

spec = importlib.util.spec_from_file_location("doubao", Path(__file__).with_name("doubao-generate.py"))
db = importlib.util.module_from_spec(spec)
spec.loader.exec_module(db)


async def main():
    with tempfile.TemporaryDirectory() as folder:
        db.CHAT_URL = "https://voice.test/chat/"
        db.ROOT = db.MEDIA = db.JOBS = Path(folder)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as out:
            out.setparams((1, 2, 16000, 0, "NONE", ""))
            out.writeframes(bytes(16000))
        async with async_playwright() as playwright:
            browser = await playwright.chromium.launch(channel="chrome", headless=True)
            context = await browser.new_context()
            for case in ("success", "invalid_audio", "logged_out", "no_work"):
                events = []
                async def route(request):
                    path = request.request.url
                    if not path.endswith("/chat/"):
                        return await request.abort()
                    audio = base64.b64encode(buf.getvalue() if case == "success" else b"<html>error</html>").decode()
                    control = "" if case == "no_work" else '<button onclick="start()">工作</button>'
                    if case == "logged_out":
                        control += "<button>登录</button>"
                    await request.fulfill(content_type="text/html", body='<meta charset="utf-8">' + control + """
                        <textarea data-testid="chat_input_input"></textarea><section></section>
                        <script>
                        function start() {document.querySelector("section").textContent = "随时开工"}
                        document.querySelector("textarea").onkeydown = e => {
                            if (e.key !== "Enter") return;
                            console.log(document.querySelector("section").textContent + e.target.value);
                            document.querySelector("section").innerHTML = `
                                <article data-testid="receive_message">
                                  <div data-testid="super-task-product">无关文件.pdf<button aria-label="下载" onclick="console.log('wrong')"></button></div>
                                  <div data-testid="super-task-product">原声.wav<button aria-label="下载" onclick="document.querySelector('a').click()"></button></div>
                                  <a href="data:audio/wav;base64,VOICE_DATA" onclick="console.log('download')" download="voice.wav"></a>
                                </article>`;
                        }
                        </script>""".replace("VOICE_DATA", audio))
                await context.route("**/*", route)
                context.on("console", log := lambda message: events.append(message.text))
                await db.run_voice(context, SimpleNamespace(timeout=10, job=case, prompt="铃响了。"))
                context.remove_listener("console", log)
                await context.unroute("**/*", route)
                job = json.loads((db.JOBS / f"{case}.json").read_text(encoding="utf-8"))
                assert (job["status"] == "done") == (case == "success"), job
                assert events == ([] if case in ("logged_out", "no_work") else ["随时开工铃响了。", "download"]), events
                if case == "success":
                    assert (db.MEDIA / job["file"]).stat().st_size > 0
                if case == "logged_out":
                    assert json.loads((db.ROOT / "status.json").read_text(encoding="utf-8"))["state"] == "expired"
                print(case, "通过")
            await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
