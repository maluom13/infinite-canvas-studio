"""Bind the per-work declaration to this single SAU process."""
import sys
from pathlib import Path
from publication_progress import configure_upload, submit_channels_once


def configure(platform, ai):
    if ai not in ("generated", "partial", "none"):
        raise ValueError("未确认 AI 声明")
    if platform == "douyin":
        from sau_commands import douyin

        class DeclaredDouyin(douyin.DouYinVideo):
            async def apply_self_declaration(self, page):
                if ai != "none":
                    self.declaration = "内容由AI生成"
                    await super().apply_self_declaration(page)

        douyin.DouYinVideo = DeclaredDouyin
    elif platform == "tencent":
        from sau_commands import tencent

        class DeclaredTencent(tencent.TencentVideo):
            async def submit_publish(self, page):
                await submit_channels_once(page)

            async def apply_original_statement(self, page):
                if ai == "none":
                    return
                try:
                    await page.get_by_text("选择视频标注", exact=True).first.click(timeout=7000)
                    await page.get_by_text("含AI生成内容", exact=True).first.click(timeout=7000)
                except Exception as exc:
                    raise RuntimeError("AI 声明未能设置，停止发布") from exc

        tencent.TencentVideo = DeclaredTencent
    elif platform != "kuaishou":
        raise ValueError("不支持的声明平台")


if __name__ == "__main__":
    sys.path.insert(0, str(Path.cwd()))
    import sau_cli
    configure_upload(sys.argv[2])
    configure(sys.argv[2], sys.argv[1])
    raise SystemExit(sau_cli.main(sys.argv[2:]))
