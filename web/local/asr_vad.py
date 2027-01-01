"""通过现有 sherpa-onnx / Silero VAD 获取真实说话区间（样本位置），不识别文字。"""
import json
import sys
import wave

import numpy as np
import sherpa_onnx


def speech_regions(model_path, wav_path):
    with wave.open(wav_path, "rb") as wav:
        if wav.getnchannels() != 1 or wav.getframerate() != 16000 or wav.getsampwidth() != 2:
            raise ValueError("音频需要 16kHz 单声道 16bit")
        audio = np.frombuffer(wav.readframes(wav.getnframes()), dtype="<i2").astype(np.float32) / 32768.0
    config = sherpa_onnx.VadModelConfig()
    config.silero_vad.model = model_path
    config.silero_vad.threshold = 0.45
    config.silero_vad.min_silence_duration = 0.10
    config.silero_vad.min_speech_duration = 0.20
    config.silero_vad.max_speech_duration = 5.0
    detector = sherpa_onnx.VoiceActivityDetector(config, buffer_size_in_seconds=60)
    window = config.silero_vad.window_size
    regions = []

    def collect():
        while not detector.empty():
            segment = detector.front
            start = max(0, int(segment.start))
            end = min(len(audio), start + len(segment.samples))
            if end > start:
                regions.append([start, end])
            detector.pop()

    for offset in range(0, len(audio), window):
        chunk = audio[offset:offset + window]
        if len(chunk) < window:
            chunk = np.pad(chunk, (0, window - len(chunk)))
        detector.accept_waveform(chunk)
        collect()
    detector.flush()
    collect()
    return regions


if __name__ == "__main__":
    print(json.dumps(speech_regions(sys.argv[1], sys.argv[2])))
