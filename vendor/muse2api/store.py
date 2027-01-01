"""账号池与任务存储（JSON 落盘，原子写）。"""
from __future__ import annotations

import json
import os
import tempfile
import threading
import time
import uuid
from statistics import median

from proxy import public_proxy

_LOCK = threading.Lock()

# 登录会话存在性检查；可用性仍须经上游认证（与 engine 一致）
# hatch_vml 是可选工作区令牌，缺失不能据此拒绝会话导入
ESSENTIAL_COOKIES = ("hatch_sess",)


def _is_pos(v) -> bool:
    try:
        return int(v) > 0
    except (TypeError, ValueError):
        return False


# hatch_vml 固定约 2 天，且不因使用而延长 —— 它就是决定账号寿命的那条 cookie。
# 实测对照：生成前后 synced_at 变了、也捞到新 cookie，但 4 条核心 cookie 的
# expires 一动不动。所以拿不到 hatch_vml 的 expires 时，按「导入时间 + 2 天」估算，
# 而不是退回到 hatch_native_auth_device 的 30 天（那个不决定生死，会误导用户）。
VML_TTL = 2 * 86400

# 额度是从 Muse 网页读取的缓存。超过这个时间后只作为排序提示，不能拿旧缓存
# 把账号硬判成不可用，否则用户刷新前台额度后，后台仍可能继续错误地跳过账号。
VIDEO_QUOTA_CACHE_TTL = 12 * 3600


def _number_from_quota_text(value) -> float | None:
    """把「7.9 亿个词元」「1B tokens left」「0」转换成可比较的数值。"""
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return float(value)
    if not isinstance(value, str):
        return None
    import re
    match = re.search(r"([\d,.]+)\s*(亿|万|千|billion|million|thousand|bn|mn|b|m|k)?", value, re.I)
    if not match:
        return None
    try:
        base = float(match.group(1).replace(",", ""))
    except ValueError:
        return None
    unit = (match.group(2) or "").lower()
    scale = {
        "亿": 1e8, "万": 1e4, "千": 1e3,
        "billion": 1e9, "bn": 1e9, "b": 1e9,
        "million": 1e6, "mn": 1e6, "m": 1e6,
        "thousand": 1e3, "k": 1e3,
    }
    return base * scale.get(unit, 1)


def video_quota_blocked(account: dict, now: int | None = None) -> bool:
    """返回账号是否可以在视频调度中提前跳过。

    只拦截新鲜且明确耗尽的额度。缺少额度缓存、额度读取失败或缓存过期时
    仍允许尝试，避免一次旧数据让整个账号池无法出片。
    """
    quota = account.get("quota")
    if not isinstance(quota, dict) or quota.get("found") is False:
        return False
    try:
        checked_at = int(quota.get("checked_at") or 0)
    except (TypeError, ValueError):
        return False
    now = int(time.time()) if now is None else int(now)
    if checked_at <= 0 or now - checked_at > VIDEO_QUOTA_CACHE_TTL:
        return False
    try:
        weekly = float(quota.get("weekly_used_pct"))
    except (TypeError, ValueError):
        return False
    if weekly < 100:
        return False

    # 周额度满后，Muse 仍允许使用额外赠送词元。只有额外额度也明确为 0 或
    # 100% 已用时才跳过这个账号。
    try:
        extra_used = float(quota.get("extra_used_pct"))
    except (TypeError, ValueError):
        extra_used = None
    if extra_used is not None and extra_used >= 100:
        return True
    extra_left = _number_from_quota_text(quota.get("extra_left"))
    return extra_left is not None and extra_left <= 0


def quota_cache_stale(account: dict, now: int | None = None) -> bool:
    """判断额度是否需要后台重新读取。缺失、读取失败和超过 12 小时都算过期。"""
    quota = account.get("quota")
    if not isinstance(quota, dict) or quota.get("found") is False:
        return True
    try:
        checked_at = int(quota.get("checked_at") or 0)
    except (TypeError, ValueError):
        return True
    now = int(time.time()) if now is None else int(now)
    return checked_at <= 0 or now - checked_at > VIDEO_QUOTA_CACHE_TTL


