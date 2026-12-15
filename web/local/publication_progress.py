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
    for _ in range(60):
        url = urlsplit(page.url)
        if url.hostname == "channels.weixin.qq.com" and url.path.rstrip("/") == "/platform/post/list":
            return
        if await page.get_by_text(re.compile(r"^(发表成功|发布成功|已提交审核|定时发表成功)$")).first.is_visible():
            return
        if await page.locator('[role="dialog"]:visible, .weui-desktop-dialog:visible, .common-dialog:visible').count():
            raise RuntimeError("发表后出现确认或验证弹窗，需到视频号后台核对，请勿重复提交")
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
        ks.KUAISHOU_UPLOAD_TIMEOUT_SECONDS = 1050
        ks.KUAISHOU_PUBLISH_ATTEMPTS = 1
        selectors = {"text=上传中": ':text("上传中"):visible', "text=上传失败": ':text("上传失败"):visible'}
    if platform == "douyin":
        selectors = {
            'div.progress-div > div:has-text("上传失败")': 'div.progress-div > div:has-text("上传失败"):visible',
            '[class^="long-card"] div:has-text("重新上传")': '[class^="long-card"] div:has-text("重新上传"):visible',
        }
    if selectors:
        def visible_status(page, selector, **kwargs):
            return original(page, selectors.get(selector, selector), **kwargs)
        Page.locator = visible_status
