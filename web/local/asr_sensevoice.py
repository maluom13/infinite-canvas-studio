"""本机中文听写。进程只复用模型，每次转写都新建识别流。"""
import json
import sys
import wave
from pathlib import Path

import numpy as np
import sherpa_onnx


def audio_parts(wav, config):
    # 短录音整段送入。长录音用检测器自带的语音窗口找停顿，只选切点，不丢弃任何采样。
    rate = config.sample_rate
    window = config.silero_vad.window_size
    span = int(config.silero_vad.max_speech_duration * rate)
    vad = None
    while wav.tell() < wav.getnframes():
        start = wav.tell()
        data = wav.readframes(span)
        if not data:
            break
        samples = np.frombuffer(data, dtype="<i2").astype(np.float32) / 32768.0
        if wav.tell() < wav.getnframes():
            if vad is None:
                vad = sherpa_onnx.VoiceActivityDetector(config)
            vad.reset()
            for i in range(0, len(samples), window):
                vad.accept_waveform(samples[i:i + window])
            # 不 flush，避免把窗口末尾仍在说的话当成完整的一句。
            cut = 0
            while not vad.empty():
                segment = vad.front
                cut = segment.start + len(segment.samples)
                vad.pop()
            if 0 < cut < len(samples):
                wav.setpos(start + cut)
                samples = samples[:cut]
        yield samples


def transcribe(model, config, path):
    parts = []
    with wave.open(path, "rb") as wav:
        if wav.getnchannels() != 1 or wav.getframerate() != config.sample_rate or wav.getsampwidth() != 2:
            raise ValueError("音频需要 16kHz 单声道 16bit")
        for samples in audio_parts(wav, config):
            # 纯静音送进识别器可能凭空出现短词。只排除全零采样，保留很轻的说话声。
            if not samples.any():
                continue
            stream = model.create_stream()
            stream.accept_waveform(config.sample_rate, samples)
            model.decode_stream(stream)
            text = stream.result.text.strip()
            if any(char.isalnum() for char in text):
                parts.append(text)
    return "".join(parts)


def main():
    root = Path(sys.argv[1])
    model = sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(root / "model.int8.onnx"), tokens=str(root / "tokens.txt"),
        num_threads=4, language="auto", use_itn=True,
    )
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = str(root / "silero_vad.onnx")
    if sys.argv[2] != "--worker":
        print(transcribe(model, config, sys.argv[2]))
        return

    for line in sys.stdin:
        try:
            reply = {"text": transcribe(model, config, json.loads(line))}
        except Exception as exc:
            reply = {"error": str(exc) or "本地听写失败"}
        print(json.dumps(reply, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
