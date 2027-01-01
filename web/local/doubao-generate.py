"""独立豆包生成：连接常驻的豆包浏览器窗口，走网页自动生成图片、视频或配音。

- 浏览器由画布桥接启动并保持打开（见 doubao-bridge.ts），登录态在 doubao/profile；
- 遇到豆包人机验证时把状态写成 verify，等用户在窗口里完成后自动继续；
- 只写自己的 jobs/<id>.json 与 media/，不碰 Muse。
"""

import argparse
import asyncio
import base64
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path

from playwright.async_api import Error as PlaywrightError, async_playwright

ROOT = Path(os.environ.get("DOUBAO_HOME") or os.path.join(os.environ.get("CANVAS_DATA_ROOT", "D:/CodexData/.codex/infinite-canvas"), "doubao"))
JOBS = ROOT / "jobs"
MEDIA = ROOT / "media"
CDP = os.environ.get("DOUBAO_CDP", "http://127.0.0.1:19402")
CHAT_URL = "https://www.doubao.com/chat/"
CAPTCHA_HINT = "请选择所有符合上文描述的图片"
ERROR_HINTS = ("服务访问频繁", "访问过于频繁", "请求过于频繁", "今日生成次数", "生成失败", "内容不合规")


def write_job(job_id: str, **fields) -> None:
    JOBS.mkdir(parents=True, exist_ok=True)
    path = JOBS / f"{job_id}.json"
    current = {}
    if path.exists():
        try:
            current = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            current = {}
    current.update(fields)
    current["updatedAt"] = int(time.time() * 1000)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps(current, ensure_ascii=False), encoding="utf-8")
    os.replace(temporary, path)


async def open_chat(context):
    page = None
    for candidate in context.pages:
        if "doubao.com" in candidate.url:
            page = candidate
            break
    if page is None:
        page = await context.new_page()
    # 默认静默后台执行，不抢前台窗口焦点
    # 每次回到空白对话页：技能入口（图像生成/视频生成）只在首页出现，历史会话里没有
    await page.goto(CHAT_URL, wait_until="domcontentloaded", timeout=60000)
    await page.wait_for_timeout(1500)
    return page


async def collect_media(page):
    """返回页面上非图标、非弹窗内的图片/视频。"""
    return await page.evaluate(
        """() => {
            const inModal = (el) => Boolean(el.closest('[role="dialog"], .dbd-modal, [class*="modal"]'));
            const images = [...document.querySelectorAll('img')]
                .filter((img) => (img.naturalWidth || 0) >= 300 && !inModal(img) && !/icon|avatar|emoji/i.test(img.src))
                .map((img) => img.currentSrc || img.src)
                .filter(Boolean);
            const videos = [...document.querySelectorAll('video')]
                .filter((video) => !inModal(video))
                .map((video) => video.currentSrc || video.src || video.querySelector('source')?.src)
                .filter(Boolean);
            return { images: images.slice(-6), videos: videos.slice(-3), text: document.body.innerText.slice(-400) };
        }"""
    )


async def find_video_src(context):
    """视频卡片要先点开才有 <video>；可能开在新标签页，所以遍历所有页面。"""
    for candidate in reversed(context.pages):
        try:
            values = await candidate.evaluate(
                "[...document.querySelectorAll('video')].map(v => v.currentSrc || v.src).filter(Boolean)"
            )
        except Exception:
            values = []
        if values:
            return values[-1]
    return None


async def open_video_card(page, context):
    card = page.locator('[class*="block-video"]').last
    if await card.count() == 0:
        return None
    try:
        await card.locator("img").first.click(force=True)
    except Exception:
        try:
            await card.click(force=True)
        except Exception:
            return None
    for _ in range(15):
        await asyncio.sleep(2)
        source = await find_video_src(context)
        if source:
            return source
    return None


