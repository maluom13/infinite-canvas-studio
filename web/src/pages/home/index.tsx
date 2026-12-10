import { ArrowRight, ArrowUpRight, AudioLines, Image as ImageIcon, ImagePlus, Plus, Sparkles, Type, Upload, Video } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button, Image, Tag } from "antd";
import { useNavigate } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";

import { fetchPrompts, type Prompt } from "@/services/api/prompts";
import { resolveImageUrl } from "@/services/image-storage";
import { navigationTools } from "@/constant/navigation-tools";
import { useCanvasStore } from "@/stores/canvas/use-canvas-store";
import { CanvasNodeType } from "@/types/canvas";
import { hasAgentUrlBootstrap } from "@/lib/agent/agent-url-bootstrap";
import { cn } from "@/lib/utils";

function Highlighter({ action, color, children }: { action: "highlight" | "underline"; color: string; children?: ReactNode }) {
    return (
        <span className="relative inline-block px-1">
            {action === "highlight" ? (
                <span className="absolute inset-x-0 bottom-0 top-1 rounded-sm opacity-30" style={{ backgroundColor: color }} />
            ) : (
                <span className="absolute inset-x-0 bottom-0 h-[2px] rounded-full opacity-80" style={{ backgroundColor: color }} />
            )}
            <span className="relative font-medium text-slate-900 dark:text-white">{children}</span>
        </span>
    );
}

/** 项目封面：优先取画布里第一张图，其次取带封面的视频节点。 */
function projectCoverNode(nodes: { id?: string; type: string; metadata?: { content?: string; storageKey?: string; posterKey?: string } }[]) {
    return (
        nodes.find((node) => node.type === CanvasNodeType.Image && (node.metadata?.storageKey || node.metadata?.content)) ||
        nodes.find((node) => node.type === CanvasNodeType.Video && node.metadata?.posterKey)
    );
}

/** 没有封面时用来代替空白的一块纯灰：按节点类型数出几类，让卡片也能看出这是条什么流程。 */
const NODE_SUMMARY_ORDER = [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text];

function nodeSummary(nodes: { type: string }[]) {
    const counts = new Map<string, number>();
    for (const node of nodes) counts.set(node.type, (counts.get(node.type) || 0) + 1);
    return NODE_SUMMARY_ORDER.map((type) => ({ type, count: counts.get(type) || 0 })).filter((item) => item.count > 0);
}

type ProjectLike = { id: string; title: string; updatedAt: string; nodes: { id?: string; type: string; metadata?: { content?: string; storageKey?: string; posterKey?: string } }[] };

