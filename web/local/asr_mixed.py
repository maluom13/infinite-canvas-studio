"""混合语种字幕：基于已安装的 OpenAI Whisper，逐个语音片段独立检测和识别。

参考开源方案：
https://github.com/SYSTRAN/faster-whisper （分窗口检测、避免整段锁定语种）
https://github.com/snakers4/silero-vad （先检测真实人声再识别）
https://github.com/openai/whisper （语言概率及解码 API）
保留原始音轨时间轴；不将语音上传给翻译模型。没有 VAD 时用本地低能量切点兜底。
"""
import numpy as np

SAMPLE_RATE = 16000
MAX_PHRASE = int(3.0 * SAMPLE_RATE)
TARGET_PHRASE = int(2.0 * SAMPLE_RATE)
MIN_TAIL = int(0.75 * SAMPLE_RATE)
PAD = int(0.12 * SAMPLE_RATE)


def speech_start(audio, previous, start, end):
    """VAD 可能从重读音节才起算。只补紧接着该音节、明显高于底噪的连续音频。"""
    # 只看相邻空隙中一小段（最多 MIN_TAIL 的语音和一个底噪窗），不扫描整片。
    windows = min((start - previous) // PAD, MIN_TAIL // PAD + 1)
    if windows < 2:
        return start
    before = audio[start - windows * PAD:start].reshape(windows, PAD)
    power = np.mean(np.square(before), axis=1)
    opening = float(np.mean(np.square(audio[start:min(end, start + PAD)])))
    # 功率比相当于高于底噪 12 dB 且不低于开口 20 dB，避免把微弱底噪当人声。
    quiet_level = max(float(np.min(power)) * 16, opening * 0.01)
    if opening <= quiet_level:
        return start
    quiet = np.flatnonzero(power <= quiet_level)
    return start - (windows - 1 - int(quiet[-1])) * PAD


def valley(audio, low, high, target=None):
    """优先在短时低能量处切分。恢复过开头的长句还要兼顾相邻句的时长。"""
    frame = int(0.08 * SAMPLE_RATE)
    step = int(0.04 * SAMPLE_RATE)
    positions = range(low, high + 1, step)
    power = np.array([np.mean(np.square(audio[max(0, i-frame//2):i+frame//2])) for i in positions])
    if target is not None:
        # 快速切换语种时，最深的谷可能已经在下一句内。用局部能量约束切点偏移。
        power += np.median(power) * np.square((np.asarray(positions) - target) / PAD)
    return positions[np.argmin(power)]


def split_regions(audio, regions=None):
    """按真实停顿分片；长段再找低能量切点。分片时间互不重叠、不漏掉检测到的人声。"""
    size = len(audio)
    if not size:
        return []
    if regions is None:
        regions = [[0, size]]  # 未安装 VAD 时仍可多语种识别，不退回整片固定语言
    cleaned = []
    for begin, finish in sorted(regions):
        start, end = max(0, int(begin)), min(size, int(finish))
        if end <= start:
            continue
        if cleaned and start <= cleaned[-1][1]:
            cleaned[-1][1] = max(cleaned[-1][1], end)
        else:
            cleaned.append([start, end])
    parts = []
    for index, (start, end) in enumerate(cleaned):
        # VAD 的边缘补一点上下文，但不能重复隔壁的说话。
        previous = cleaned[index - 1][1] if index else 0
        following = cleaned[index + 1][0] if index + 1 < len(cleaned) else size
        onset = speech_start(audio, previous, start, end)
        begin = max(0, onset-PAD, (previous+start)//2)
        finish = min(size, end+PAD, (end+following)//2)
        cursor = begin
        while finish-cursor > MAX_PHRASE:
            low = max(cursor+MIN_TAIL, cursor+TARGET_PHRASE-int(0.65*SAMPLE_RATE))
            high = min(cursor+MAX_PHRASE, finish-MIN_TAIL, cursor+TARGET_PHRASE+int(0.45*SAMPLE_RATE))
            target = None
            if onset < start:
                remaining = max(2, round((end - cursor) / TARGET_PHRASE))
                target = cursor + (end - cursor) // remaining
            cut = valley(audio, low, max(low, high), target)
            parts.append((cursor, cut))
            cursor = cut
        if finish > cursor:
            parts.append((cursor, finish))
    return parts


def choose_language(probs, allowed=None):
    candidates = {lang: probs[lang] for lang in allowed or probs if lang in probs}
    if not candidates:
        candidates = probs
    return max(candidates, key=candidates.get)


def transcribe_mixed(model, audio, regions=None, allowed=None):
    import torch
    import whisper
    use_fp16 = model.device.type == "cuda"
    cues = []
    counts = {}
    with torch.inference_mode():
        for start, end in split_regions(audio, regions):
            clip = audio[start:end]
            if not len(clip) or not np.any(clip):
                continue
            mel = whisper.log_mel_spectrogram(whisper.pad_or_trim(clip), n_mels=model.dims.n_mels).to(model.device)
            features = model.encoder(mel.unsqueeze(0).half() if use_fp16 else mel.unsqueeze(0).float())[0]
            _, probs = model.detect_language(features)
            language = choose_language(probs, allowed)
            # 每个片段使用独立语言 token，关闭之前的文本上下文，防止法语提示继续污染日语/韩语。
            options = whisper.DecodingOptions(language=language, task="transcribe", fp16=use_fp16, without_timestamps=True, beam_size=5, temperature=0)
            decoded = whisper.decode(model, features, options)
            text = decoded.text.strip()
            # Whisper 对无语音片段可能生成标点或幻觉；不要烧录这些空内容。
            if not any(char.isalnum() for char in text) or (decoded.no_speech_prob > 0.6 and decoded.avg_logprob < -1):
                continue
            cue = {
                "start": round(start/SAMPLE_RATE, 3),
                "end": round(end/SAMPLE_RATE, 3),
                "text": text,
                "language": language,
                "languageConfidence": round(float(probs.get(language, 0)), 3),
            }
            # 低置信度的短句保留真实音频的备选解码，译文阶段可结合上下文
            # 判断日语片假名是否其实是韩语/中文的误识别，而不是凭空编写台词。
            if probs.get(language, 0) < 0.92 or decoded.avg_logprob < -0.85:
                candidates = sorted((lang for lang in (allowed or probs) if lang != language and probs.get(lang, 0) >= 0.035), key=lambda lang: -probs[lang])[:2]
                alternatives = []
                for lang in candidates:
                    alt = whisper.decode(model, features, whisper.DecodingOptions(language=lang, task="transcribe", fp16=use_fp16, without_timestamps=True, beam_size=5, temperature=0))
                    alt_text = alt.text.strip()
                    if any(char.isalnum() for char in alt_text) and alt_text != text and alt.avg_logprob >= -1.35:
                        alternatives.append({"language": lang, "text": alt_text, "confidence": round(float(probs[lang]), 3)})
                if alternatives:
                    cue["alternatives"] = alternatives
            cues.append(cue)
            counts[language] = counts.get(language, 0) + 1
    languages = sorted(counts, key=lambda lang: -counts[lang])
    return {"language": languages[0] if len(languages) == 1 else "mixed", "languages": languages, "cues": cues}
