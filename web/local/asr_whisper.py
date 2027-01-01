# -*- coding: utf-8 -*-
"""离线字幕：用 whisper（优先 GPU）把 16k 单声道 wav 转成 SRT。

和 asr_srt.py（Vosk）的分工：
  - 这个准得多、中文带标点，但需要 GPU 和 torch；
  - Vosk 那个极轻、不占显存，显存被占满时兜底用。

输出格式与 asr_srt.py 完全一致（SRT 到 stdout），bridge 侧同一套解析，前端无感。

用法：python asr_whisper.py <模型名 base|small> <wav> [最长一行字数=14]
"""
import json
import re
import sys
import wave

import torch
import whisper

from asr_mixed import transcribe_mixed

# 只吃 16k 单声道 16bit，转码在 bridge 里用 ffmpeg 做完了
SAMPLE_RATE = 16000

# whisper 在静音/纯音乐段爱「编」字幕组署名之类的话，直接丢掉
HALLUCINATION = [
    re.compile(r"字幕\s*by\s*", re.I),
    re.compile(r"字幕\s*[:：]\s*", re.I),
    re.compile(r"amara\.org", re.I),
    re.compile(r"请不吝点赞|订阅|打赏|明镜与点点|感谢观看", re.I),
    re.compile(r"^[\s.,，。!！?？、~～-]*$"),
]


def stamp(seconds: float) -> str:
    total = max(0.0, float(seconds))
    h = int(total // 3600)
    m = int((total % 3600) // 60)
    s = total % 60
    return f"{h:02d}:{m:02d}:{s:06.3f}".replace(".", ",")


def clean(text: str) -> str:
    line = str(text or "").strip()
    if not line:
        return ""
    for pattern in HALLUCINATION:
        if pattern.search(line):
            return ""
    # whisper 中文会混半角标点，字幕里要统一成全角（小数点、数字场景不动）
    line = re.sub(r"(?<=[\u4e00-\u9fff]),(?=[\u4e00-\u9fff]|$)", "，", line)
    line = re.sub(r"(?<=[\u4e00-\u9fff])\.(?=[\u4e00-\u9fff]|$)", "。", line)
    line = re.sub(r"(?<=[\u4e00-\u9fff])\?(?=[\u4e00-\u9fff]|$)", "？", line)
    line = re.sub(r"(?<=[\u4e00-\u9fff])!(?=[\u4e00-\u9fff]|$)", "！", line)
    return line


BREAK_CHARS = "，。！？；、"


def split_long(text: str, max_chars: int):
    """whisper 的句子可能很长，竖版字幕一行放不下，切成不超过 max_chars 的小段。

    切分优先级：先在标点处断（哪怕没到长度上限，只要够长就断，避免把词劈开），
    实在没有标点才按字数硬切。max_chars <= 0 表示不切（纯文本转写场景）。
    """
    if max_chars <= 0 or len(text) <= max_chars:
        return [text]
    parts = []
    buffer = ""
    # 到这个长度就愿意在标点处断开，避免出现「加班回 / 家，」这种把词劈两半的切法
    soft_limit = max(4, int(max_chars * 0.6))
    for char in text:
        buffer += char
        if char in BREAK_CHARS and len(buffer) >= soft_limit:
            parts.append(buffer.strip())
            buffer = ""
    if buffer.strip():
        parts.append(buffer.strip())
    # 兜底：整段都没有标点可断的超长句子，只能按字数硬切
    result = []
    for part in parts:
        while len(part) > max_chars:
            result.append(part[:max_chars].strip())
            part = part[max_chars:]
        if part.strip():
            result.append(part.strip())
    return [item for item in result if item]


def main() -> None:
    if len(sys.argv) < 3:
        raise SystemExit("用法：asr_whisper.py <模型名> <wav> [最长一行字数]")
    model_name = sys.argv[1]
    wav_path = sys.argv[2]
    max_chars = int(sys.argv[3]) if len(sys.argv) > 3 else 14
    multilingual = "--multilingual" in sys.argv[4:]
    def option(name):
        return sys.argv[sys.argv.index(name) + 1] if name in sys.argv else None

    with wave.open(wav_path, "rb") as wav:
        if wav.getnchannels() != 1 or wav.getframerate() != SAMPLE_RATE or wav.getsampwidth() != 2:
            raise RuntimeError("音频需要 16kHz 单声道 16bit")

    # 关键：必须显式指定 device="cuda"。
    # 默认加载到 CPU 会先把整份权重读进内存（small 约 500MB、指纹更大），
    # 这台机器内存常只剩 3~4GB，会直接 DefaultCPUAllocator OOM；
    # 指定 cuda 后权重直接进显存，CPU 侧几乎不占。
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = whisper.load_model(model_name, device=device)

    if multilingual:
        import numpy as np
        with wave.open(wav_path, "rb") as wav:
            audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
        regions_path = option("--speech-regions")
        regions = None
        if regions_path:
            with open(regions_path, encoding="utf-8") as region_file:
                regions = json.load(region_file)
        allowed = option("--languages")
        print(json.dumps(transcribe_mixed(model, audio, regions, allowed.split(",") if allowed else None), ensure_ascii=False))
        return

    # 仅智能体话筒提供画布术语作识别上下文，保留实际口述内容，不做谐音替换。
    prompt = "以下是普通话的句子，请用简体中文输出。"
    if "--microphone" in sys.argv[4:]:
        prompt = "画布、节点、连线、分镜、第几镜、首帧、尾帧、镜头、场景、角色、运镜、横屏、竖屏、视频、旁白、配音、字幕、豆包。"
    result = model.transcribe(
        wav_path,
        language="zh",
        task="transcribe",
        fp16=(device == "cuda"),
        # 不加这句中文会输出繁体；关掉 condition_on_previous_text 能显著减少重复刷屏，也更快
        initial_prompt=prompt,
        condition_on_previous_text=False,
        verbose=None,
    )

    blocks = []
    index = 0
    for segment in result.get("segments", []):
        text = clean(segment.get("text", ""))
        if not text:
            continue
        start = float(segment.get("start", 0))
        end = float(segment.get("end", start))
        pieces = split_long(text, max_chars)
        if not pieces:
            continue
        # 长句切成多段时，按字数比例分摊时间，避免所有小段挤在同一时刻
        span = max(0.3, end - start)
        total_chars = sum(len(piece) for piece in pieces) or 1
        cursor = start
        for piece in pieces:
            share = span * (len(piece) / total_chars)
            index += 1
            blocks.append(f"{index}\n{stamp(cursor)} --> {stamp(cursor + share)}\n{piece}\n")
            cursor += share

    print("\n".join(blocks))


if __name__ == "__main__":
    main()