def min_expiry(cookies_exp: dict | None) -> int | None:
    """核心 cookie 里最早过期的那个（通用兜底，不区分哪条决定寿命）。"""
    if not cookies_exp:
        return None
    vals = []
    for name in ESSENTIAL_COOKIES:
        v = cookies_exp.get(name)
        try:
            v = int(v)
        except (TypeError, ValueError):
            continue
        if v > 0:
            vals.append(v)
    if not vals:
        for v in cookies_exp.values():
            try:
                v = int(v)
            except (TypeError, ValueError):
                continue
            if v > 0:
                vals.append(v)
    return min(vals) if vals else None


def account_expiry(cookies_exp: dict | None,
                   base_ts: int | None = None) -> int | None:
    """账号实际失效时间。

    优先级：
      1) hatch_vml 的真实 expires（最准）；
      2) 拿不到就用 base_ts(导入/同步时刻) + VML_TTL 估算 —— 因为寿命就是 2 天；
      3) 都没有再退回核心 cookie 最早过期。
    """
    ce = cookies_exp or {}
    vml = ce.get("hatch_vml")
    if _is_pos(vml):
        return int(vml)
    if base_ts:
        return int(base_ts) + VML_TTL
    return min_expiry(ce)


def _read(path: str, default):
    if not os.path.isfile(path):
        return default
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:  # noqa: BLE001
        return default


def _write(path: str, obj, *, compact=False):
    d = os.path.dirname(path)
    os.makedirs(d, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=d)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            if compact:
                f.write(json.dumps(obj, ensure_ascii=False, separators=(",", ":")))
            else:
                json.dump(obj, f, ensure_ascii=False, indent=1)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


def _rank_short_video_accounts(candidates, seconds, now):
    """同长度的真实用时加权轮换。空闲越久越优先，慢账号仍能轮到，不等待指定账号。"""
    costs, failures = {}, {}
    for account in candidates:
        row = (account.get("video_capabilities") or {}).get(str(int(seconds))) or {}
        samples = [s for s in row.get("samples") or []
                   if isinstance(s, dict) and isinstance(s.get("elapsed"), (int, float)) and s["elapsed"] > 0]
        times = [s["elapsed"] for s in samples if s.get("ok")]
        if times:
            # 快速报错不等于出片快，按每条成片分摊失败耗时。
            costs[account["id"]] = median(times) + sum(s["elapsed"] for s in samples if not s.get("ok")) / len(times)
        elif samples:
            failures[account["id"]] = sum(s["elapsed"] for s in samples)
    if not costs:
        return
    typical = median(costs.values())
    # 新账号先试用，无对应时长样本的账号使用池内中位数。
    def priority(a):
        last = a.get("last_used") or 0
        cost = costs.get(a["id"], typical) + failures.get(a["id"], 0)
        return (not last, (now - last) / cost)
    candidates.sort(key=priority, reverse=True)


