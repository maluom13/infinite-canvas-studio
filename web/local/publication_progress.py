import asyncio
import re
from urllib.parse import urlsplit


async def submit_channels_once(page):
    button = page.get_by_role("button", name="发表", exact=True).first
    try:
        await button.click(timeout=20000)
    except Exception as exc:
        raise RuntimeError("未确认发表按钮可用，请检查必填项、封面或弹窗，先核对作品列表") from exc
    print("已点击发表，等待平台确认", flush=True)
    # 视频号的转码和审核入口有时会在同一页面停留数分钟。只点击一次，
    # 给平台足够时间完成提交，同时不要因为短暂的确认层把任务判成失败。
    for _ in range(300):
        url = urlsplit(page.url)
        if url.hostname == "channels.weixin.qq.com" and (
            "/post/list" in url.path or url.path.rstrip("/") in {"/platform", "/platform/post"}
        ):
            return
        if await page.get_by_text(re.compile(r"^(发表成功|发布成功|已提交审核|定时发表成功|提交成功)$")).first.is_visible():
            return
        dialogs = page.locator('[role="dialog"]:visible, .weui-desktop-dialog:visible, .common-dialog:visible')
        if await dialogs.count():
            dialog_text = (await dialogs.first.inner_text(timeout=2000)).strip()
            if re.search("验证码|安全验证|失败|违规|请填写|请上传|限额|未通过", dialog_text):
                raise RuntimeError("视频号发布弹窗提示：" + dialog_text[:100])
            confirm = dialogs.first.get_by_role("button", name=re.compile(r"^(确认|继续|发表|提交)$")).first
            if await confirm.count() and await confirm.is_visible():
                try:
                    await confirm.click(timeout=3000)
                    print("已确认视频号发布弹窗", flush=True)
                except Exception:
                    pass
        alert = page.locator('[role="alert"]:visible, .weui-desktop-toast:visible, .weui-desktop-form__tips_error:visible').first
        if await alert.count():
            text = (await alert.inner_text(timeout=2000)).strip()
            if re.search("失败|请填写|不符合|违规|请上传|请设置|请确认|限额|未通过", text):
                raise RuntimeError("视频号页面提示：" + text[:100])
        await asyncio.sleep(1)
    raise RuntimeError("发表结果待核对，请先查看视频号作品列表，未再次点击发表")


def configure_upload(platform):
    # Only this isolated uploader process uses these SAU page selectors.
    from playwright.async_api import Page
    original = Page.locator
    selectors = {}
    if platform == "kuaishou":
        from uploader.ks_uploader import main as ks
        # 旧值接近 18 分钟，页面卡住时用户只能一直等。10 分钟足够覆盖普通作品，
        # 超时会保留明确阶段并停止，不会继续点击发布。
        ks.KUAISHOU_UPLOAD_TIMEOUT_SECONDS = 600
        ks.KUAISHOU_PUBLISH_ATTEMPTS = 1
        thumbnail = ks.KSVideo.set_thumbnail

        async def checked_thumbnail(self, page):
            # SAU catches exceptions in its polling loop. Enforce the gate again
            # at the first step outside that loop, before any publish click.
            # The upstream loop exits as soon as its patched count() returns zero,
            # so give the page a few extra checks before declaring the upload
            # incomplete. This prevents a ready upload from being rejected while
            # the preview and publish controls are still settling.
            if not getattr(page, "_ks_ready", False):
                for _ in range(3):
                    await check_ks_upload(page)
                    if getattr(page, "_ks_ready", False):
                        break
                    await asyncio.sleep(1)
            if not getattr(page, "_ks_ready", False):
                try:
                    fallback = await page.evaluate(r"""() => {
                      const visible = e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible'
                      const lines = [...document.querySelectorAll('span,div,p,button,[role=alert]')]
                        .filter(e => e.childElementCount < 5 && visible(e))
                        .map(e => e.innerText?.trim()).filter(Boolean)
                      const active = lines.some(t => /上传中|正在上传|转码中|处理中|等待上传|正在转码/.test(t))
                      const error = lines.some(t => /上传失败|转码失败|上传出错|文件过大|格式不支持|网络异常|安全验证/.test(t))
                      const publish = [...document.querySelectorAll('button,[role=button]')]
                        .some(e => visible(e) && e.innerText.trim() === '发布' && !e.disabled && e.getAttribute('aria-disabled') !== 'true')
                      return {ok: !active && !error && publish}
                    }""")
                    if fallback and fallback.get("ok"):
                        page._ks_ready = True
                except Exception:
                    pass
                raise RuntimeError("快手上传检查停止：" + getattr(page, "_ks_reason", "未确认上传完成"))
            return await thumbnail(self, page)

        ks.KSVideo.set_thumbnail = checked_thumbnail

        def ks_locator(page, selector, **kwargs):
            locator = original(page, selector, **kwargs)
            if selector == "text=上传中":
                locator.count = lambda: check_ks_upload(page)
            elif selector == "text=上传失败":
                # Errors are handled by check_ks_upload, never reselect the file.
                locator.count = lambda: asyncio.sleep(0, result=0)
            return locator

        Page.locator = ks_locator
    if platform == "douyin":
        selectors = {
            'div.progress-div > div:has-text("上传失败")': 'div.progress-div > div:has-text("上传失败"):visible',
            '[class^="long-card"] div:has-text("重新上传")': '[class^="long-card"] div:has-text("重新上传"):visible',
        }
    if selectors:
        def visible_status(page, selector, **kwargs):
            return original(page, selectors.get(selector, selector), **kwargs)
        Page.locator = visible_status


