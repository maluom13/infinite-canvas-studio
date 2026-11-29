import { Alert, Button, Input, Tag } from "antd";
import { LogIn, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

/**
 * Muse2API 账号区。
 *
 * 为什么要单独一块：Muse2API 是标准 OpenAI 接口，账号靠浏览器会话导入，
 * 和旁边 MuseCanvas 那套（install.json → 池 + 协议）完全是两条线。
 * 但它对用户来说就是「我的 Muse 账号」，所以放在同一个 Muse 面板里，
 * 而不是把人赶去「渠道」页自己配。
 *
 * 只有探测到 18610 上有 Muse2API 时才显示，没装的人看不到这一块。
 */

const BASE_KEY = "muse2api.base";
const API_KEY = "muse2api.key";

type Account = { id?: string; label?: string; enabled?: boolean; status?: string; expires_at?: number };
type Stats = { total?: number; healthy?: number; expired?: number; error?: number };

function readStore(name: string, fallback = "") {
    try {
        return localStorage.getItem(name) || fallback;
    } catch {
        return fallback;
    }
}

function writeStore(name: string, value: string) {
    try {
        localStorage.setItem(name, value);
    } catch {
        // 隐私模式下写不进去，忽略
    }
}

export function ConfigMuse2api() {
    const [available, setAvailable] = useState(false);
    const [base, setBase] = useState(() => readStore(BASE_KEY, "http://127.0.0.1:18610"));
    const [apiKey, setApiKey] = useState(() => readStore(API_KEY));
    const [accounts, setAccounts] = useState<Account[]>([]);
    const [stats, setStats] = useState<Stats | null>(null);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState("");
    const [label, setLabel] = useState("");

    // 探测：不需要 key，用来决定这块要不要显示
    useEffect(() => {
        let alive = true;
        void (async () => {
            try {
                const response = await fetch(`/muse2api/probe?base=${encodeURIComponent(base)}`, { cache: "no-store" });
                const data = (await response.json()) as { available?: boolean };
                if (alive) setAvailable(Boolean(data?.available));
            } catch {
                if (alive) setAvailable(false);
            }
        })();
        return () => {
            alive = false;
        };
    }, [base]);

    const loadAccounts = useCallback(async () => {
        if (!apiKey) return;
        try {
            const response = await fetch(`/muse2api/accounts?base=${encodeURIComponent(base)}`, {
                cache: "no-store",
                headers: { "X-Muse2API-Key": apiKey },
            });
            const data = (await response.json()) as { accounts?: Account[]; stats?: Stats; error?: string; detail?: string };
            if (data?.error || data?.detail) {
                setMessage(String(data.error || data.detail));
                return;
            }
            setAccounts(data.accounts || []);
            setStats(data.stats || null);
            setMessage("");
        } catch (error) {
            setMessage(`读取账号失败：${error instanceof Error ? error.message : String(error)}`);
        }
    }, [base, apiKey]);

    useEffect(() => {
        if (available && apiKey) void loadAccounts();
    }, [available, apiKey, loadAccounts]);

    if (!available) return null;

    const saveAndReload = () => {
        writeStore(BASE_KEY, base);
        writeStore(API_KEY, apiKey);
        void loadAccounts();
    };

    const startLogin = async () => {
        if (!apiKey) {
            setMessage("先填下面的 API Key（在 Muse2API 的 .env 里，m2a_ 开头）");
            return;
        }
        writeStore(BASE_KEY, base);
        writeStore(API_KEY, apiKey);
        setBusy("login");
        setMessage("");
        try {
            const params = new URLSearchParams({ base, key: apiKey });
            if (label.trim()) params.set("label", label.trim());
            const response = await fetch(`/muse2api/login?${params.toString()}`, { method: "POST" });
            const data = (await response.json()) as { ok?: boolean; message?: string; error?: string };
            setMessage(data.ok ? data.message || "已打开登录窗口" : data.error || "启动失败");
            if (data.ok) {
                // 登录要人操作，等一会儿再刷新一次，让人看到结果
                window.setTimeout(() => void loadAccounts(), 15000);
            }
        } catch (error) {
            setMessage(`启动失败：${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setBusy("");
        }
    };

    return (
        <div className="space-y-3 rounded-lg border border-cyan-300/60 bg-cyan-50/50 p-4 dark:border-cyan-800 dark:bg-cyan-950/20">
            <div className="flex flex-wrap items-center gap-2">
                <span className="text-base font-semibold">Muse2API 账号</span>
                <Tag color="cyan">已连接 {base.replace(/^https?:\/\//, "")}</Tag>
                <Tag color={accounts.length ? "success" : "warning"}>
                    {accounts.length ? `${accounts.length} 个账号` : "还没有账号"}
                </Tag>
                {stats?.healthy != null ? <Tag>{stats.healthy} 个可用</Tag> : null}
            </div>

            <p className="text-xs opacity-65">
                这里管理的是 Muse2API（标准 OpenAI 接口）的账号。下面那一大块 MuseCanvas 的说明对本通道不适用，可以忽略。
            </p>

            <div className="grid gap-2 sm:grid-cols-2">
                <Input aria-label="Muse2API 地址" value={base} onChange={(event) => setBase(event.target.value)} placeholder="http://127.0.0.1:18610" />
                <Input.Password aria-label="Muse2API 密钥" value={apiKey} onChange={(event) => setApiKey(event.target.value)} placeholder="M2A_ 开头的 API Key" />
            </div>
            <div className="flex flex-wrap gap-2">
                <Button size="small" onClick={saveAndReload} loading={busy === "reload"}>
                    保存并刷新
                </Button>
                <Button size="small" icon={<RefreshCw className="size-3.5" />} onClick={() => void loadAccounts()}>
                    刷新账号
                </Button>
            </div>

            <div className="space-y-2 border-t border-cyan-300/40 pt-3 dark:border-cyan-800/60">
                <div className="text-sm font-medium">添加 Muse 账号</div>
                <p className="text-xs opacity-65">点按钮会弹出一个独立浏览器窗口，在里面登录 muse.ai。登录完账号自动出现，窗口可以关掉。</p>
                <div className="flex flex-wrap gap-2">
                    <Input
                        aria-label="账号备注"
                        className="max-w-[220px]"
                        placeholder="备注（可不填）"
                        value={label}
                        onChange={(event) => setLabel(event.target.value)}
                    />
                    <Button type="primary" icon={<LogIn className="size-4" />} loading={busy === "login"} onClick={() => void startLogin()}>
                        添加 Muse 账号（弹出登录窗口）
                    </Button>
                </div>
            </div>

            {message ? <Alert showIcon type="info" title={message} /> : null}

            {accounts.length ? (
                <div className="space-y-1">
                    {accounts.map((account, index) => (
                        <div key={account.id || index} className="flex flex-wrap items-center gap-2 rounded-md bg-white/60 px-3 py-2 text-xs dark:bg-white/5">
                            <span className="font-medium">{account.label || account.id || `账号 ${index + 1}`}</span>
                            <Tag color={account.status === "error" ? "error" : account.enabled === false ? "default" : "success"}>
                                {account.status === "error" ? "异常" : account.enabled === false ? "已停用" : "可用"}
                            </Tag>
                            {account.expires_at ? <span className="opacity-60">有效期至 {new Date(account.expires_at * 1000).toLocaleString()}</span> : null}
                        </div>
                    ))}
                </div>
            ) : (
                <p className="text-xs opacity-55">还没有账号。点上面的按钮登录一次即可，登录后这里会列出来。</p>
            )}

            <p className="text-xs opacity-55">出图时请在「渠道」里用 OpenAI 格式指向 {base}/v1，模型选 muse-image（图片）或 muse-video（视频）。</p>
        </div>
    );
}