async def save_media(context, url: str, target: Path) -> None:
    if url.startswith("data:"):
        header, _, payload = url.partition(",")
        if ";base64" in header:
            target.write_bytes(base64.b64decode(payload))
        else:
            import urllib.parse

            target.write_bytes(urllib.parse.unquote_to_bytes(payload))
        return
    if url.startswith("blob:"):
        # blob: 只能页面内读，转成 base64 再落盘
        data = await context.pages[0].evaluate(
            """async (src) => {
                const response = await fetch(src);
                const buffer = await response.arrayBuffer();
                let binary = '';
                const bytes = new Uint8Array(buffer);
                for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
                return btoa(binary);
            }""",
            url,
        )
        target.write_bytes(base64.b64decode(data))
        return
    # 豆包的视频地址是短效 CDN，下载大文件经常超过 2 分钟。
    # 放宽到 5 分钟并重试 2 次，避免「视频已生成却卡在下载」被误判成生成失败。
    last_error = None
    for attempt in range(3):
        try:
            response = await context.request.get(url, timeout=300000)
            if not response.ok:
                raise RuntimeError(f"下载生成结果失败（HTTP {response.status}）")
            target.write_bytes(await response.body())
            return
        except Exception as error:
            last_error = error
            if attempt < 2:
                await asyncio.sleep(2 + attempt * 3)
    raise RuntimeError(f"下载生成结果失败（已重试 2 次）：{last_error}")


def guess_ext(url: str, fallback: str) -> str:
    match = re.search(r"\.(png|jpe?g|webp|mp4)(?:\?|~|$)", url, re.I)
    if match:
        ext = match.group(1).lower()
        return "jpg" if ext == "jpeg" else ext
    return fallback


def sniff_ext(path: Path) -> str:
    """按文件头纠正扩展名，避免把 webp/jpg 存成 .png 后浏览器解不出来。"""
    try:
        head = path.read_bytes()[:16]
    except Exception:
        return ""
    if head.startswith(b"\x89PNG"):
        return "png"
    if head.startswith(b"\xff\xd8"):
        return "jpg"
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return "mp4"
    return ""


async def upload_reference_image(page, image_path: str) -> bool:
    """把参考图上传到豆包输入框。豆包视频生成必须先有图，否则只会提示补图。"""
    path = Path(image_path)
    if not path.exists():
        return False
    # 豆包上传控件通常是隐藏的 input[type=file]，用 set_input_files 不受可见性限制
    inputs = page.locator('input[type="file"]')
    count = await inputs.count()
    errors = []
    for i in range(count):
        try:
            await inputs.nth(i).set_input_files(str(path))
            await page.wait_for_timeout(1200)
            return True
        except Exception as error:
            errors.append(str(error)[:80])
    # 记录诊断信息：是「页面没有上传控件」还是「有但传不进去」
    upload_reference_image.last_error = f"找到 {count} 个上传控件" + (f"：{errors[0]}" if errors else "")
    return False


IMAGE_SKILLS = ("图像生成", "图片生成", "生成图片", "AI 绘画", "AI生图", "画图")
VIDEO_SKILLS = ("视频生成", "生成视频", "AI 视频", "AI视频", "图生视频")


async def find_input_box(page):
    """兼容豆包不同版本输入框（ProseMirror / textarea / contenteditable）。"""
    for selector in ('textarea[data-testid="chat_input_input"]', "div.ProseMirror", "textarea", '[contenteditable="true"]'):
        loc = page.locator(selector).first
        try:
            if await loc.is_visible():
                return loc
        except Exception:
            continue
    loc = page.locator('textarea[data-testid="chat_input_input"], div.ProseMirror, textarea, [contenteditable="true"]').first
    await loc.wait_for(state="visible", timeout=12000)
    return loc


async def select_skill_or_fallback(page, kind: str) -> bool:
    """尝试点击豆包首页的技能按钮；找不到时返回 False，由调用方改用对话指令兜底。"""
    labels = IMAGE_SKILLS if kind == "image" else VIDEO_SKILLS
    deadline = time.time() + 10
    while time.time() < deadline:
        for label in labels:
            for exact in (True, False):
                try:
                    chip = page.get_by_text(label, exact=exact).first
                    if await chip.is_visible():
                        await chip.click()
                        await page.wait_for_timeout(1200)
                        return True
                except Exception:
                    continue
        # 偶发落在历史对话页，尝试点「新对话」回到技能首页
        try:
            new_chat = page.get_by_text("新对话", exact=True).first
            if await new_chat.is_visible():
                await new_chat.click()
                await page.wait_for_timeout(800)
        except Exception:
            pass
        await asyncio.sleep(0.6)
    return False


