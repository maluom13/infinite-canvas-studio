import { ArrowRight, ArrowUpRight, AudioLines, Image as ImageIcon, ImagePlus, Plus, Sparkles, Type, Upload, Video } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { Button, Image, Tag } from "antd";
import { useNavigate } from "react-router-dom";
import { Trans, useTranslation } from "react-i18next";

import { fetchPrompts, type Prompt } from "@/services/api/prompts";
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
            <span className="relative font-medium text-stone-200">{children}</span>
        </span>
    );
}

/** 项目封面：取画布里第一张有内容的图；没有就退回节点摘要。 */
function projectCover(nodes: { type: string; metadata?: { content?: string } }[]) {
    return nodes.find((node) => node.type === CanvasNodeType.Image && node.metadata?.content)?.metadata?.content || "";
}

/** 没有封面时用来代替空白的一块纯灰：按节点类型数出几类，让卡片也能看出这是条什么流程。 */
const NODE_SUMMARY_ORDER = [CanvasNodeType.Image, CanvasNodeType.Video, CanvasNodeType.Audio, CanvasNodeType.Text];

function nodeSummary(nodes: { type: string }[]) {
    const counts = new Map<string, number>();
    for (const node of nodes) counts.set(node.type, (counts.get(node.type) || 0) + 1);
    return NODE_SUMMARY_ORDER.map((type) => ({ type, count: counts.get(type) || 0 })).filter((item) => item.count > 0);
}

type ProjectLike = { id: string; title: string; updatedAt: string; nodes: { type: string; metadata?: { content?: string } }[] };

