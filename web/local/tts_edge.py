"""Edge 语音合成（免费，无需任何账号）。

由 tts-bridge.ts 调用：stdin 收 JSON，合成到指定文件。
只为画布的音频节点服务，不做别的。
"""

import asyncio
import json
import sys

import edge_tts


async def main() -> None:
    payload = json.loads(sys.stdin.read() or "{}")
    text = str(payload.get("text") or "").strip()
    voice = str(payload.get("voice") or "zh-CN-XiaoxiaoNeural").strip()
    rate = str(payload.get("rate") or "+0%").strip()
    output = str(payload.get("out") or "").strip()
    if not text or not output:
        raise SystemExit("text/out 不能为空")

    communicate = edge_tts.Communicate(text, voice, rate=rate)
    await communicate.save(output)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception as exc:  # 把原因带回桥，别只给一个退出码
        sys.stderr.write(f"{type(exc).__name__}: {exc}")
        raise SystemExit(1)
