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
    # 40 MB 以上缓冲，几个任务一起跑就会 malloc failed（面板上是一大段 encoder 报错）。
    # 片段只用来给模型做参考，1080 长边足够，顺便把 60fps 降到 30fps。
    # 长边压到 1920 以内（4K 竖拍 2160x3840 → 1080x1920）；force_divisible_by=2 保证偶数。
    scale = "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-ss', str(begin), '-i', source, '-t', str(finish - begin),
                    '-map', '0:v:0', '-map', '0:a?', '-vf', scale, '-r', '30',
                    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-threads', '2',
                    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', clip], check=True)
    subprocess.run([ffmpeg, '-y', '-loglevel', 'error', '-i', clip, '-frames:v', '1', frame], check=True)
    if file_list:
        result.append({'start': begin, 'end': finish})
    else:
        with open(clip, 'rb') as f: video_data = base64.b64encode(f.read()).decode('ascii')
        with open(frame, 'rb') as f: image_data = base64.b64encode(f.read()).decode('ascii')
        result.append({'start': begin, 'end': finish, 'video': video_data, 'image': image_data})
with open(output, 'w', encoding='utf-8') as f: json.dump({'scenes': result}, f, ensure_ascii=False)