class Store:
    def __init__(self, cfg):
        self.cfg = cfg
        self.accounts: list[dict] = _read(cfg.accounts_file, [])
        for a in self.accounts:
            ce = a.get("cookies_exp") or {}
            if _is_pos(ce.get("hatch_vml")):
                a["expires_at"] = int(ce["hatch_vml"])
        self.tasks: dict[str, dict] = _read(cfg.tasks_file, {})

    # ---------- 账号 ----------
    def add_account(self, cookies: dict, label: str = "",
                    cookies_exp: dict | None = None) -> dict:
        with _LOCK:
            aid = uuid.uuid4().hex[:12]
            exp = {k: int(v) for k, v in (cookies_exp or {}).items()
                   if _is_pos(v)}
            now = int(time.time())
            acc = {"id": aid, "label": label or aid, "cookies": cookies,
                   "cookies_exp": exp, "expires_at": account_expiry(exp, now),
                   "expiry_anchor": None,
                   "enabled": True, "created_at": now,
                   "last_used": None, "last_keepalive": None, "use_count": 0,
                   "ok": None, "note": "", "synced_at": None}
            self.accounts.append(acc)
            _write(self.cfg.accounts_file, self.accounts)
            return acc

    @staticmethod
    def public_account(account: dict) -> dict:
        item = {k: v for k, v in account.items() if k not in ("cookies", "proxy")}
        history = item.pop("video_history", {})
        today = time.strftime("%Y-%m-%d")
        item["video_days"] = [dict(history.get(day, {"success": 0}), day=day)
                              for day in sorted(set(history) | {today}, reverse=True)[:7]]
        item["proxy"] = public_proxy(account.get("proxy"))
        item["cookie_count"] = len(account.get("cookies", {}))
        return item

    def list_accounts(self) -> list[dict]:
        out = []
        for a in self.accounts:
            item = self.public_account(a)
            ce = a.get("cookies_exp") or {}
            if _is_pos(ce.get("hatch_vml")):
                item["expires_at"] = int(ce["hatch_vml"])
            item["cookie_count"] = len(a.get("cookies", {}))
            item["essential_ok"] = all(
                a.get("cookies", {}).get(n) for n in ESSENTIAL_COOKIES)
            # 有效期是 hatch_vml 的实测 expires，还是按「2 天寿命」推算的
            item["expires_estimated"] = not _is_pos(ce.get("hatch_vml"))
            out.append(item)
        return out

    def delete_account(self, aid: str) -> bool:
        with _LOCK:
            n = len(self.accounts)
            self.accounts = [a for a in self.accounts if a["id"] != aid]
            _write(self.cfg.accounts_file, self.accounts)
            return len(self.accounts) != n

    def pick_account(self, preferred_id: str | None = None, rotate: bool = True,
                     force_rotate: bool = False, exclude_id: str | None = None,
                     exclude_ids: set[str] | list[str] | None = None,
                     prefer_ids: set[str] | list[str] | None = None,
                     record_use: bool = True, short_video_seconds: int | None = None) -> dict | None:
        """选择可用账号：优先复用当前已预热的健康账号（减少切号重连耗时），每满 15 次或遇错自动轮转。
        exclude_ids: 需要排除的账号 ID 集合（例如正在被其他并发线程占用的账号）。
        prefer_ids: 优先派给的账号 ID 集合（如 15 秒视频只在部分账号能出）。优先账号还在、只是忙（被占用）时
        返回 None 让调用方排队等，绝不回落到普通账号（回落可能出 10 秒）；只有优先账号本身都不可用
        （被禁 / 没 cookie / 被标失效）时才退回普通轮换。"""
        with _LOCK:
            live = [a for a in self.accounts if a.get("enabled", True) and a.get("cookies")]
            if not live:
                return None
            blocked = set(exclude_ids or [])
            if exclude_id:
                blocked.add(exclude_id)
            if blocked:
                available = [a for a in live if a["id"] not in blocked]
                if available:
                    live = available
                elif exclude_ids is not None:
                    # 并发模式下要求避开所有繁忙账号，但当前无剩余空闲账号
                    return None
                elif len(live) > 1:
                    live = [a for a in live if a["id"] != exclude_id] or live
            if preferred_id and not rotate and not force_rotate:
                for a in live:
                    if a["id"] == preferred_id and a.get("ok") is not False:
                        self._sticky_id = preferred_id
                        self._sticky_count = 1
                        if record_use:
                            a["last_used"] = time.time()
                            a["use_count"] = a.get("use_count", 0) + 1
                            _write(self.cfg.accounts_file, self.accounts)
                        return a
            healthy = [a for a in live if a.get("ok") is not False]
            candidates = healthy if healthy else live
            prefer = set(prefer_ids or ())
            if prefer:
                # 15 秒这类只在特定账号成立的请求：优先账号没空就返回 None 让调用方排队等，
                # 绝不回落到普通账号（回落可能出 10 秒）。只有优先账号本身都不可用（被禁/没
                # cookie/被标失效）时才退回普通轮换，避免死等。
                prefer_pool = [a for a in self.accounts
                               if a.get("enabled", True) and a.get("cookies") and a["id"] in prefer]
                if prefer_pool:
                    preferred = [a for a in candidates if a["id"] in prefer]
                    if preferred:
                        candidates = preferred
                    elif any(a.get("ok") is not False for a in prefer_pool):
                        return None
            candidates.sort(key=lambda a: (a.get("last_used") or 0.0, a.get("use_count") or 0))
            if short_video_seconds:
                _rank_short_video_accounts(candidates, short_video_seconds, time.time())
            acc = candidates[0]
            self._sticky_id = acc["id"]
            self._sticky_count = 1
            if record_use:
                acc["last_used"] = time.time()
                acc["use_count"] = acc.get("use_count", 0) + 1
                _write(self.cfg.accounts_file, self.accounts)
            return acc

    def touch_keepalive(self, aid: str, ok: bool | None = True, note: str = ""):
        """ok=None 仅记录未确认的检测；保留上次账号状态、成功保活时间和有效期。"""
        with _LOCK:
            now_ts = int(time.time())
            for a in self.accounts:
                if a["id"] == aid:
                    if ok is not None:
                        a["ok"] = ok
                    if ok is True:
                        a["last_keepalive"] = now_ts
                        # ponytail: 只信实际 Cookie 到期时间或原导入锚点，不凭检测成功虚推 48h。
                        a["expires_at"] = account_expiry(
                            a.get("cookies_exp"), a.get("expiry_anchor") or a.get("created_at"))
                    if note:
                        a["note"] = note[:300]
                    a["checked_at"] = now_ts
            _write(self.cfg.accounts_file, self.accounts)

    def record_video(self, aid: str, limited: bool = False, *, timed_out: bool = False):
        """Count local video outcomes, not quota or billing units."""
        with _LOCK:
            account = self.get_account(aid)
            if not account:
                return
            now = time.localtime()
            day = time.strftime("%Y-%m-%d", now)
            history = dict(account.get("video_history", {}))
            row = dict(history.get(day, {"success": 0}))
            if timed_out:
                row["timeouts"] = row.get("timeouts", 0) + 1
            elif limited:
                row.setdefault("firstLimit", time.strftime("%H:%M:%S", now))
                row.setdefault("atLimit", row["success"])
            else:
                row["success"] += 1
                # 成功实测优先于缓存，保留清除标记，避免重启后从旧失败记录再导入。
                account["weekly_video_limited_at"] = 0
            history[day] = row
            account["video_history"] = {d: history[d] for d in sorted(history)[-7:]}
            _write(self.cfg.accounts_file, self.accounts)

    def video_quota_blocked_ids(self, now: int | None = None) -> set[str]:
        """列出有新鲜缓存且周额度、赠送额度都已耗尽的账号。"""
        return {a["id"] for a in self.accounts
                if a.get("enabled", True) and a.get("cookies")
                and video_quota_blocked(a, now)}

    def record_video_capability(self, aid: str, duration: int | None,
                                success: bool, elapsed: float | None = None,
                                actual_seconds: float | None = None):
        """记录账号对指定视频时长的实测结果，供后续调度选择账号。

        只保留每个时长最近 8 次结果，避免账号文件无限增长。旧版本账号没有
        这个字段时会自动补齐，不影响现有登录和额度数据。
        """
        if not duration or duration <= 0:
            return
        with _LOCK:
            account = self.get_account(aid)
            if not account:
                return
            capabilities = dict(account.get("video_capabilities") or {})
            key = str(int(duration))
            row = dict(capabilities.get(key) or {"success": 0, "failure": 0, "samples": []})
            samples = list(row.get("samples") or [])
            sample = {"ok": bool(success), "at": int(time.time())}
            if elapsed is not None:
                try:
                    sample["elapsed"] = round(max(0.0, float(elapsed)), 3)
                except (TypeError, ValueError):
                    pass
            if actual_seconds is not None:
                try:
                    sample["actual"] = round(max(0.0, float(actual_seconds)), 3)
                except (TypeError, ValueError):
                    pass
            samples.append(sample)
            samples = samples[-8:]
            row["samples"] = samples
            row["success"] = sum(1 for item in samples if item.get("ok"))
            row["failure"] = sum(1 for item in samples if not item.get("ok"))
            row["last_at"] = sample["at"]
            capabilities[key] = row
            account["video_capabilities"] = capabilities
            _write(self.cfg.accounts_file, self.accounts)

    def mark(self, aid: str, ok: bool, note: str = ""):
        with _LOCK:
            for a in self.accounts:
                if a["id"] == aid:
                    a["ok"] = ok
                    a["note"] = note[:300]
                    a["checked_at"] = int(time.time())
            _write(self.cfg.accounts_file, self.accounts)

    def get_account(self, aid: str) -> dict | None:
        for a in self.accounts:
            if a["id"] == aid:
                return a
        return None

    def update_account(self, aid: str, **kw) -> dict | None:
        """更新标签 / 启用状态 / cookies / 有效期等；值为 None 的字段跳过。

        传了 cookies_exp 会自动重算 expires_at，不用调用方自己算。
        估算锚点 expiry_anchor 的维护规则（避免有效期被反复虚推）：
          - 读到了 hatch_vml 的真实 expires  -> 清空锚点，直接用真值；
          - 读不到且锚点为空                -> 把锚点钉在当下（只钉一次）；
          - 补入全新会话 cookie（重登）      -> 调用方显式传 expiry_anchor=now 重置。
        """
        with _LOCK:
            for a in self.accounts:
                if a["id"] == aid:
                    for k, v in kw.items():
                        if v is not None or k == "ok":
                            a[k] = v
                    if "cookies_exp" in kw and kw["cookies_exp"] is not None:
                        ce = a["cookies_exp"]
                        if _is_pos(ce.get("hatch_vml")):
                            a["expiry_anchor"] = None
                        elif not a.get("expiry_anchor"):
                            a["expiry_anchor"] = int(time.time())
                        a["expires_at"] = account_expiry(
                            ce, a.get("expiry_anchor") or a.get("created_at"))
                    _write(self.cfg.accounts_file, self.accounts)
                    return a
        return None

    def stats(self) -> dict:
        now = int(time.time())
        total = len(self.accounts)
        enabled = sum(1 for a in self.accounts if a.get("enabled", True))
        bad = sum(1 for a in self.accounts
                  if a.get("enabled", True) and a.get("ok") is False)
        healthy = sum(1 for a in self.accounts
                      if a.get("enabled", True) and a.get("ok") is True)
        expiring = sum(1 for a in self.accounts
                       if a.get("enabled", True)
                       and a.get("expires_at")
                       and a["expires_at"] - now < 3 * 86400)
        expired = sum(1 for a in self.accounts
                      if a.get("enabled", True)
                      and a.get("expires_at") and a["expires_at"] <= now)
        return {"total": total, "enabled": enabled, "disabled": total - enabled,
                "healthy": healthy, "error": bad,
                "expiring": expiring, "expired": expired}

    # ---------- 任务 ----------
    def create_task(self, kind: str, prompt: str, *, api_prompt: str | None = None) -> dict:
        with _LOCK:
            tid = "task_" + uuid.uuid4().hex[:20]
            t = {"id": tid, "object": "task", "kind": kind, "prompt": prompt,
                 "status": "queued", "created_at": int(time.time()),
                 "updated_at": int(time.time()), "result": None, "error": None,
                 "steps": [{"key": "submitted", "label": "已提交任务", "detail": "", "status": "done", "at": int(time.time())}]}
            if api_prompt is not None:
                t.update(api_prompt=api_prompt, queue_elapsed=0.0, progress=10)
            # 一次写入完整初始状态，落盘失败时不向查询接口暴露未启动的任务。
            _write(self.cfg.tasks_file, {**self.tasks, tid: t}, compact=True)
            self.tasks[tid] = t
            return t

    def update_task(self, tid: str, **kw):
        with _LOCK:
            t = self.tasks.get(tid)
            if not t:
                return None
            t.update(kw)
            t["updated_at"] = int(time.time())
            _write(self.cfg.tasks_file, self.tasks, compact=True)
            return t

    def get_task(self, tid: str) -> dict | None:
        return self.tasks.get(tid)

    def list_tasks(self, limit: int = 50) -> list[dict]:
        items = sorted(self.tasks.values(),
                       key=lambda t: t.get("created_at") or 0, reverse=True)
        return items[:limit]

    def delete_task(self, tid: str) -> bool:
        with _LOCK:
            if tid in self.tasks:
                del self.tasks[tid]
                _write(self.cfg.tasks_file, self.tasks, compact=True)
                return True
            return False

    def clear_tasks(self, keep: int = 0) -> int:
        with _LOCK:
            items = sorted(self.tasks.values(),
                           key=lambda t: t.get("created_at") or 0, reverse=True)
            keep_ids = {t["id"] for t in items[:keep]}
            removed = len(self.tasks) - len(keep_ids)
            self.tasks = {k: v for k, v in self.tasks.items() if k in keep_ids}
            _write(self.cfg.tasks_file, self.tasks, compact=True)
            return max(0, removed)
