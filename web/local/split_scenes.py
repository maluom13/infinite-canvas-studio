import base64, json, os, subprocess, sys
sys.path.insert(0, os.path.join(os.environ.get("CANVAS_DATA_ROOT", "D:/CodexData/.codex/infinite-canvas"), "python"))
from scenedetect import detect, AdaptiveDetector, open_video

# 一次最多拆这么多镜：每个镜头会生成 4 个节点 + 2 次上传，
# 一部快剪 MV 能检测出上百个切点，硬拆会把页面拖死。
MAX_SCENES = 24
# 短于这个时长的「镜头」多半是闪白/闪黑，不是真正的切点
MIN_SECONDS = 0.35

source, output, work = sys.argv[1:4]
ffmpeg = os.environ.get("CANVAS_FFMPEG", "ffmpeg")
mode = sys.argv[4] if len(sys.argv) > 4 else ""
file_list = "files" in sys.argv[5:]

video = open_video(source)
duration = video.duration.get_seconds() if video.duration else 0
if not duration or duration <= 0:
    raise RuntimeError("无法读取视频时长，文件可能损坏或编码不受支持")

if mode == "segments":
    scenes = []
    start = 0.0
    while start < duration:
        end = min(start + 10, duration)
        scenes.append((start, end))
        start = end
    # 尾段太短：Muse 视频有最小时长（约 4 秒），以前短尾段提交时会被拉到 4 秒，
    # 结果比原片长、内容被拉伸，画面跟原片对不上。这里把不足最小时长的尾段并入上一段，
    # 让每一段都是「按真实时长提交、不长于原片」。
    MIN_SEGMENT_SECONDS = 4.0
    if len(scenes) > 1 and scenes[-1][1] - scenes[-1][0] < MIN_SEGMENT_SECONDS:
        last_start, _ = scenes.pop()
        prev_start, _ = scenes[-1]
        scenes[-1] = (prev_start, last_start + (duration - last_start))
else:
    scenes = [(start.get_seconds(), end.get_seconds()) for start, end in detect(source, AdaptiveDetector())]

scenes = [(start, min(end, duration)) for start, end in scenes if min(end, duration) - start >= MIN_SECONDS]
if not scenes:
    scenes = [(0.0, duration)]
if len(scenes) > MAX_SCENES:
    raise RuntimeError(f"检测到 {len(scenes)} 个镜头，超过 {MAX_SCENES} 个上限；请先精简视频，或改用拆段复刻")

result = []
for index, (begin, finish) in enumerate(scenes):
    clip = os.path.join(work, f'scene-{index:05d}.mp4')
    frame = os.path.join(work, f'scene-{index:05d}.jpg')
    # 源视频可能是 4K/8K（手机竖拍 2160x3840 很常见）。原分辨率重编码时 x264 一帧就要
    # 40 MB 以上缓冲，几个任务一起跑或内存紧张时就会 malloc failed / Cannot allocate memory。
    # 长边先按 1280 压（4K 竖拍 2160x3840 → 720x1280）；线程压到 1，避免和浏览器/Muse 抢内存。
    # 片段只用于模型参考，720p 完全够；机器内存吃紧时（只剩 1 GB）再逐级降到 960 / 720。
    for box in (1280, 960, 720):
        scale = f"scale=w='min({box},iw)':h='min({box},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
        cmd = [ffmpeg, '-y', '-loglevel', 'error', '-ss', str(begin), '-i', source, '-t', str(finish - begin),
               '-map', '0:v:0', '-map', '0:a?', '-vf', scale, '-r', '30',
               '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-threads', '1', '-filter_threads', '1',
               '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', clip]
        try:
            subprocess.run(cmd, check=True, capture_output=True)
            break
        except subprocess.CalledProcessError as error:
            text = (error.stderr or b'').decode('utf-8', 'replace') if isinstance(error.stderr, (bytes, bytearray)) else str(error)
            if box == 720 or 'memory' not in text.lower():
                raise
            # 内存不够就换更小的尺寸再来一次
            continue
    subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-i', clip, '-frames:v', '1', frame], check=True)
    if file_list:
        result.append({'start': begin, 'end': finish})
    else:
        with open(clip, 'rb') as f: video_data = base64.b64encode(f.read()).decode('ascii')
        with open(frame, 'rb') as f: image_data = base64.b64encode(f.read()).decode('ascii')
        result.append({'start': begin, 'end': finish, 'video': video_data, 'image': image_data})
with open(output, 'w', encoding='utf-8') as f: json.dump({'scenes': result}, f, ensure_ascii=False)
