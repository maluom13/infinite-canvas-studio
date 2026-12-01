import { ArrowRight, FolderOpen, ImagePlus, Upload, Video } from "lucide-react";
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
                <span className="absolute inset-x-0 bottom-0 top-1 rounded-sm opacity-45" style={{ backgroundColor: color }} />
            ) : (
                <span className="absolute inset-x-0 bottom-0 h-1 rounded-full opacity-80" style={{ backgroundColor: color }} />
            )}
            <span className="relative font-medium text-stone-800 dark:text-stone-200">{children}</span>
        </span>
    );
}

/** 项目封面：取画布里第一张有内容的图；没有就退回渐变底。 */
function projectCover(nodes: { type: string; metadata?: { content?: string } }[]) {
    return nodes.find((node) => node.type === CanvasNodeType.Image && node.metadata?.content)?.metadata?.content || "";
}

export default function IndexPage() {
    const { t, i18n } = useTranslation();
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
        () => [...projects].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 4),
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
        <main className="relative h-full overflow-y-auto bg-background bg-[radial-gradient(#e5e7eb_1px,transparent_1px)] [background-size:16px_16px] text-stone-950 dark:bg-[radial-gradient(rgba(245,245,244,.18)_1px,transparent_1px)] dark:text-stone-100">
            <section className="relative mx-auto max-w-7xl overflow-hidden px-6">
                <div className="pointer-events-none absolute left-[15%] top-16 size-20 rounded-full border border-dashed border-stone-200 dark:border-stone-800" />
                <div className="pointer-events-none absolute right-[23%] top-[55%] size-20 rounded-full border border-dashed border-stone-200 dark:border-stone-800" />

                <div className="relative flex min-h-[460px] flex-col items-center justify-center py-16 text-center">
                    <h1 className="ai-title-aurora max-w-5xl text-balance text-5xl font-semibold tracking-normal sm:text-7xl lg:text-8xl">{t("meta.title")}</h1>
                    <p className="mt-7 max-w-3xl text-balance text-lg leading-8 text-stone-500 dark:text-stone-400">
                        <Trans i18nKey="home.description" components={{ canvas: <Highlighter action="underline" color="#FF9800" />, content: <Highlighter action="highlight" color="#87CEFA" /> }} />
                    </p>
                    <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
                        <Button type="primary" size="large" onClick={() => navigate(`/${primaryTool.slug}`)} icon={<ArrowRight className="size-4" />} iconPlacement="end">
                            {t("home.start")}
                        </Button>
                        <Button size="large" onClick={() => navigate("/canvas")}>
                            {t("home.openCanvas")}
                        </Button>
                        <Button size="large" icon={<Upload className="size-4" />} onClick={() => navigate("/publish")}>
                            {t("home.autoPublish")}
                        </Button>
                    </div>
                    <div className="mt-8 flex flex-wrap items-center justify-center gap-2 text-xs text-stone-500 dark:text-stone-400">
                        {[t("home.capabilityImage"), t("home.capabilityVideo"), t("home.capabilityEdit"), t("home.capabilityPublish"), t("home.capabilityLocal")].map((item) => (
                            <span key={item} className="rounded-full border border-stone-200 bg-white/60 px-3 py-1 dark:border-stone-800 dark:bg-white/5">{item}</span>
                        ))}
                    </div>
                </div>

                <section className="relative mx-auto mb-16 max-w-6xl border-t border-stone-200 pt-10 dark:border-stone-800">
                    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
                        <div>
                            <h2 className="text-2xl font-semibold text-stone-950 dark:text-stone-100">{recent.length ? t("home.recentTitle") : t("home.quickStartTitle")}</h2>
                            <p className="mt-2 text-sm leading-6 text-stone-500 dark:text-stone-400">{recent.length ? t("home.recentDescription") : t("home.quickStartDescription")}</p>
                        </div>
                        <Button type="link" onClick={() => navigate("/canvas")} className="px-0" icon={<ArrowRight className="size-4" />} iconPlacement="end">
                            {t("home.openAllProjects")}
                        </Button>
                    </div>

                    {recent.length ? (
                        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                            {recent.map((project) => {
                                const cover = projectCover(project.nodes);
                                return (
                                    <button key={project.id} type="button" onClick={() => openProject(project.id)} className="group overflow-hidden rounded-2xl border border-stone-200 bg-white/70 text-left transition hover:-translate-y-0.5 hover:shadow-lg dark:border-stone-800 dark:bg-white/5">
                                        <div className="relative aspect-[4/3] overflow-hidden bg-gradient-to-br from-stone-200 to-stone-100 dark:from-stone-800 dark:to-stone-900">
                                            {cover ? <img src={cover} alt={project.title} loading="lazy" className="size-full object-cover transition duration-500 group-hover:scale-[1.03]" /> : <div className="flex size-full items-center justify-center"><FolderOpen className="size-8 text-stone-400 dark:text-stone-600" /></div>}
                                        </div>
                                        <div className="p-4">
                                            <h3 className="truncate text-sm font-medium">{project.title}</h3>
                                            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">{t("home.projectStats", { nodes: project.nodes.length, date: new Date(project.updatedAt).toLocaleDateString(i18n.resolvedLanguage, { month: "2-digit", day: "2-digit" }) })}</p>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>
                    ) : (
                        <div className="grid gap-4 sm:grid-cols-3">
                            {quickStarts.map((item) => (
                                <button key={item.title} type="button" onClick={item.onClick} className="group flex items-start gap-4 rounded-2xl border border-stone-200 bg-white/70 p-5 text-left transition hover:-translate-y-0.5 hover:shadow-lg dark:border-stone-800 dark:bg-white/5">
                                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-stone-900 text-white dark:bg-white dark:text-stone-900">{item.icon}</span>
                                    <span className="min-w-0">
                                        <span className="block text-sm font-medium">{item.title}</span>
                                        <span className="mt-1 block text-xs leading-5 text-stone-500 dark:text-stone-400">{item.description}</span>
                                    </span>
                                    <ArrowRight className="ml-auto size-4 shrink-0 text-stone-400 transition group-hover:translate-x-0.5" />
                                </button>
                            ))}
                        </div>
                    )}
                </section>

                <section className="relative mx-auto mb-20 max-w-6xl border-t border-stone-200 pt-10 dark:border-stone-800">
                    <h2 className="text-xl font-semibold">{t("home.workflowTitle")}</h2>
                    <div className="mt-5 grid gap-4 sm:grid-cols-3">
                        {[
                            { step: "01", title: t("home.workflowStep1"), description: t("home.workflowStep1Description") },
                            { step: "02", title: t("home.workflowStep2"), description: t("home.workflowStep2Description") },
                            { step: "03", title: t("home.workflowStep3"), description: t("home.workflowStep3Description") },
                        ].map((item) => (
                            <div key={item.step} className="rounded-2xl border border-stone-200 bg-white/60 p-5 dark:border-stone-800 dark:bg-white/5">
                                <div className="font-mono text-xs text-stone-400 dark:text-stone-500">{item.step}</div>
                                <div className="mt-2 text-sm font-medium">{item.title}</div>
                                <p className="mt-1.5 text-xs leading-5 text-stone-500 dark:text-stone-400">{item.description}</p>
                            </div>
                        ))}
                    </div>
                </section>

                {promptShowcase.length ? (
                    <section className="relative mx-auto mb-20 max-w-6xl border-t border-stone-200 pt-12 dark:border-stone-800">
                        <div className="mb-8 grid gap-4 md:grid-cols-[1fr_auto_1fr] md:items-start">
                            <div />
                            <div className="max-w-2xl text-center">
                                <h2 className="text-3xl font-semibold text-stone-950 dark:text-stone-100">{t("home.showcaseTitle")}</h2>
                                <p className="mt-3 text-base leading-7 text-stone-500 dark:text-stone-400">{t("home.showcaseDescription")}</p>
                            </div>
                            <Button type="link" onClick={() => navigate("/prompts")} className="justify-self-center md:justify-self-end" icon={<ArrowRight className="size-4" />} iconPlacement="end">
                                {t("home.viewPrompts")}
                            </Button>
                        </div>
                        <div className="grid auto-rows-[210px] gap-4 md:grid-cols-4">
                            {promptShowcase.map((item, index) => (
                                <button
                                    key={item.id}
                                    type="button"
                                    onClick={() => { setPreviewIndex(index); setPreviewOpen(true); }}
                                    className={cn(
                                        "group relative cursor-pointer overflow-hidden border border-stone-200 bg-stone-100 text-left dark:border-stone-800 dark:bg-stone-900",
                                        index === 0 && "md:col-span-2 md:row-span-2",
                                        index === 3 && "md:col-span-2",
                                    )}
                                >
                                    <img src={item.coverUrl} alt={item.title} className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]" />
                                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/35 to-transparent p-4 text-white">
                                        <div className="mb-2 flex flex-wrap gap-1.5">
                                            {item.tags.slice(0, 2).map((tag) => (
                                                <Tag key={tag} variant="filled" className="m-0 bg-white/15 text-[11px] text-white backdrop-blur">{tag}</Tag>
                                            ))}
                                        </div>
                                        <h3 className="text-sm font-medium">{item.title}</h3>
                                        <p className="mt-1 line-clamp-2 text-xs leading-5 text-white/75">{item.prompt}</p>
                                    </div>
                                </button>
                            ))}
                        </div>
                    </section>
                ) : null}
            </section>
            <Image.PreviewGroup preview={{ open: previewOpen, current: previewIndex, onOpenChange: setPreviewOpen, onChange: setPreviewIndex }}>
                <div className="hidden">
                    {promptShowcase.map((item) => <Image key={item.id} src={item.coverUrl} alt={item.title} />)}
                </div>
            </Image.PreviewGroup>
        </main>
    );
}
