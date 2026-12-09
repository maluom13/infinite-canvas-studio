"""CosyVoice2 常驻合成进程。

一次加载模型（约 3GB 权重），之后按行收 JSON 请求合成，避免每次请求都重新加载。

协议：stdin 一行一个 JSON 请求，stdout 一行一个 JSON 回复。
为了让协议干净，启动时先把 fd 1 复制出来当协议通道，再把 sys.stdout 指向 stderr，
这样 torch / CosyVoice 的日志不会污染回复。

请求：
  {"id":"1","text":"要读的话","out":"输出.wav","ref":"参考音色.wav",
   "instruct":"用陕西话说这句话",   # 可选，方言 / 情绪 / 风格
   "ref_text":"参考音频的转写",     # 可选，给了就走 zero_shot 克隆
   "speed":0.88}
  {"cmd":"ping"}   预热模型
  {"cmd":"stats"}  返回内存占用
  {"cmd":"exit"}   退出
"""

import json
import os
import sys
import time
import traceback

PROTO = os.fdopen(os.dup(1), "w", encoding="utf-8", buffering=1)
sys.stdout = sys.stderr

SRC = "D:/CodexData/.codex/infinite-canvas/venvs/cosy-src"
sys.path.insert(0, SRC)
sys.path.insert(0, os.path.join(SRC, "third_party", "Matcha-TTS"))

MODEL_DIR = os.environ.get(
    "COSY_MODEL_DIR", "D:/CodexData/.codex/infinite-canvas/venvs/cosy-models"
)

_model = None
_load_ms = 0


def reply(payload):
    PROTO.write(json.dumps(payload, ensure_ascii=False) + "\n")


def rss_mb():
    try:
        import ctypes
        from ctypes import wintypes

        class COUNT(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = COUNT()
        counters.cb = ctypes.sizeof(COUNT)
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        ok = ctypes.windll.kernel32.K32GetProcessMemoryInfo(
            handle, ctypes.byref(counters), counters.cb
        )
        if not ok:
            return {}
        return {
            "rssMB": round(counters.WorkingSetSize / 1048576),
            "peakRssMB": round(counters.PeakWorkingSetSize / 1048576),
        }
    except Exception:
        return {}


def stats():
    info = rss_mb()
    try:
        import torch

        if torch.cuda.is_available():
            info["vramMB"] = round(torch.cuda.max_memory_allocated() / 1048576)
            info["vramReservedMB"] = round(torch.cuda.max_memory_reserved() / 1048576)
    except Exception:
        pass
    info["loadMs"] = _load_ms
    return info


def load():
    global _model, _load_ms
    if _model is not None:
        return _model
    started = time.time()
    import torchaudio

    from cosyvoice.cli.cosyvoice import CosyVoice2

    # 权重是 fp32 的，fp16 会掉音质，这里保持原精度；3GB 显存 / 内存可接受。
    _model = CosyVoice2(MODEL_DIR, load_jit=False, load_trt=False, fp16=False)
    _model._torchaudio = torchaudio
    _load_ms = int((time.time() - started) * 1000)
    return _model


def split_text(text, limit=60):
    """按标点切句，再按长度兜底，避免一次喂太长导致串词或尾音被吞。"""
    pieces = []
    buffer = ""
    for char in text:
        buffer += char
        if char in "。！？!?；;\n" or (char in "，," and len(buffer) >= limit):
            pieces.append(buffer)
            buffer = ""
    if buffer.strip():
        pieces.append(buffer)

    result = []
    for piece in pieces:
        piece = piece.strip()
        while len(piece) > limit:
            cut = max(piece.rfind(mark, 0, limit) for mark in "，,、 ")
            cut = cut if cut > limit // 3 else limit
            result.append(piece[:cut].strip())
            piece = piece[cut:].strip()
        if piece:
            result.append(piece)
    return [item for item in result if item]


def synth(req):
    global _model
    model = load()
    torchaudio = _model._torchaudio
    import torch

    text = str(req.get("text") or "").strip()
    out = str(req.get("out") or "").strip()
    ref = str(req.get("ref") or "").strip()
    ref_text = str(req.get("ref_text") or "").strip()
    instruct = str(req.get("instruct") or "").strip()
    speed = float(req.get("speed") or 1.0)
    if not text:
        raise ValueError("合成文本不能为空")
    if not out:
        raise ValueError("缺少输出路径")
    if not ref or not os.path.exists(ref):
        raise ValueError(f"参考音色不存在：{ref}")

    # frontend 内部会再 load_wav 一次，所以 prompt 必须传路径，不能传 tensor。
    prompt = ref
    segments = split_text(text)
    sample_rate = model.sample_rate
    gap = torch.zeros(1, int(0.12 * sample_rate))
    wave = None
    for index, segment in enumerate(segments):
        if instruct:
            gen = model.inference_instruct2(segment, instruct, prompt, stream=False, speed=speed)
        elif ref_text:
            gen = model.inference_zero_shot(segment, ref_text, prompt, stream=False, speed=speed)
        else:
            # 跨语种：只给参考音频、不给文本，避免转写不准把内容带错。
            gen = model.inference_cross_lingual(segment, prompt, stream=False, speed=speed)

        for item in gen:
            piece = item["tts_speech"]
            wave = piece if wave is None else torch.cat([wave, gap, piece], dim=1)
            gap = torch.zeros(1, int(0.12 * sample_rate))
        sys.stderr.write(f"[cosy] {index + 1}/{len(segments)} {len(segment)}字\n")

    if wave is None:
        raise RuntimeError("没有生成任何音频")
    torchaudio.save(out, wave, sample_rate)
    return {"out": out, "bytes": os.path.getsize(out), "segments": len(segments)}


def main():
    reply({"event": "ready", "pid": os.getpid(), "python": sys.version.split()[0]})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception as exc:
            reply({"ok": False, "error": f"请求不是合法 JSON：{exc}"})
            continue

        cmd = str(req.get("cmd") or "").strip()
        rid = req.get("id")
        try:
            if cmd == "exit":
                reply({"id": rid, "ok": True, "bye": True})
                return
            if cmd == "ping":
                load()
                reply({"id": rid, "ok": True, "loadMs": _load_ms, **stats()})
                continue
            if cmd == "stats":
                reply({"id": rid, "ok": True, **stats()})
                continue

            started = time.time()
            try:
                result = synth(req)
            except Exception as exc:
                # 8GB 卡上偶尔会和别的进程撞显存：清一次缓存重试，别把整条请求直接判死
                message = f"{type(exc).__name__}: {exc}"
                if "out of memory" not in message.lower():
                    raise
                sys.stderr.write(f"[cosy] 显存不足，清理后重试一次\n")
                try:
                    import torch

                    torch.cuda.empty_cache()
                except Exception:
                    pass
                time.sleep(1.5)
                started = time.time()
                result = synth(req)
            reply(
                {
                    "id": rid,
                    "ok": True,
                    "loadMs": _load_ms,
                    "synthMs": int((time.time() - started) * 1000),
                    **result,
                    **stats(),
                }
            )
        except Exception as exc:
            sys.stderr.write(traceback.format_exc())
            reply({"id": rid, "ok": False, "error": f"{type(exc).__name__}: {exc}"[:500]})


if __name__ == "__main__":
    main()