function ProjectCard({ project, onOpen, wide = false }: { project: ProjectLike; onOpen: () => void; wide?: boolean }) {
    const { t, i18n } = useTranslation();
    const coverNode = projectCoverNode(project.nodes);
    const [cover, setCover] = useState("");
    const [broken, setBroken] = useState(false);
    useEffect(() => {
        let alive = true;
        setBroken(false);
        setCover("");
        if (!coverNode?.metadata) return;
        const key = coverNode.type === CanvasNodeType.Video ? coverNode.metadata.posterKey : coverNode.metadata.storageKey;
        const fallback = coverNode.type === CanvasNodeType.Video ? "" : coverNode.metadata.content;
        void resolveImageUrl(key, fallback)
            .then((url) => { if (alive && url) setCover(url); })
            .catch(() => { if (alive) setCover(""); });
        return () => { alive = false; };
    }, [coverNode?.id, coverNode?.metadata?.storageKey, coverNode?.metadata?.posterKey, coverNode?.metadata?.content, coverNode?.type]);
    const showCover = Boolean(cover) && !broken;
    const summary = nodeSummary(project.nodes);
    return (
        <button
            type="button"
            onClick={onOpen}
            className={cn(
                "group relative w-full overflow-hidden rounded-2xl border border-slate-200/90 bg-white text-left shadow-sm transition duration-300 hover:-translate-y-0.5 hover:border-blue-400/60 hover:shadow-md dark:border-white/[0.14] dark:bg-[#171c28] dark:hover:border-blue-400/45 dark:hover:bg-[#1c2333]",
                // 只有一张画布时铺满整块宽度，4:3 会高得离谱，改用更扁的 16:6
                wide ? "aspect-[16/6]" : "aspect-[4/3]",
            )}
        >
            {showCover ? (
                <img
                    src={cover}
                    alt={project.title}
                    loading="lazy"
                    onError={() => setBroken(true)}
                    className="absolute inset-0 size-full object-cover opacity-95 transition duration-500 group-hover:scale-[1.03] group-hover:opacity-100"
                />
            ) : (
                // 没封面的大片纯灰最显空：铺一层柔和渐变 + 节点构成，卡片仍有内容可看
                <div className="absolute inset-0 overflow-hidden bg-[radial-gradient(120%_100%_at_100%_0%,rgba(59,130,246,.16),transparent_60%),linear-gradient(160deg,#eef3fb,#e3ebf7)] dark:bg-[radial-gradient(120%_100%_at_100%_0%,rgba(59,130,246,.28),transparent_62%),linear-gradient(160deg,#1f2738,#141925)]">
                    <div className="absolute inset-0 opacity-[0.35] dark:opacity-[0.1] [background-image:linear-gradient(rgba(59,90,140,.18)_1px,transparent_1px),linear-gradient(90deg,rgba(59,90,140,.18)_1px,transparent_1px)] dark:[background-image:linear-gradient(rgba(255,255,255,.85)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.85)_1px,transparent_1px)] [background-size:18px_18px]" />
                    {summary.length ? (
                        <div className="absolute inset-0 flex flex-wrap content-center items-center justify-center gap-2 px-4 pb-6">
                            {summary.slice(0, 4).map((item) => (
                                <span key={item.type} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300/80 bg-white/85 px-2.5 py-1 text-[11px] font-medium text-slate-700 shadow-xs backdrop-blur-sm dark:border-white/[0.15] dark:bg-white/[0.1] dark:text-slate-100">
                                    <NodeGlyph type={item.type} />
                                    {item.count}
                                </span>
                            ))}
                        </div>
                    ) : (
                        <div className="absolute inset-0 grid place-items-center pb-5">
                            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-300/70 bg-white/70 px-3 py-1 text-[11px] text-slate-600 dark:border-white/15 dark:bg-white/[0.07] dark:text-slate-300">
                                <Plus className="size-3" />
                                {t("home.emptyCanvasHint")}
                            </span>
                        </div>
                    )}
                </div>
            )}
            <div className={cn("absolute inset-0", showCover ? "bg-gradient-to-t from-slate-950/85 via-slate-950/25 to-transparent" : "bg-gradient-to-t from-white/95 via-white/30 to-transparent dark:from-[#0f131d]/90 dark:via-[#0f131d]/20 dark:to-transparent")} />
            <div className="absolute inset-x-0 bottom-0 p-4">
                <h3 className={cn("truncate text-sm font-semibold", showCover ? "text-white" : "text-slate-900 dark:text-white")}>{project.title}</h3>
                <p className={cn("mt-1 text-[11px]", showCover ? "text-white/75" : "text-slate-600 dark:text-slate-300")}>
                    {t("home.projectStats", { nodes: project.nodes.length, date: new Date(project.updatedAt).toLocaleDateString(i18n.resolvedLanguage, { month: "2-digit", day: "2-digit" }) })}
                </p>
            </div>
            <span className="absolute right-3 top-3 grid size-7 place-items-center rounded-full bg-slate-900/10 text-slate-700 opacity-0 backdrop-blur transition group-hover:opacity-100 dark:bg-white/15 dark:text-white">
                <ArrowUpRight className="size-3.5" />
            </span>
        </button>
    );
}

/** 节点类型的小图标，只用于无封面卡片的构成提示。 */
function NodeGlyph({ type }: { type: string }) {
    const className = "size-2.5";
    if (type === CanvasNodeType.Image) return <ImageIcon className={className} />;
    if (type === CanvasNodeType.Video) return <Video className={className} />;
    if (type === CanvasNodeType.Audio) return <AudioLines className={className} />;
    return <Type className={className} />;
}