LOGIN_HINTS = ("扫码登录", "手机号登录", "验证码登录", "登录后继续", "请先登录", "立即登录")


async def is_logged_out(page) -> bool:
    """检测豆包是否已掉登录态（URL 带 from_logout 或页面出现登录弹窗）。"""
    if "from_logout" in (page.url or ""):
        return True
    try:
        modal_text = await page.evaluate(
            """() => {
                const dialogs = [...document.querySelectorAll('[role="dialog"], .dbd-modal, [class*="modal"], [class*="login"]')];
                return dialogs.map((el) => el.innerText || '').join(' ').slice(0, 600);
            }"""
        )
        if any(hint in modal_text for hint in LOGIN_HINTS):
            return True
    except Exception:
        pass
    return False


def save_voice(source: Path, target: Path) -> None:
    """只接受本次下载的独立音频。拒绝网页、播放清单和带画面的视频。"""
    formats = ["-protocol_whitelist", "file", "-format_whitelist", "mp3,wav,flac,ogg,mov,aac,matroska,webm"]
    info = subprocess.run(
        [os.environ.get("CANVAS_FFPROBE", "ffprobe"), "-v", "error", *formats,
         "-show_entries", "stream=codec_type", "-of", "json", str(source)],
        capture_output=True, check=True,
    )
    if [s["codec_type"] for s in json.loads(info.stdout).get("streams", [])] != ["audio"]:
        raise ValueError("未收到单独的音频文件")
    output = source.parent / "voice.mp3"
    subprocess.run(
        [os.environ.get("CANVAS_FFMPEG", "ffmpeg"), "-nostdin", "-v", "error", *formats,
         "-i", str(source), "-map", "0:a:0", "-map_metadata", "-1", "-c:a", "libmp3lame", "-q:a", "2", str(output)],
        capture_output=True, check=True,
    )
    if not output.stat().st_size:
        raise ValueError("音频内容为空")
    output.replace(target)


class VoiceLoginRequired(Exception):
    pass


async def voice_chat(page, args):
    """在独立新对话只发送一次台词，只点本次回复里的音频下载入口。"""
    await page.goto(CHAT_URL, wait_until="domcontentloaded", timeout=60000)
    await find_input_box(page)
    login = page.get_by_text("登录", exact=True).first
    if await login.is_visible() or await is_logged_out(page):
        raise VoiceLoginRequired()
    # 普通对话只返回文字建议。先确认工作模式已加载，再发送台词。
    work = page.get_by_role("button", name="工作", exact=True).first
    if not await work.is_visible():
        raise RuntimeError("当前豆包页面未提供「工作」模式，未发送台词。可导入已下载的音频。")
    await work.click()
    await page.get_by_text("随时开工", exact=True).first.wait_for(state="visible")
    box = page.locator('div.ProseMirror:visible, textarea[data-testid="chat_input_input"]:visible, [contenteditable="true"]:visible').first
    replies = page.locator('[data-testid="receive_message"]')
    if await replies.count():
        raise RuntimeError("没有打开空白工作对话，未发送台词。")
    await box.fill(args.prompt)
    await box.press("Enter")
    write_job(args.job, status="running", message="台词已提交，等待豆包返回音频…")
    await receive_voice(page, args)