function ProjectCard({ project, onOpen, wide = false }: { project: ProjectLike; onOpen: () => void; wide?: boolean }) {
    const { t, i18n } = useTranslation();
    const cover = projectCover(project.nodes);
    // 封面可能是已失效的 blob/本地地址，加载失败就退回占位，别显示破图
    const [broken, setBroken] = useState(false);
    const showCover = Boolean(cover) && !broken;
    const summary = nodeSummary(project.nodes);
    return (
        <button
            type="button"
            onClick={onOpen}
            className={cn(
                "group relative w-full overflow-hidden rounded-2xl border border-white/[0.09] bg-[#131315] text-left transition duration-300 hover:-translate-y-0.5 hover:border-white/20 hover:bg-[#191a1d]",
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
                    className="absolute inset-0 size-full object-cover opacity-90 transition duration-500 group-hover:scale-[1.03] group-hover:opacity-100"
                />
            ) : (
                // 没封面的大片纯灰最显空：铺一层柔和渐变 + 节点构成，卡片仍有内容可看
                <div className="absolute inset-0 overflow-hidden bg-[radial-gradient(120%_100%_at_100%_0%,rgba(59,130,246,.16),transparent_60%),linear-gradient(160deg,#1b1d23,#111214)]">
                    <div className="absolute inset-0 opacity-[0.06] [background-image:linear-gradient(rgba(255,255,255,.9)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.9)_1px,transparent_1px)] [background-size:18px_18px]" />
                    {summary.length ? (
                        <div className="absolute inset-0 flex flex-wrap content-center items-center justify-center gap-2 px-4">
                            {summary.slice(0, 4).map((item) => (
                                <span key={item.type} className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-white/[0.05] px-2.5 py-1 text-[11px] text-white/60">
                                    <NodeGlyph type={item.type} />
                                    {item.count}
                                </span>
                            ))}
                        </div>
                    ) : (
                        <div className="absolute inset-0 grid place-items-center">
                            <span className="inline-flex items-center gap-1.5 text-[11px] text-white/35">
                                <Plus className="size-3" />
                                {t("home.emptyCanvasHint")}
                            </span>
                        </div>
                    )}
                </div>
            )}
            <div className={cn("absolute inset-0", showCover ? "bg-gradient-to-t from-black/85 via-black/25 to-transparent" : "bg-gradient-to-t from-black/80 via-transparent to-transparent")} />
            <div className="absolute inset-x-0 bottom-0 p-4">
                <h3 className="truncate text-sm font-medium text-white">{project.title}</h3>
                <p className="mt-1 text-[11px] text-white/55">
                    {t("home.projectStats", { nodes: project.nodes.length, date: new Date(project.updatedAt).toLocaleDateString(i18n.resolvedLanguage, { month: "2-digit", day: "2-digit" }) })}
                </p>
            </div>
            <span className="absolute right-3 top-3 grid size-7 place-items-center rounded-full bg-white/10 text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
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
        { icon: <ImagePlus className="size-5" />, title: t("home.quickImage"), description: t("home.quickImageDescription"), onClick: () => navigate(`/${primaryTool.slug}`) },
        { icon: <Video className="size-5" />, title: t("home.quickVideo"), description: t("home.quickVideoDescription"), onClick: () => navigate("/video") },
        { icon: <Upload className="size-5" />, title: t("home.quickPublish"), description: t("home.quickPublishDescription"), onClick: () => navigate("/publish") },
    ];

    return (
        <main className="relative h-full overflow-y-auto bg-[#08080a] text-stone-100">
            {/* 背景：一层极光 + 一层细网格，比原来那层点阵更安静 */}
            <div className="pointer-events-none fixed inset-0 overflow-hidden">
                <div className="absolute -left-40 -top-40 size-[520px] rounded-full bg-blue-500/10 blur-[120px]" />
                <div className="absolute -right-32 top-1/3 size-[420px] rounded-full bg-indigo-500/10 blur-[120px]" />
                <div className="absolute inset-0 bg-[linear-gradient(rgba(255,255,255,.035)_1px,transparent_1px),linear-gradient(90deg,rgba(255,255,255,.035)_1px,transparent_1px)] [background-size:56px_56px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_75%)]" />
            </div>

            <div className="relative mx-auto max-w-[1180px] px-6 pb-20 pt-10">
                {/* 首屏：左边一句话说清楚，右边直接给最近的画布。
                    只有 1 个画布时右栏放一张卡会很空，改成整块居中、卡片横向铺在下方。 */}
                <section className={cn("grid gap-10 lg:items-center", recent.length >= 2 ? "lg:grid-cols-[1.15fr_0.85fr]" : "max-w-3xl")}>
                    <div>
                        <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] text-stone-400">
                            <Sparkles className="size-3 text-blue-400" />
                            {t("home.capabilityLocal")}
                        </span>
                        <h1 className="mt-6 text-5xl font-semibold leading-[1.05] tracking-tight text-white sm:text-6xl">{t("meta.title")}</h1>
                        <p className="mt-5 max-w-xl text-[15px] leading-7 text-stone-400">
                            <Trans i18nKey="home.description" components={{ canvas: <Highlighter action="underline" color="#3b82f6" />, content: <Highlighter action="highlight" color="#6366f1" /> }} />
                        </p>

                        <div className="mt-8 flex flex-wrap items-center gap-3">
                            <Button type="primary" size="large" onClick={() => navigate(`/${primaryTool.slug}`)} icon={<ArrowRight className="size-4" />} iconPlacement="end" className="shadow-[0_6px_24px_-10px_rgba(37,99,235,.6)]">
                                {t("home.start")}
                            </Button>
                            <Button size="large" onClick={() => navigate("/canvas")} className="border-white/20 bg-white/[0.06] text-stone-100 hover:border-white/35 hover:bg-white/[0.1]">
                                {t("home.openCanvas")}
                            </Button>
                            <button type="button" onClick={() => navigate("/publish")} className="inline-flex items-center gap-1.5 px-1 text-sm text-stone-400 transition hover:text-white">
                                <Upload className="size-4" />
                                {t("home.autoPublish")}
                            </button>
                        </div>

                        <div className="mt-8 flex flex-wrap items-center gap-2 text-[11px] text-stone-500">
                            {[t("home.capabilityImage"), t("home.capabilityVideo"), t("home.capabilityEdit"), t("home.capabilityPublish")].map((item) => (
                                <span key={item} className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 py-1">{item}</span>
                            ))}
                        </div>
                    </div>

                    {recent.length ? (
                        <div className="relative">
                            <div className="mb-3 flex items-center justify-between gap-3">
                                <h2 className="text-sm font-medium text-stone-300">{t("home.recentTitle")}</h2>
                                <button type="button" onClick={() => navigate("/canvas")} className="inline-flex items-center gap-1 text-xs text-stone-500 transition hover:text-white">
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
                <section className="mt-16">
                    <div className="grid gap-3 sm:grid-cols-3">
                        {quickStarts.map((item) => (
                            <button key={item.title} type="button" onClick={item.onClick} className="group relative overflow-hidden rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-left transition hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.06]">
                                <span className="grid size-9 place-items-center rounded-lg border border-white/10 bg-white/[0.06] text-stone-200">{item.icon}</span>
                                <span className="mt-4 block text-sm font-medium text-stone-100">{item.title}</span>
                                <span className="mt-1 block text-xs leading-5 text-stone-500">{item.description}</span>
                                <ArrowUpRight className="absolute right-4 top-4 size-4 text-stone-600 transition group-hover:text-blue-400" />
                            </button>
                        ))}
                    </div>
                </section>

                {/* 更多画布：只在还有没露出来的画布时才补这一块，
                    标题不再叫「查看全部画布」（那是右上角入口的说法，重复出现两次很像导航出错）。 */}
                {recent.length > 2 ? (
                    <section className="mt-14">
                        <div className="mb-4 flex items-end justify-between gap-4">
                            <div>
                                <h2 className="text-base font-medium text-stone-200">{t("home.moreProjects")}</h2>
                                <p className="mt-1 text-xs text-stone-500">{t("home.recentDescription")}</p>
                            </div>
                            <button type="button" onClick={() => navigate("/canvas")} className="inline-flex shrink-0 items-center gap-1 text-xs text-stone-500 transition hover:text-white">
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

                {/* 工作流：一行三个，虚线框 */}
                <section className="mt-14">
                    <div className="grid gap-3 sm:grid-cols-3">
                        {[
                            { step: "01", title: t("home.workflowStep1"), description: t("home.workflowStep1Description") },
                            { step: "02", title: t("home.workflowStep2"), description: t("home.workflowStep2Description") },
                            { step: "03", title: t("home.workflowStep3"), description: t("home.workflowStep3Description") },
                        ].map((item) => (
                            <div key={item.step} className="rounded-2xl border border-dashed border-white/10 p-4">
                                <div className="font-mono text-[11px] text-blue-400/80">{item.step}</div>
                                <div className="mt-2 text-sm font-medium text-stone-200">{item.title}</div>
                                <p className="mt-1 text-xs leading-5 text-stone-500">{item.description}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {/* 提示词灵感 */}
                {promptShowcase.length ? (
                    <section className="mt-14">
                        <div className="mb-4 flex items-end justify-between gap-4">
                            <div>
                                <h2 className="text-base font-medium text-stone-200">{t("home.showcaseTitle")}</h2>
                                <p className="mt-1 text-xs text-stone-500">{t("home.showcaseDescription")}</p>
                            </div>
                            <button type="button" onClick={() => navigate("/prompts")} className="inline-flex shrink-0 items-center gap-1 text-xs text-stone-500 transition hover:text-white">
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
