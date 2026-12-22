"""Offline verification for the user-selected Muse video duration."""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import app  # noqa: E402


ffmpeg = shutil.which("ffmpeg")
if not ffmpeg:
    print("SKIP: ffmpeg not installed")
    raise SystemExit(0)


def duration(path: Path) -> float:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "format=duration",
         "-of", "default=noprint_wrappers=1:nokey=1", str(path)],
        check=True, capture_output=True, text=True,
    )
    return float(result.stdout.strip())


with tempfile.TemporaryDirectory() as directory:
    source = Path(directory) / "source.mp4"
    subprocess.run(
        [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi",
         "-i", "testsrc=size=320x180:rate=24", "-f", "lavfi", "-i",
         "sine=frequency=440:sample_rate=44100", "-t", "2", "-c:v", "libx264",
         "-pix_fmt", "yuv420p", "-c:a", "aac", str(source)],
        check=True, capture_output=True,
    )
    result = {"kind": "video", "path": str(source), "filename": source.name,
              "size": source.stat().st_size, "ext": ".mp4", "mime": "video/mp4"}
    normalized = app._normalize_video_duration(result, 1)
    assert normalized.get("duration_normalized") is True
    assert abs(duration(source) - 1.0) < 0.08, duration(source)
    assert normalized["size"] == source.stat().st_size
    assert normalized["requested_seconds"] == 1
    print("PASS: Muse video output is trimmed to the selected duration")