async def receive_voice(page, args):
    login = page.get_by_text("登录", exact=True).first
    replies = page.locator('[data-testid="receive_message"]')
    download = None
    clicked = False
    def received(item):
        nonlocal download
        if clicked and not download:
            download = item
    page.on("download", received)
    while not download:
        if await login.is_visible() or await is_logged_out(page):
            raise VoiceLoginRequired()
        if await page.get_by_text(CAPTCHA_HINT, exact=False).first.is_visible():
            raise RuntimeError("豆包要求人工验证，请打开豆包完成验证后核对原对话。")
        if not clicked and await replies.count():
            scope = replies.last
            card = scope.locator('[data-testid="super-task-product"]').filter(
                has_text=re.compile(r"\.(?:wav|mp3|ogg|flac|m4a|aac|opus|webm)\b", re.I))
            button = card.get_by_role("button", name="下载", exact=True).first
            if await button.is_visible():
                clicked = True
                await button.click()
                write_job(args.job, status="running", message="正在接收并检查豆包配音…")
            elif re.search("无法直接生成音频|暂不支持配音|无法生成配音|配音失败|今日配音次数已用完|没办法直接生成并输出", await scope.inner_text()):
                raise RuntimeError("豆包未生成音频，请检查原对话是否支持配音，或将豆包导出的音频导入画布。")
        if not download:
            await asyncio.sleep(0.6)
    with tempfile.TemporaryDirectory(dir=MEDIA) as directory:
        source = Path(directory) / "download"
        try:
            await download.save_as(str(source))
        except PlaywrightError:
            raise RuntimeError("豆包已返回音频，但下载没有完成。请从原工作对话下载，再点「导入已有音频」，无需重新配音。") from None
        target = MEDIA / f"{args.job}.mp3"
        await asyncio.to_thread(save_voice, source, target)
    write_job(args.job, status="done", message="豆包配音完成", file=target.name)


async def run_voice(context, args):
    page = await context.new_page()
    try:
        await asyncio.wait_for(voice_chat(page, args), timeout=args.timeout)
    except VoiceLoginRequired:
        message = "豆包网页登录已失效，请在画布的豆包设置中重新登录。"
        (ROOT / "status.json").write_text(json.dumps({"state": "expired", "message": message, "at": time.time()}), encoding="utf-8")
        write_job(args.job, status="failed", message=message)
    except asyncio.TimeoutError:
        write_job(args.job, status="failed", message="未收到可下载的配音。请先核对豆包原对话，可将导出的音频拖入画布，未重复提交。")
    except RuntimeError as exc:
        write_job(args.job, status="failed", message=str(exc))
    except (ValueError, subprocess.CalledProcessError, FileNotFoundError):
        write_job(args.job, status="failed", message="无法读取豆包返回的音频。请检查文件是否可播放及本机音频工具是否可用。")
    except Exception:
        write_job(args.job, status="failed", message="豆包配音窗口不可用或网页操作未完成，请先核对豆包原对话。")
    finally:
        if not page.is_closed():
            await page.close()