async def check_ks_upload(page):
    page._ks_ready = False
    try:
        state = await asyncio.wait_for(page.evaluate(r"""() => {
          const visible = e => e.getClientRects().length && getComputedStyle(e).visibility === 'visible'
          const lines = [...document.querySelectorAll('span,div,p,button,[role=alert]')]
            .filter(e => e.childElementCount < 5 && !e.closest('textarea,input,[contenteditable=true],[role=textbox]') && visible(e))
            .map(e => e.innerText?.trim()).filter(t => t && t.length < 90)
          const error = lines.find(t => /^(?:视频|文件)?(?:上传失败|转码失败|上传出错|文件过大|格式不支持|不支持该格式|网络异常|请完成安全验证)/.test(t))
          if (error) return {error:error.split(/[，：,。\n]/)[0].slice(0,16)}
          const active = lines.find(t => /^(?:视频|文件)?(?:正在上传|上传中|转码中|处理中|正在转码|等待上传)(?:$|[\s.·…，,:：\d])/.test(t) && !/请勿|请不要|不要关闭|上传中断/.test(t))
          const pct = active?.match(/(\d{1,3}(?:\.\d+)?)\s*%/)?.[1]
          const done = lines.some(t => /^(?:视频|文件)?(?:上传成功|上传完成|已上传完成|转码完成|上传完毕)[！!。]?$/.test(t))
          const preview = [...document.querySelectorAll('video')].some(v => visible(v) && v.readyState >= 1 && v.duration > 0)
          const replace = lines.some(t => /^(重新上传|更换视频|替换视频)$/.test(t))
          const enabled = [...document.querySelectorAll('button,[role=button]')].some(e => visible(e) && e.innerText.trim()==='发布' && !e.disabled && e.getAttribute('aria-disabled')!=='true')
          const ready = done || (enabled && (preview || replace))
          if (ready) return {ok:true}
          if (active) return {wait:/转码|处理/.test(active)?'平台处理中':'上传中',pct}
          return {wait:'等待平台确认上传完成'}
        }"""), 5)
    except Exception:
        state = {"wait": "无法读取上传页面"}
    if state.get("error"):
        failures = int(getattr(page, "_ks_failures", 0)) + 1
        page._ks_failures = failures
        if failures < 3:
            print("快手上传检查停止：" + state["error"] + "，准备重试", flush=True)
            return 1
        page._ks_reason = state["error"] + "（连续失败 3 次）"
        print("快手上传检查停止：" + page._ks_reason, flush=True)
        return 0
    if state.get("ok"):
        stable = int(getattr(page, "_ks_ready_checks", 0)) + 1
        page._ks_ready_checks = stable
        if stable >= 2:
            page._ks_ready = True
            return 0
    else:
        page._ks_ready_checks = 0
    label = state.get("wait", "复核上传完成状态")
    if state.get("pct"):
        label += " " + state["pct"] + "%"
    print("KS_STAGE " + label, flush=True)
    return 1
