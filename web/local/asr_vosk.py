import json
import sys
import wave

from vosk import KaldiRecognizer, Model, SetLogLevel

# 模型加载会打一堆日志，别混进结果
SetLogLevel(-1)

model_path, wav_path = sys.argv[1], sys.argv[2]
with wave.open(wav_path, "rb") as wav:
    if wav.getnchannels() != 1 or wav.getframerate() != 16000 or wav.getsampwidth() != 2:
        raise RuntimeError("音频需要 16kHz 单声道 16bit")

    recognizer = KaldiRecognizer(Model(model_path), 16000)
    parts = []
    while True:
        data = wav.readframes(4000)
        if not data:
            break
        # 停顿时识别器会结算前一句，不能只取录音末尾的一段。
        if recognizer.AcceptWaveform(data):
            parts.append(json.loads(recognizer.Result()).get("text", "").strip())
    parts.append(json.loads(recognizer.FinalResult()).get("text", "").strip())

print(" ".join(part for part in parts if part))
