"""Local calendar-day video pauses. Keep image, text and account health independent."""
import datetime
import json
import os
import re
import time
from store import _write


def daily_limit(error):
    return any(term in str(error).lower() for term in (
        "今日视频次数已用完", "每日视频生成数量上限", "daily video generation limit"))


def weekly_video_limit(error):
    return any(term in str(error).lower() for term in (
        "每周视频生成数量上限", "本周视频次数已用完", "weekly video generation limit",
        "weekly limit for video generation", "weekly video quota"))


def quota_limit(error):
    """周额度和赠送额度都耗尽时也进入可恢复等待队列。"""
    text = str(error).lower()
    return not weekly_video_limit(text) and any(term in text for term in (
        "周额度与赠送额度都已用完", "weekly quota", "weekly limit", "extra quota"))


def recoverable_limit(error):
    return daily_limit(error) or quota_limit(error)


def blocked_ids(accounts):
    today = time.strftime("%Y-%m-%d")
    return {a["id"] for a in accounts if a.get("video_history", {}).get(today, {}).get("firstLimit")}


def seed_history(store):
    # Only terminal, attributed errors are evidence on older installations.
    today = time.strftime("%Y-%m-%d")
    events = sorted((t for t in store.tasks.values() if t.get("kind") == "video" and t.get("account")
                     and time.strftime("%Y-%m-%d", time.localtime(t.get("updated_at") or 0)) == today),
                    key=lambda t: t["updated_at"])
    for acc in store.accounts:
        if today in acc.get("video_history", {}):
            continue
        row = {"success": 0}
        for t in events:
            if t["account"] != acc["id"]:
                continue
            if t["status"] == "completed":
                row["success"] += 1
            elif t["status"] == "failed" and daily_limit(t.get("error")):
                row.setdefault("firstLimit", time.strftime("%H:%M:%S", time.localtime(t["updated_at"])))
                row.setdefault("atLimit", row["success"])
        if row["success"] or "firstLimit" in row:
            acc.setdefault("video_history", {})[today] = row


def pending_path(directory, tid):
    if not re.fullmatch(r"task_[a-f0-9]{20}", tid):
        raise ValueError("invalid task id")
    return os.path.join(directory, "pending-video", tid + ".json")


def defer(store, directory, tid, refs, timeout, duration, reason=None):
    path = pending_path(directory, tid)
    _write(path, {"refs": refs, "timeout": timeout, "duration": duration})
    tomorrow = (datetime.date.today() + datetime.timedelta(days=1)).isoformat()
    store.update_task(tid, status="waiting_quota", resume_day=tomorrow, progress=0,
                      error=None, last_error=reason or "视频额度暂不可用，等待次日自动恢复")


def claim(store, directory, tid):
    task = store.get_task(tid)
    if not task or task.get("status") != "waiting_quota" or task["resume_day"] > datetime.date.today().isoformat():
        return None
    path = pending_path(directory, tid)
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    store.update_task(tid, status="queued", progress=10, last_error="", resume_day=None)
    os.unlink(path)
    return data



def remove_pending(directory, tid):
    try:
        os.remove(pending_path(directory, tid))
    except FileNotFoundError:
        pass
