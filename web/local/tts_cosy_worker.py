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

# CosyVoice 的 instruct 文本分隔符：指令必须是「...<|endofprompt|>」这种形式，
# 模型才知道指令在哪结束。这是官方 utils/common.py 里 instruct_list 的写法。
END_OF_PROMPT = "<|endofprompt|>"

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
    import torch
    import torchaudio

    # TF32：权重还是 fp32，但矩阵乘走张量核心。4060 上实测 RTF 1.60 → 0.90~1.50，
    # 精度只掉到 10 位尾数，听感没有差别。要退回原精度就设 COSY_DISABLE_TF32=1。
    if os.environ.get("COSY_DISABLE_TF32") != "1":
        torch.backends.cuda.matmul.allow_tf32 = True
        torch.backends.cudnn.allow_tf32 = True

    from cosyvoice.cli.cosyvoice import CosyVoice2

    # 权重是 fp32 的，fp16 会掉音质，这里保持原精度；3GB 显存 / 内存可接受。
    _model = CosyVoice2(MODEL_DIR, load_jit=False, load_trt=False, fp16=False)
    _model._torchaudio = torchaudio
    _load_ms = int((time.time() - started) * 1000)
    return _model


def build_prompt_cache(model, ref):
    """
    参考音频的「三件套」只算一次。

    库里 frontend_cross_lingual() 是按句调用的，每句都会重新 load_wav + 跑一遍
    speech tokenizer（ONNX）和说话人向量，实测每句白扔 1.97 秒；长文二三十句就是
    一分钟。这些量只跟参考音频有关，跟文本无关，缓存下来结果完全等价。
    """
    frontend = model.frontend
    feat, feat_len = frontend._extract_speech_feat(ref)
    token, token_len = frontend._extract_speech_token(ref)
    if model.sample_rate == 24000:
        # cosyvoice2 要求 mel 帧数是 token 数的 2 倍
        count = min(int(feat.shape[1] / 2), token.shape[1])
        feat, feat_len[:] = feat[:, : 2 * count], 2 * count
        token, token_len[:] = token[:, :count], count
    embedding = frontend._extract_spk_embedding(ref)
    return {
        "prompt_speech_feat": feat,
        "prompt_speech_feat_len": feat_len,
        "flow_prompt_speech_token": token,
        "flow_prompt_speech_token_len": token_len,
        "flow_embedding": embedding,
        "llm_embedding": embedding,
    }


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

    frontend = model.frontend
    sample_rate = model.sample_rate
    gap = torch.zeros(1, int(0.12 * sample_rate))
    wave = None

    # 用库自己的分词切句（按 token 数 60~80），别自己按字符硬切
    sentences = frontend.text_normalize(text, split=True)

    if ref_text and not instruct:
        # zero_shot 还要给 LLM 侧喂参考 token，交给库里的原路径，不做缓存
        def generate(sentence):
            return model.inference_zero_shot(sentence, ref_text, ref, stream=False, speed=speed)
    else:
        cache = build_prompt_cache(model, ref)
        extra = {}
        if instruct:
            # instruct 是「对参考音频的说明」，会和正文拼成一条序列一起喂给 LLM
            # （llm.py: text = concat([prompt_text, text])）。官方 instruct 文本必须以
            # <|endofprompt|> 收尾，告诉模型「指令到此为止，后面才是要念的字」；
            # 少了这个分隔符，模型分不清边界，会把「用轻声的语气说这句话」当成台词念出来。
            marked = instruct if END_OF_PROMPT in instruct else f"{instruct}{END_OF_PROMPT}"
            instruct_token, instruct_len = frontend._extract_text_token(marked)
            extra = {"prompt_text": instruct_token, "prompt_text_len": instruct_len}

        def generate(sentence):
            text_token, text_len = frontend._extract_text_token(sentence)
            inputs = {**cache, **extra, "text": text_token, "text_len": text_len}
            return model.model.tts(**inputs, stream=False, speed=speed)

    for index, sentence in enumerate(sentences):
        for item in generate(sentence):
            piece = item["tts_speech"]
            wave = piece if wave is None else torch.cat([wave, gap, piece], dim=1)
        sys.stderr.write(f"[cosy] {index + 1}/{len(sentences)} {len(sentence)}字\n")

    if wave is None:
        raise RuntimeError("没有生成任何音频")
    torchaudio.save(out, wave, sample_rate)
    return {"out": out, "bytes": os.path.getsize(out), "segments": len(sentences)}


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
