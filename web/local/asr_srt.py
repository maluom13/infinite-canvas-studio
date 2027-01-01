# -*- coding: utf-8 -*-
"""离线字幕：把 16k 单声道 wav 转成 SRT（带时间轴）。

和 asr_vosk.py 的区别：那个只要整段文本，这里要每一句的起止时间。
Vosk 的 Result() 在开词级时间戳后会返回 result[{word,start,end}]，
按"停顿 / 长度 / 单行字数"切句，避免整段堆成一行。

用法：python asr_srt.py <模型目录> <wav> [最长一行字数=14]
"""
import json
import sys
import wave

from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-1)


def stamp(seconds: float) -> str:
    total = max(0.0, seconds)
    h = int(total // 3600)
    m = int((total % 3600) // 60)
    s = total % 60
    return f"{h:02d}:{m:02d}:{s:06.3f}".replace(".", ",")


def main() -> None:
    model_path, wav_path = sys.argv[1], sys.argv[2]
    max_chars = int(sys.argv[3]) if len(sys.argv) > 3 else 14
    with wave.open(wav_path, "rb") as wav:
        if wav.getnchannels() != 1 or wav.getframerate() != 16000 or wav.getsampwidth() != 2:
            raise RuntimeError("音频需要 16kHz 单声道 16bit")
        recognizer = KaldiRecognizer(Model(model_path), 16000)
        recognizer.SetWords(True)
        words = []
        while True:
            data = wav.readframes(4000)
            if not data:
                break
            if recognizer.AcceptWaveform(data):
                words.extend(json.loads(recognizer.Result()).get("result", []))
        words.extend(json.loads(recognizer.FinalResult()).get("result", []))

    lines = []
    current = []
    for word in words:
        text = (word.get("word") or "").strip()
        if not text:
            continue
        if current:
            prev = current[-1]
            gap = float(word.get("start", 0)) - float(prev.get("end", 0))
            width = sum(len(item.get("word", "")) for item in current)
            span = float(word.get("end", 0)) - float(current[0].get("start", 0))
            if gap > 0.65 or width >= max_chars or span > 4.5:
                lines.append(current)
                current = []
        current.append(word)
    if current:
        lines.append(current)

    blocks = []
    for index, line in enumerate(lines, start=1):
        start = float(line[0].get("start", 0))
        end = float(line[-1].get("end", start + 1))
        text = "".join((item.get("word") or "") for item in line).strip()
        if not text:
            continue
        blocks.append(f"{index}\n{stamp(start)} --> {stamp(end)}\n{text}\n")
    print("\n".join(blocks))


if __name__ == "__main__":
    main()
