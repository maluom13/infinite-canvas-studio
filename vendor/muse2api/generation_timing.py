"""Independent queue budget and generation task timing."""
from __future__ import annotations
import os
from pathlib import Path
import tempfile
import threading
import time
from pydantic import BaseModel, ConfigDict, Field

class QueueSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")
    queue_timeout: int = Field(default=3600, ge=0, le=86400)

class QueuePolicy:
    def __init__(self, path):
        self.path = Path(path)
        self.lock = threading.RLock()
        self.value = QueueSettings.model_validate_json(self.path.read_text()) if self.path.exists() else QueueSettings()

    def settings(self):
        with self.lock:
            return self.value.model_dump()

    def save(self, value):
        with self.lock:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd, tmp = tempfile.mkstemp(prefix=".queue-", dir=self.path.parent)
            try:
                with os.fdopen(fd, "w") as f:
                    f.write(value.model_dump_json()); f.flush(); os.fsync(f.fileno())
                os.replace(tmp, self.path)
                self.value = value.model_copy(deep=True)
            finally:
                if os.path.exists(tmp): os.unlink(tmp)

class TaskTiming:
    """Store queue, generation and total durations with consistent meanings."""
    def __init__(self, store, task_id):
        self.store, self.task_id = store, task_id
        self.created = time.monotonic()
        self.queue_elapsed = 0.0
        self.started = False
        self._last_progress = None
        self._lock = threading.RLock()
        self._branch = threading.local()
        self._finished = False

    def step(self, key, label, detail="", status="done", account_id=None, attempt=None, *, updates=None):
        """Append a user-visible lifecycle event to the task record.

        The API intentionally keeps these events small and non-sensitive. They make it
        possible for clients to explain where a video is without exposing prompts,
        cookies, browser URLs or raw account data.
        """
        item = {
            "key": str(key),
            "label": str(label),
            "detail": str(detail) if detail else "",
            "status": str(status),
            "at": int(time.time()),
        }
        if account_id:
            account = self.store.get_account(str(account_id)) or {}
            item["account"] = str(account_id)
            item["account_label"] = str(account.get("label") or account_id)
        if attempt is not None:
            item["attempt"] = int(attempt)
        # 两路生成共用同一条任务。读、追加、写入要连在一起，迟到的进度不能覆盖成片。
        with self._lock:
            if self._finished:
                return
            task = self.store.get_task(self.task_id) or {}
            steps = list(task.get("steps") or [])
            steps.append(item)
            self.store.update_task(self.task_id, steps=steps[-80:], **{"stage": label, **(updates or {})})
            self._finished = key in ("completed", "failed", "waiting_quota")

    def queued(self, seconds):
        self.queue_elapsed = seconds
        self.step("queue", "排队完成", f"等待 {seconds:.1f} 秒",
                  updates={"queue_elapsed": round(seconds, 1)})

    def acquired(self):
        self.started = True
        self.step("session", "已获得生成槽位", "正在准备 Muse 会话",
                  updates={"status": "processing", "started_at": time.time()})

    def account(self, aid, attempt):
        account = self.store.get_account(aid) or {}
        label = account.get("label") if isinstance(account, dict) else ""
        self._branch.account = aid
        self._branch.attempt = attempt
        detail = label or aid
        if attempt > 1:
            detail += f" · 第 {attempt} 次尝试"
        self.step("account", "已分配账号", detail, "done", aid, attempt,
                  updates={"account": aid, "account_label": label or "", "attempt": attempt})

    def error(self, message):
        self.step("retry", "账号尝试失败", message, "error",
                  getattr(self._branch, "account", None), getattr(self._branch, "attempt", None),
                  updates={"last_error": message})

    def progress(self, value):
        value = int(value or 0)
        if value == self._last_progress:
            return
        self._last_progress = value
        label = {15: "准备生成环境", 20: "等待页面响应", 25: "已观察到生成中标记", 40: "已收到回复，等待视频文件"}.get(value, "正在处理视频")
        self.step("generation", label, "根据页面状态记录，非渲染百分比", "process",
                  getattr(self._branch, "account", None), getattr(self._branch, "attempt", None),
                  updates={"progress": value, "stage": label})

    def finish(self):
        total = time.monotonic() - self.created
        return {"elapsed": round(max(0, total - self.queue_elapsed), 1) if self.started else 0,
                "queue_elapsed": round(self.queue_elapsed, 1), "total_elapsed": round(total, 1)}