async def run(args) -> None:
    JOBS.mkdir(parents=True, exist_ok=True)
    MEDIA.mkdir(parents=True, exist_ok=True)
    write_job(args.job, status="running", message="正在打开豆包…")
    async with async_playwright() as p:
        browser = await p.chromium.connect_over_cdp(CDP)
        context = browser.contexts[0] if browser.contexts else await browser.new_context()
        if args.kind == "audio":
            return await run_voice(context, args)
        page = await open_chat(context)

        if await is_logged_out(page):
            write_job(args.job, status="failed", message="豆包网页登录已失效，请在右上角「设置 → 豆包」里重新登录一次。")
            return

        skill_selected = await select_skill_or_fallback(page, args.kind)
        try:
            box = await find_input_box(page)
        except Exception:
            page_text = ""
            try:
                page_text = await page.evaluate("() => (document.body.innerText || '').slice(0, 400)")
            except Exception:
                pass
            if "登录" in page_text:
                write_job(args.job, status="failed", message="豆包登录已失效，请在右上角「设置 → 豆包」里重新登录。")
            else:
                write_job(args.job, status="failed", message="豆包页面未加载出输入框，请在弹出的豆包浏览器窗口里确认页面正常后重试。")
            return

        before = await collect_media(page)
        before_set = set(before["images"]) | set(before["videos"])

        # 豆包视频是图生视频：必须先上传参考图，再写提示词。
        if args.kind == "video" and args.image:
            uploaded = await upload_reference_image(page, args.image)
            if not uploaded:
                detail = getattr(upload_reference_image, "last_error", "")
                write_job(args.job, status="failed", message=f"参考图上传失败：{detail or '豆包页面上找不到上传控件'}。请在豆包窗口里确认已进入「视频生成」页面。")
                return
            write_job(args.job, status="running", message="参考图已上传，正在提交提示词…")

        submit_prompt = args.prompt
        if not skill_selected:
            prefix = "请帮我生成一张图片：" if args.kind == "image" else "请根据我上传的参考图生成一段视频："
            if not submit_prompt.startswith(prefix):
                submit_prompt = f"{prefix}{submit_prompt}"

        await box.click()
        await page.keyboard.type(submit_prompt, delay=12)
        await page.wait_for_timeout(300)
        await page.keyboard.press("Enter")
        write_job(args.job, status="running", message="已提交，等待豆包生成…")

        deadline = time.time() + args.timeout
        verify_noted = False
        confirm_clicked = False
        video_attempts = 0
        while time.time() < deadline:
            if await is_logged_out(page):
                write_job(args.job, status="failed", message="豆包要求重新登录，请在右上角「设置 → 豆包」里重新登录后重试。")
                return
            data = await collect_media(page)
            text = data["text"]
            if CAPTCHA_HINT in text:
                if not verify_noted:
                    verify_noted = True
                    write_job(args.job, status="verify", message="豆包触发了人机验证，请在右上角「设置 → 豆包」里重新打开登录窗口完成一次验证后重试。")
                await asyncio.sleep(4)
                continue
            # 视频会先给一份参数确认单，需要回复「确认」才真正开始
            if not confirm_clicked and ("确认后我再开始生成" in text or "参数确认" in text):
                await box.click()
                await page.keyboard.type("确认")
                await page.wait_for_timeout(200)
                await page.keyboard.press("Enter")
                confirm_clicked = True
                write_job(args.job, status="running", message="已确认参数，豆包开始生成…")
                await asyncio.sleep(3)
                continue
            for hint in ERROR_HINTS:
                if hint in text:
                    write_job(args.job, status="failed", message=f"豆包返回：{text[-160:].strip()}")
                    return
            if args.kind == "video" and video_attempts < 3 and ("视频生成好了" in text or "视频已生成" in text):
                video_attempts += 1
                source = await open_video_card(page, context) or await find_video_src(context)
                if source:
                    target = MEDIA / f"{args.job}.mp4"
                    await save_media(context, source, target)
                    write_job(args.job, status="done", message="生成完成", file=target.name, source=source[:300])
                    return
                write_job(args.job, status="running", message="视频已生成，正在打开取回…")
                await asyncio.sleep(3)
                continue
            media = data["images"] if args.kind == "image" else data["videos"]
            fresh = [url for url in media if url not in before_set]
            if fresh:
                url = fresh[-1]
                ext = guess_ext(url, "png" if args.kind == "image" else "mp4")
                target = MEDIA / f"{args.job}.{ext}"
                await save_media(context, url, target)
                actual = sniff_ext(target)
                if actual and actual != ext:
                    fixed = MEDIA / f"{args.job}.{actual}"
                    target.replace(fixed)
                    target = fixed
                write_job(args.job, status="done", message="生成完成", file=target.name, source=url[:300])
                return
            await asyncio.sleep(4)
        write_job(args.job, status="failed", message="等待生成超时，请稍后在豆包窗口里查看。")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--job", required=True)
    parser.add_argument("--kind", choices=["image", "video", "audio"], required=True)
    parser.add_argument("--prompt", required=True)
    parser.add_argument("--image", default="", help="参考图绝对路径；豆包视频生成必须提供")
    parser.add_argument("--timeout", type=int, default=420)
    args = parser.parse_args()
    if args.kind == "audio" and args.prompt == "-":
        args.prompt = sys.stdin.read()
    try:
        asyncio.run(run(args))
    except Exception as error:  # noqa: BLE001
        text = str(error)
        if "has been closed" in text or "Target closed" in text or "Browser has been closed" in text:
            message = "豆包窗口在生成过程中被关闭了，任务已中断。请保持豆包窗口打开（不要点 X），然后重试。"
        elif "Timeout" in text and "request.get" in text:
            message = "视频已生成，但下载时超时。已自动重试仍失败，可在豆包窗口里找到刚生成的视频手动保存。"
        else:
            message = f"生成失败：{text}"
        write_job(args.job, status="failed", message=message)
        raise


if __name__ == "__main__":
    main()
