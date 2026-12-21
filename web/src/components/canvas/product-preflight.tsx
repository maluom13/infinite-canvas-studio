import { Button, Checkbox } from "antd";
import { useEffect, useRef, useState } from "react";
import type { AgentEngine } from "@/lib/agent/agent-engine";
import type { DirectorShot } from "@/lib/canvas/auto-short-film";
import { shotWarnings } from "@/lib/canvas/direction-brief";
import { reviewStoryboard, type ProductBrief } from "@/services/api/product-preflight";

type Report = { engine: AgentEngine; error?: string; findings?: Awaited<ReturnType<typeof reviewStoryboard>> };
const label = (engine: AgentEngine) => engine === "codex" ? "Codex" : "WorkBuddy";

export function ProductPreflight({ brief, cards, input, disabled }: {
    brief: ProductBrief; cards: DirectorShot[]; input: string; disabled: boolean;
}) {
    const [dual, setDual] = useState(false);
    const [reports, setReports] = useState<Report[]>([]);
    const request = useRef<AbortController | null>(null);
    useEffect(() => () => request.current?.abort(), []);
    const pending = reports.some(r => !r.error && !r.findings);
    const warnings = shotWarnings(cards);
    async function run() {
        if (request.current) return;
        const controller = new AbortController();
        request.current = controller;
        const engines = [brief.engine];
        if (dual) engines.push(brief.engine === "codex" ? "workbuddy" : "codex");
        setReports(engines.map(engine => ({ engine })));
        const image = brief.readImage();
        await Promise.all(engines.map(async engine => {
            let report: Report;
            try {
                const findings = await reviewStoryboard(engine, await image, input, cards.length, controller.signal);
                report = { engine, findings };
            } catch (e) {
                report = { engine, error: e instanceof Error ? e.message : "预审失败" };
            }
            if (!controller.signal.aborted) setReports(prev => prev.map(row => row.engine === engine ? report : row));
        }));
        request.current = null;
    }
    return <section className="space-y-2 rounded-xl border border-blue-500/25 bg-blue-500/5 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
            <Button size="small" type="primary" loading={pending} disabled={disabled || !cards.length} onClick={run}>AI 分镜预审</Button>
            <Checkbox checked={dual} disabled={pending} onChange={e => { setDual(e.target.checked); setReports([]); }}>双引擎复核</Checkbox>
            <span className="opacity-75">仅在点击后将商品原图与分镜送交 {dual ? "Codex 和 WorkBuddy" : label(brief.engine)}，消耗模型额度。不会改稿或开机。</span>
        </div>
        <div className="max-h-44 space-y-1 overflow-auto">
            {warnings.map(w => <p key={w} className="text-amber-600 dark:text-amber-300">本地检查 · {w}</p>)}
            {reports.map(({ engine, error, findings }) => <div key={engine}>
                <strong>{label(engine)} · </strong>
                {error ? <span className="text-red-500">{error}</span> : !findings ? "正在逐镜检查…" :
                    findings.length ? findings.length + " 镜建议调整" : "已检查 " + cards.length + " 镜，未发现明显问题"}
                {findings?.map(f => <p key={f.index} className="my-1 leading-5">
                    <Button size="small" type="link" onClick={() => document.getElementById("board-shot-" + f.index)?.scrollIntoView({ block: "center" })}>第 {f.index} 镜</Button>
                    {f.issue}　<span className="text-blue-600 dark:text-blue-300">{f.suggestion}</span>
                </p>)}
            </div>)}
        </div>
    </section>;
}
