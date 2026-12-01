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
    while True:
        data = wav.readframes(4000)
        if not data:
            break
        recognizer.AcceptWaveform(data)
    result = json.loads(recognizer.FinalResult())

print(str(result.get("text", "")).strip())