export default function IndexPage() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [primaryTool] = navigationTools;
    const projects = useCanvasStore((state) => state.projects);
    const [promptShowcase, setPromptShowcase] = useState<Prompt[]>([]);
    const [previewIndex, setPreviewIndex] = useState(0);
    const [previewOpen, setPreviewOpen] = useState(false);

    // 本机离线时没有提示词库，接口会报错；首页不该因此弹红条，直接不显示这一块。
    useEffect(() => {
        void fetchPrompts({ pageSize: 12 })
            .then((data) => setPromptShowcase(data.items))
            .catch(() => setPromptShowcase([]));
    }, []);

    const recent = useMemo(
        () => [...projects].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 8),
        [projects],
    );
    const openProject = (id: string) => {
        const agentHash = hasAgentUrlBootstrap(window.location.hash) ? window.location.hash : "";
        navigate(`/canvas/${id}${agentHash}`, { replace: Boolean(agentHash) });
    };

    const quickStarts = [
        { icon: <ImagePlus className="size-5" />, accent: "bg-blue-500/12 text-blue-600 border-blue-500/25 dark:bg-blue-500/20 dark:text-blue-300 dark:border-blue-400/30", title: t("home.quickImage"), description: t("home.quickImageDescription"), onClick: () => navigate(`/${primaryTool.slug}`) },
        { icon: <Video className="size-5" />, accent: "bg-indigo-500/12 text-indigo-600 border-indigo-500/25 dark:bg-indigo-500/20 dark:text-indigo-300 dark:border-indigo-400/30", title: t("home.quickVideo"), description: t("home.quickVideoDescription"), onClick: () => navigate("/video") },
        { icon: <Upload className="size-5" />, accent: "bg-cyan-500/12 text-cyan-700 border-cyan-500/25 dark:bg-cyan-500/20 dark:text-cyan-300 dark:border-cyan-400/30", title: t("home.quickPublish"), description: t("home.quickPublishDescription"), onClick: () => navigate("/publish") },
    ];

    return (
        <main className="relative h-full overflow-y-auto bg-[#f4f7fb] text-slate-900 dark:bg-[#0f131d] dark:text-slate-100">
            {/* 背景：一层极光 + 一层细网格，深色下提亮环境光感 */}
            <div className="pointer-events-none fixed inset-0 overflow-hidden">
                <div className="absolute -left-32 -top-32 size-[560px] rounded-full bg-blue-500/15 blur-[120px] dark:bg-blue-500/20" />
                <div className="absolute -right-24 top-1/4 size-[460px] rounded-full bg-cyan-400/10 blur-[120px] dark:bg-indigo-500/18" />
                <div className="absolute inset-0 bg-[linear-gradient(rgba(59,90,140,.06)_1px,transparent_1px),linear-gradient(90deg,rgba(59,90,140,.06)_1px,transparent_1px)] dark:bg-[linear-gradient(rgba(255,255,255,.045)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.045)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_78%)]" />
            </div>

            <div className="relative mx-auto max-w-[1180px] px-6 pb-20 pt-10">
                {/* 首屏：左边一句话说清楚，右边直接给最近的画布。
                    只有 1 个画布时右栏放一张卡会很空，改成整块居中、卡片横向铺在下方。 */}
                <section className={cn("grid gap-10 lg:items-center", recent.length >= 2 ? "lg:grid-cols-[1.15fr_0.85fr]" : "max-w-3xl")}>
                    <div>
                        <span className="inline-flex items-center gap-2 rounded-full border border-blue-500/25 bg-blue-500/10 px-3 py-1 text-[11px] font-medium text-blue-700 dark:border-blue-400/25 dark:bg-blue-500/15 dark:text-blue-200">
                            <Sparkles className="size-3 text-blue-500 dark:text-blue-300" />
                            {t("home.capabilityLocal")}
                        </span>
                        <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-tight text-slate-950 sm:text-6xl dark:text-white">{t("meta.title")}</h1>
                        <p className="mt-5 max-w-xl text-[15px] leading-7 text-slate-600 dark:text-slate-300">
                            <Trans i18nKey="home.description" components={{ canvas: <Highlighter action="underline" color="#3b82f6" />, content: <Highlighter action="highlight" color="#6366f1" /> }} />
                        </p>

                        <div className="mt-8 flex flex-wrap items-center gap-3">
                            <Button type="primary" size="large" onClick={() => navigate(`/${primaryTool.slug}`)} icon={<ArrowRight className="size-4" />} iconPlacement="end" className="shadow-[0_8px_24px_-8px_rgba(37,99,235,.65)]">
                                {t("home.start")}
                            </Button>
                            <Button size="large" onClick={() => navigate("/canvas")} className="border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50 dark:border-white/25 dark:bg-white/[0.1] dark:text-white dark:hover:border-white/40 dark:hover:bg-white/[0.16]">
                                {t("home.openCanvas")}
                            </Button>
                            <button type="button" onClick={() => navigate("/publish")} className="inline-flex items-center gap-1.5 px-1.5 text-sm text-slate-600 transition hover:text-slate-950 dark:text-slate-300 dark:hover:text-white">
                                <Upload className="size-4" />
                                {t("home.autoPublish")}
                            </button>
                        </div>

                        <div className="mt-8 flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                            {[t("home.capabilityImage"), t("home.capabilityVideo"), t("home.capabilityEdit"), t("home.capabilityPublish")].map((item) => (
                                <span key={item} className="rounded-full border border-slate-200 bg-white/80 px-2.5 py-1 dark:border-white/[0.12] dark:bg-white/[0.06]">{item}</span>
                            ))}
                        </div>
                    </div>

                    {recent.length ? (
                        <div className="relative">
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <h2 className="text-sm font-medium text-slate-800 dark:text-slate-200">{t("home.recentTitle")}</h2>
                                <button type="button" onClick={() => navigate("/canvas")} className="inline-flex items-center gap-1 text-xs text-slate-500 transition hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
                                    {t("home.openAllProjects")}
                                    <ArrowRight className="size-3" />
                                </button>
                            </div>
                            {/* 按实际数量铺满：只有 1 个画布时用 3 列网格会缩成窄条，右边空一大片。
                                右上这一栏宽度有限，最多放 2 张，否则卡片被压到 150px 以内、标题和提示会叠在一起。 */}
                            <div className={cn("grid gap-3", recent.length === 1 ? "grid-cols-1" : "grid-cols-2")}>
                                {recent.slice(0, 2).map((project) => (
                                    <ProjectCard key={project.id} project={project} wide={recent.length === 1} onOpen={() => openProject(project.id)} />
                                ))}
                            </div>
                        </div>
                    ) : null}
                </section>

                {/* 快捷入口：始终显示；有最近画布时右侧是大图，这里是功能入口，不算重复 */}
                <section className="mt-14">
                    <div className="grid gap-3 sm:grid-cols-3">
                        {quickStarts.map((item) => (
                            <button key={item.title} type="button" onClick={item.onClick} className="group relative overflow-hidden rounded-2xl border border-slate-200/90 bg-white/90 p-5 text-left shadow-xs transition hover:-translate-y-0.5 hover:border-blue-400/50 hover:shadow-md dark:border-white/[0.14] dark:bg-white/[0.06] dark:hover:border-blue-400/40 dark:hover:bg-white/[0.09]">
                                <span className={cn("grid size-9 place-items-center rounded-lg border", item.accent)}>{item.icon}</span>
                                <span className="mt-4 block text-sm font-semibold text-slate-900 dark:text-white">{item.title}</span>
                                <span className="mt-1 block text-xs leading-5 text-slate-600 dark:text-slate-300">{item.description}</span>
                                <ArrowUpRight className="absolute right-4 top-4 size-4 text-slate-400 transition group-hover:text-blue-500 dark:text-slate-400 dark:group-hover:text-blue-300" />
                            </button>
                        ))}
                    </div>
                </section>

                {/* 更多画布：只在还有没露出来的画布时才补这一块 */}
                {recent.length > 2 ? (
                    <section className="mt-12">
                        <div className="mb-4 flex items-end justify-between gap-4">
                            <div>
                                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{t("home.moreProjects")}</h2>
                                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t("home.recentDescription")}</p>
                            </div>
                            <button type="button" onClick={() => navigate("/canvas")} className="inline-flex shrink-0 items-center gap-1 text-xs text-slate-500 transition hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
                                {t("home.openAllProjects")}
                                <ArrowRight className="size-3" />
                            </button>
                        </div>
                        {/* 按实际张数定列数：固定 4 列时只有 3 张会在右边空出一格，看着像没加载完 */}
                        <div className={cn("grid gap-3 sm:grid-cols-2", recent.length - 2 >= 4 ? "lg:grid-cols-4" : recent.length - 2 === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2")}>
                            {recent.slice(2).map((project) => (
                                <ProjectCard key={project.id} project={project} onOpen={() => openProject(project.id)} />
                            ))}
                        </div>
                    </section>
                ) : null}

                {/* 工作流：轻量横条，不再和上面功能卡长得一模一样 */}
                <section className="mt-12">
                    <div className="grid gap-3 rounded-2xl border border-slate-200/80 bg-white/60 p-4 sm:grid-cols-3 dark:border-white/[0.1] dark:bg-white/[0.03]">
                        {[
                            { step: "01", title: t("home.workflowStep1"), description: t("home.workflowStep1Description") },
                            { step: "02", title: t("home.workflowStep2"), description: t("home.workflowStep2Description") },
                            { step: "03", title: t("home.workflowStep3"), description: t("home.workflowStep3Description") },
                        ].map((item) => (
                            <div key={item.step} className="rounded-xl px-3 py-2">
                                <div className="font-mono text-[11px] font-semibold text-blue-600 dark:text-blue-400">#{item.step}</div>
                                <div className="mt-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">{item.title}</div>
                                <p className="mt-1 text-xs leading-5 text-slate-600 dark:text-slate-300">{item.description}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {/* 提示词灵感 */}
                {promptShowcase.length ? (
                    <section className="mt-12">
                        <div className="mb-4 flex items-end justify-between gap-4">
                            <div>
                                <h2 className="text-base font-semibold text-slate-900 dark:text-white">{t("home.showcaseTitle")}</h2>
                                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">{t("home.showcaseDescription")}</p>
                            </div>
                            <button type="button" onClick={() => navigate("/prompts")} className="inline-flex shrink-0 items-center gap-1 text-xs text-slate-500 transition hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
                                {t("home.viewPrompts")}
                                <ArrowRight className="size-3" />
                            </button>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                            {promptShowcase.slice(0, 4).map((item, index) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => { setPreviewIndex(index); setPreviewOpen(true); }}
                                    className="group relative aspect-[4/3] overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] text-left"
                                >
                                    <img src={item.coverUrl} alt={item.title} loading="lazy" className="size-full object-cover opacity-90 transition duration-500 group-hover:scale-[1.03] group-hover:opacity-100" />
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-transparent" />
                                    <div className="absolute inset-x-0 bottom-0 p-3">
                                        <div className="mb-1.5 flex flex-wrap gap-1">
                                            {item.tags.slice(0, 2).map((tag) => (
                                                <Tag key={tag} variant="filled" className="m-0 border-0 bg-white/15 text-[10px] text-white backdrop-blur">{tag}</Tag>
                                            ))}
                                        </div>
                                        <h3 className="truncate text-xs font-medium text-white">{item.title}</h3>
                                        <p className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-white/60">{item.prompt}</p>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                ) : null}
            </div>

            <Image.PreviewGroup preview={{ open: previewOpen, current: previewIndex, onOpenChange: setPreviewOpen, onChange: setPreviewIndex }}>
                <div className="hidden">
                    {promptShowcase.map((item) => <Image key={item.id} src={item.coverUrl} alt={item.title} />)}
                </div>
            </Image.PreviewGroup>
        </main>
    );
}
