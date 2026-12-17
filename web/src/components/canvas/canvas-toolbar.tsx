import type { CSSProperties, MouseEvent as ReactMouseEvent, ReactNode, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { Button, Segmented, Switch } from "antd";
import { AudioLines, ChevronUp, CircleDot, Clapperboard, Eraser, Film, Flame, Grid2x2, Group, Hand, Image as ImageIcon, Info, LayoutGrid, Layers, ListChecks, LocateFixed, Moon, MousePointer2, Music2, Palette, Puzzle, Redo2, Scissors, Settings2, Sparkles, Square, Sun, Trash2, Type, Undo2, Upload, Users, Video, Wand2, Zap } from "lucide-react";

import { canvasThemes, type CanvasBackgroundMode, type CanvasColorTheme, type CanvasTheme } from "@/lib/canvas-theme";
import { getNodePluginId, listNodeDefinitions, useNodeRegistryVersion } from "@/lib/canvas/node-registry";
import { getNodeSpec } from "@/constant/canvas";
import { useThemeStore } from "@/stores/use-theme-store";
import { AnimatedThemeToggler } from "@/components/ui/animated-theme-toggler";
import { useTranslation } from "react-i18next";

export function CanvasToolbar({
    selectedCount,
    canvasTool,
    canUndo,
    canRedo,
    backgroundMode,
    showImageInfo,
    onAddImage,
    onAddVideo,
    onAddAudio,
    onAddText,
    onAddConfig,
    onAddGroup,
    onAddExtensionNode,
    onUndo,
    onRedo,
    onUpload,
    onDelete,
    onClear,
    onCanvasToolChange,
    onBackgroundModeChange,
    onShowImageInfoChange,
    onFocusSelected,
    onOrganize,
    onTasks,
    taskCount = 0,
    onCharacters,
    onFlowMusic,
    onFreeBgm,
    onAutoShortFilm,
    onSpeakSelection,
    onVoiceScript,
    onPromoFilm,
    canPromoFilm = false,
    onPoster,
    onCaption,
    onCardset,
    onFilmRemix,
    onViralClone,
    onBatchQueue,
    batchQueueCount = 0,
}: {
    selectedCount: number;
    canvasTool: "select" | "pan";
    canUndo: boolean;
    canRedo: boolean;
    backgroundMode: CanvasBackgroundMode;
    showImageInfo: boolean;
    onAddImage: () => void;
    onAddVideo: () => void;
    onAddAudio: () => void;
    onAddText: () => void;
    onAddConfig: () => void;
    onAddGroup: () => void;
    onAddExtensionNode: (type: string) => void;
    onUndo: () => void;
    onRedo: () => void;
    onUpload: () => void;
    onDelete: () => void;
    onClear: () => void;
    onCanvasToolChange: (tool: "select" | "pan") => void;
    onBackgroundModeChange: (mode: CanvasBackgroundMode) => void;
    onShowImageInfoChange: (show: boolean) => void;
    onFocusSelected: () => void;
    onOrganize: () => void;
    onTasks: () => void;
    /** 正在跑 / 暂停的后台任务数，用来在按钮上挂角标 */
    taskCount?: number;
    onCharacters: () => void;
    /** 从 Flow Music 导入自己账号里的歌曲 */
    onFlowMusic: () => void;
    /** 免费配乐库：在线检索可试听可下载的电影配乐与环境音效，一键导入画布 */
    onFreeBgm?: () => void;
    /** 智能成片：一键生成角色三视图 → 6 段分镜逐段生成 → 拼接成片 */
    onAutoShortFilm: () => void;
    /** 开口：把选中的文本节点用本地真人音色念出来，各自生成一个音频节点 */
    onSpeakSelection: () => void;
    /** 配全本：选中的几段文字按「角色：台词」拆句，每个角色一个音色，拼成一条完整音轨 */
    onVoiceScript: () => void;
    /** 15 秒片：把选中的画面做成一支 15 秒卡片片（Guanmo Studio，本机渲染） */
    onPromoFilm: () => void;
    /** 本机没装 Guanmo Studio 时不显示这个入口，免得点了必然失败 */
    canPromoFilm?: boolean;
    /** 封面：拿选中的图 + 一句标题排一张 3:4 封面（四种版式） */
    onPoster: () => void;
    /** 字幕片：选中的稿子 + 已配好的音 → 竖版逐句出字（1080×1920） */
    onCaption: () => void;
    /** 图文：选中的图排成一组同版式的 3:4 卡（封面 / 内容 / 收尾） */
    onCardset: () => void;
    /** 成片精剪与单镜重拍台 */
    onFilmRemix?: () => void;
    /** 爆款视频一键拆镜仿拍 */
    onViralClone?: () => void;
    /** 批量无人值守出片队列 */
    onBatchQueue?: () => void;
    batchQueueCount?: number;
}) {
    const wrapRef = useRef<HTMLDivElement>(null);
    const { t } = useTranslation();
    const rootRef = useRef<HTMLDivElement>(null);
    const colorTheme = useThemeStore((state) => state.theme);
    const setTheme = useThemeStore((state) => state.setTheme);
    const theme = canvasThemes[colorTheme];
    const [hovered, setHovered] = useState<string | null>(null);
    const [tipX, setTipX] = useState(0);
    const [appearanceOpen, setAppearanceOpen] = useState(false);
    const [panelX, setPanelX] = useState(0);
    const [extensionsOpen, setExtensionsOpen] = useState(false);
    const [extPanelX, setExtPanelX] = useState(0);
    const [workflowMenu, setWorkflowMenu] = useState<"voice" | "studio" | null>(null);
    const [workflowPanelX, setWorkflowPanelX] = useState(0);
    // Keep extension plugin nodes synchronized with registry changes.
    useNodeRegistryVersion();
    const extensionDefs = listNodeDefinitions().filter((def) => def.showInCreateMenu !== false && getNodePluginId(def.type) !== "builtin");
    const dockStyle = { background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item, boxShadow: colorTheme === "dark" ? "0 18px 45px rgba(0,0,0,.32)" : "0 16px 40px rgba(28,25,23,.12)" };
    const hoverStyle = { background: theme.toolbar.itemHover, color: theme.toolbar.activeText };
    const activeStyle = { background: theme.toolbar.activeBg, color: theme.toolbar.activeText };
    const tip = hovered ? toolLabel(hovered, t) : "";

    // Close extension-node, workflow, and canvas-appearance popovers when clicking outside the toolbar and its panels.
    useEffect(() => {
        if (!extensionsOpen && !appearanceOpen && !workflowMenu) return;
        const handlePointerDown = (event: PointerEvent) => {
            if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
                setExtensionsOpen(false);
                setAppearanceOpen(false);
                setWorkflowMenu(null);
            }
        };
        document.addEventListener("pointerdown", handlePointerDown, true);
        return () => document.removeEventListener("pointerdown", handlePointerDown, true);
    }, [extensionsOpen, appearanceOpen, workflowMenu]);

    return (
        <div ref={rootRef} className="pointer-events-none absolute bottom-5 z-50 flex justify-center" style={{ left: 300, right: 16 }} data-canvas-bottom-toolbar>
            {tip ? <DockTip label={tip} x={tipX} theme={theme} /> : null}
            <div ref={wrapRef} className="thin-scrollbar pointer-events-auto flex h-14 max-w-full items-center gap-1 overflow-x-auto rounded-xl border px-2 shadow-lg backdrop-blur [&>*]:shrink-0" style={dockStyle}>
                <ToolbarButton id={`tool-${canvasTool}`} label={t(`canvas.toolbar.${canvasTool}`)} active hovered={hovered} activeStyle={activeStyle} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={() => onCanvasToolChange(canvasTool === "select" ? "pan" : "select")}>
                    {canvasTool === "select" ? <MousePointer2 className="size-4.5" /> : <Hand className="size-4.5" />}
                </ToolbarButton>
                <ToolbarButton id="tool-undo" label={t("canvas.undo")} disabled={!canUndo} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onUndo}>
                    <Undo2 className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-redo" label={t("canvas.redo")} disabled={!canRedo} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onRedo}>
                    <Redo2 className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-focus" label={t("canvas.toolbar.focus")} disabled={!selectedCount} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onFocusSelected}>
                    <LocateFixed className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-organize" label="自动整理布局" hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onOrganize}>
                    <LayoutGrid className="size-4.5" />
                </ToolbarButton>
                <Divider theme={theme} />
                <button
                    type="button"
                    className="ds-launch" onClick={()=>{setWorkflowMenu(null);setAppearanceOpen(false);setExtensionsOpen(false);onAutoShortFilm();}}
                    title="智能成片 · 剧情、商品、音乐"><Clapperboard size={16}/>导演台</button>
                <button type="button"
                    aria-label="配音与音乐"
                    title="配音与音乐：开口、配全本（多角色配音）、Flow Music"
                    onClick={(event) => {
                        setWorkflowPanelX(getTipX(wrapRef.current, event.currentTarget));
                        setAppearanceOpen(false);
                        setExtensionsOpen(false);
                        setWorkflowMenu((current) => (current === "voice" ? null : "voice"));
                    }}
                    className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition"
                    style={workflowMenu === "voice" ? activeStyle : { color: theme.toolbar.item }}
                    onMouseEnter={(event) => {
                        if (workflowMenu !== "voice") event.currentTarget.style.background = theme.toolbar.itemHover;
                    }}
                    onMouseLeave={(event) => {
                        if (workflowMenu !== "voice") event.currentTarget.style.background = "transparent";
                    }}
                >
                    <AudioLines className="size-4" />
                    配音
                    <ChevronUp className={`size-3.5 opacity-60 transition-transform ${workflowMenu === "voice" ? "" : "rotate-180"}`} />
                </button>
                <button
                    type="button"
                    aria-label="创作与出片"
                    title="创作与出片：智能成片、15 秒片、字幕片、封面、图文、角色库"
                    onClick={(event) => {
                        setWorkflowPanelX(getTipX(wrapRef.current, event.currentTarget));
                        setAppearanceOpen(false);
                        setExtensionsOpen(false);
                        setWorkflowMenu((current) => (current === "studio" ? null : "studio"));
                    }}
                    className="flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium transition"
                    style={workflowMenu === "studio" ? activeStyle : { color: theme.toolbar.item }}
                    onMouseEnter={(event) => {
                        if (workflowMenu !== "studio") event.currentTarget.style.background = theme.toolbar.itemHover;
                    }}
                    onMouseLeave={(event) => {
                        if (workflowMenu !== "studio") event.currentTarget.style.background = "transparent";
                    }}
                >
                    <Clapperboard className="size-4" />
                    出片
                    <ChevronUp className={`size-3.5 opacity-60 transition-transform ${workflowMenu === "studio" ? "" : "rotate-180"}`} />
                </button>
                <Divider theme={theme} />
                <ToolbarButton id="tool-text" label={t("canvas.toolbar.text")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onAddText}>
                    <Type className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-image" label={t("canvas.toolbar.image")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onAddImage}>
                    <ImageIcon className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-video" label={t("canvas.toolbar.video")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onAddVideo}>
                    <Video className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-audio" label={t("canvas.toolbar.audio")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onAddAudio}>
                    <Music2 className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-config" label={t("canvas.toolbar.config")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onAddConfig}>
                    <Settings2 className="size-4.5" />
                </ToolbarButton>
                <ToolbarButton id="tool-group" label={t("canvas.toolbar.group")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onAddGroup}>
                    <Group className="size-4.5" />
                </ToolbarButton>
                {extensionDefs.length ? (
                    <ToolbarButton
                        id="tool-extensions"
                        label={t("canvas.toolbar.extensions")}
                        active={extensionsOpen}
                        hovered={hovered}
                        activeStyle={activeStyle}
                        hoverStyle={hoverStyle}
                        wrapRef={wrapRef}
                        onTipX={setTipX}
                        onHover={setHovered}
                        onClick={(event) => {
                            setExtPanelX(getTipX(wrapRef.current, event.currentTarget));
                            setAppearanceOpen(false);
                            setExtensionsOpen((value) => !value);
                        }}
                    >
                        <Puzzle className="size-4.5" />
                    </ToolbarButton>
                ) : null}
                <ToolbarButton id="tool-upload" label={t("canvas.toolbar.upload")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onUpload}>
                    <Upload className="size-4.5" />
                </ToolbarButton>
                <Divider theme={theme} />
                <ToolbarButton
                    id="tool-style"
                    label={t("canvas.toolbar.appearance")}
                    active={appearanceOpen}
                    hovered={hovered}
                    activeStyle={activeStyle}
                    hoverStyle={hoverStyle}
                    wrapRef={wrapRef}
                    onTipX={setTipX}
                    onHover={setHovered}
                    onClick={(event) => {
                        setPanelX(getTipX(wrapRef.current, event.currentTarget));
                        setExtensionsOpen(false);
                        setAppearanceOpen((value) => !value);
                    }}
                >
                    <Palette className="size-4.5" />
                </ToolbarButton>
                {selectedCount ? (
                    <>
                        <Divider theme={theme} />
                        <ToolbarButton id="tool-delete" label={t("canvas.deleteSelected")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onDelete} danger>
                            <Trash2 className="size-4.5" />
                        </ToolbarButton>
                    </>
                ) : null}
                <Divider theme={theme} />
                <ToolbarButton id="tool-clear" label={t("canvas.toolbar.clear")} hovered={hovered} hoverStyle={hoverStyle} wrapRef={wrapRef} onTipX={setTipX} onHover={setHovered} onClick={onClear} danger>
                    <Eraser className="size-4.5" />
                </ToolbarButton>
                <Divider theme={theme} />
                {/* 任务中心单独一颗、带角标：拆段复刻这类后台任务平时藏在工具栏里没人找得到，
                    失败/暂停后用户不知道去哪继续。 */}
                <button
                    type="button"
                    aria-label="画布任务"
                    title="查看正在跑 / 已暂停的后台任务"
                    onClick={onTasks}
                    className="relative flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold shadow-sm transition hover:brightness-105"
                    style={{
                        background: colorTheme === "dark" ? "linear-gradient(135deg,#3b82f6,#2563eb)" : "linear-gradient(135deg,#60a5fa,#2563eb)",
                        borderColor: "transparent",
                        color: "#ffffff",
                    }}
                >
                    <ListChecks className="size-4" />
                    画布任务
                    {taskCount > 0 ? (
                        <span className="ml-0.5 inline-flex min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold leading-4 text-white" style={{ background: "#d97706" }}>
                            {taskCount}
                        </span>
                    ) : null}
                </button>
            </div>

            {workflowMenu ? (
                <div
                    className="thin-scrollbar pointer-events-auto absolute z-30 w-[268px] -translate-x-1/2 overflow-x-hidden overflow-y-auto rounded-xl border p-2 shadow-xl backdrop-blur"
                    style={{
                        bottom: "calc(100% + 12px)",
                        maxHeight: "calc(100vh - 140px)",
                        left: workflowPanelX || "50%",
                        background: theme.toolbar.panel,
                        borderColor: theme.toolbar.border,
                        color: theme.toolbar.item,
                    }}
                >
                    <div className="px-2 pb-1.5 text-[11px] font-medium opacity-55">
                        {workflowMenu === "voice" ? "配音与背景音乐" : "创作与出片工作流"}
                    </div>
                    <div className="grid grid-cols-1 gap-1">
                        {workflowMenu === "voice" ? (
                            <>
                                <WorkflowMenuItem
                                    icon={<AudioLines className="size-4" />}
                                    title="开口"
                                    desc="选中的文本节点各自配成真人音频"
                                    theme={theme}
                                    onClick={() => {
                                        setWorkflowMenu(null);
                                        onSpeakSelection();
                                    }}
                                />
                                <WorkflowMenuItem
                                    icon={<Sparkles className="size-4" />}
                                    title="配全本"
                                    desc="按「角色：台词」自动分音色并出时间轴"
                                    theme={theme}
                                    onClick={() => {
                                        setWorkflowMenu(null);
                                        onVoiceScript();
                                    }}
                                />
                                <WorkflowMenuItem
                                    icon={<Music2 className="size-4" />}
                                    title={t("canvas.flowMusic.entry")}
                                    desc={t("canvas.flowMusic.entryTitle")}
                                    theme={theme}
                                    onClick={() => {
                                        setWorkflowMenu(null);
                                        onFlowMusic();
                                    }}
                                />
                                {onFreeBgm ? (
                                    <WorkflowMenuItem
                                        icon={<Music2 className="size-4 text-blue-500" />}
                                        title="免费配乐库"
                                        desc="免登录搜索下载各种电影配乐与音效"
                                        theme={theme}
                                        onClick={() => {
                                            setWorkflowMenu(null);
                                            onFreeBgm();
                                        }}
                                    />
                                ) : null}
                            </>
                        ) : (
                            <>
                                <WorkflowMenuItem
                                    icon={<Wand2 className="size-4" />}
                                    title="智能成片"
                                    desc="角色三视图 → 6 段分镜 → 自动成片"
                                    theme={theme}
                                    onClick={() => {
                                        setWorkflowMenu(null);
                                        onAutoShortFilm();
                                    }}
                                />
                                <WorkflowMenuItem
                                    icon={<Users className="size-4" />}
                                    title="角色库"
                                    desc="管理人物参考图与角色设定"
                                    theme={theme}
                                    onClick={() => {
                                        setWorkflowMenu(null);
                                        onCharacters();
                                    }}
                                />
                                {onFilmRemix ? (
                                    <WorkflowMenuItem
                                        icon={<Scissors className="size-4 text-emerald-500" />}
                                        title="精剪 / 单镜重拍"
                                        desc="只重拍某 1 镜或换配乐/字幕重新合成"
                                        theme={theme}
                                        onClick={() => {
                                            setWorkflowMenu(null);
                                            onFilmRemix();
                                        }}
                                    />
                                ) : null}
                                {onViralClone ? (
                                    <WorkflowMenuItem
                                        icon={<Flame className="size-4 text-orange-500" />}
                                        title="爆款拆镜仿拍"
                                        desc="上传参考爆款视频，复刻节奏拍你的商品/主角"
                                        theme={theme}
                                        onClick={() => {
                                            setWorkflowMenu(null);
                                            onViralClone();
                                        }}
                                    />
                                ) : null}
                                {onBatchQueue ? (
                                    <WorkflowMenuItem
                                        icon={<Zap className="size-4 text-amber-500" />}
                                        title={batchQueueCount > 0 ? `批量挂机队列（${batchQueueCount}）` : "批量挂机队列"}
                                        desc="多集/多商品无人值守出片，限额自动待机续跑"
                                        theme={theme}
                                        onClick={() => {
                                            setWorkflowMenu(null);
                                            onBatchQueue();
                                        }}
                                    />
                                ) : null}
                                {canPromoFilm ? (
                                    <>
                                        <WorkflowMenuItem
                                            icon={<Film className="size-4" />}
                                            title="15 秒片"
                                            desc="从本地或画布选 6~12 张图排成 1080p60 卡片片"
                                            theme={theme}
                                            onClick={() => {
                                                setWorkflowMenu(null);
                                                onPromoFilm();
                                            }}
                                        />
                                        <WorkflowMenuItem
                                            icon={<Type className="size-4" />}
                                            title="字幕片"
                                            desc="本地/画布选音频与文稿 → 竖版逐字字幕"
                                            theme={theme}
                                            onClick={() => {
                                                setWorkflowMenu(null);
                                                onCaption();
                                            }}
                                        />
                                        <WorkflowMenuItem
                                            icon={<ImageIcon className="size-4" />}
                                            title="封面"
                                            desc="本地/画布选 1 张图 + 标题 → 4 套 3:4 封面"
                                            theme={theme}
                                            onClick={() => {
                                                setWorkflowMenu(null);
                                                onPoster();
                                            }}
                                        />
                                        <WorkflowMenuItem
                                            icon={<Layers className="size-4" />}
                                            title="图文"
                                            desc="本地/画布选 2~9 张图排成 3:4 图文卡组"
                                            theme={theme}
                                            onClick={() => {
                                                setWorkflowMenu(null);
                                                onCardset();
                                            }}
                                        />
                                    </>
                                ) : null}
                            </>
                        )}
                    </div>
                </div>
            ) : null}

            {extensionsOpen && extensionDefs.length ? (
                <div
                    className="thin-scrollbar pointer-events-auto absolute z-30 max-h-[50vh] w-[240px] -translate-x-1/2 overflow-y-auto rounded-xl border p-2 shadow-xl backdrop-blur"
                    style={{
                        bottom: "calc(100% + 12px)",
                        left: extPanelX || "50%",
                        background: theme.toolbar.panel,
                        borderColor: theme.toolbar.border,
                        color: theme.toolbar.item,
                    }}
                >
                    <div className="px-1.5 pb-1.5 text-[11px] font-medium opacity-50">{t("canvas.toolbar.extensions")}</div>
                    <div className="grid gap-0.5">
                        {extensionDefs.map((def) => (
                            <button
                                key={def.type}
                                type="button"
                                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition"
                                style={{ color: theme.toolbar.item }}
                                onMouseEnter={(event) => (event.currentTarget.style.background = theme.toolbar.itemHover)}
                                onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}
                                onClick={() => {
                                    onAddExtensionNode(def.type);
                                    setExtensionsOpen(false);
                                }}
                            >
                                <span className="grid size-7 shrink-0 place-items-center rounded-md text-base" style={{ background: theme.toolbar.itemHover }}>
                                    {def.icon}
                                </span>
                                <span className="min-w-0 flex-1 truncate">{getNodeSpec(def.type).title}</span>
                            </button>
                        ))}
                    </div>
                </div>
            ) : null}

            {appearanceOpen ? (
                <div
                    className="pointer-events-auto absolute bottom-[72px] z-30 w-[248px] -translate-x-1/2 rounded-xl border p-2.5 shadow-xl backdrop-blur"
                    style={{ left: panelX || "50%", background: theme.toolbar.panel, borderColor: theme.toolbar.border, color: theme.toolbar.item }}
                >
                    <div className="px-1 pb-2 text-sm font-medium opacity-65">{t("canvas.toolbar.appearance")}</div>
                    <div className="px-1 pb-1.5 text-[11px] font-medium opacity-50">{t("canvas.toolbar.themeMode")}</div>
                    <div className="grid grid-cols-2 gap-1 rounded-lg p-1" style={{ background: theme.toolbar.itemHover }}>
                        <CanvasThemeButton colorTheme={colorTheme} targetTheme="light" onThemeChange={setTheme}>
                            <Sun className="size-4" />
                            {t("canvas.toolbar.light")}
                        </CanvasThemeButton>
                        <CanvasThemeButton colorTheme={colorTheme} targetTheme="dark" onThemeChange={setTheme}>
                            <Moon className="size-4" />
                            {t("canvas.toolbar.dark")}
                        </CanvasThemeButton>
                    </div>
                    <div className="mt-3 px-1 pb-1.5 text-[11px] font-medium opacity-50">{t("canvas.toolbar.gridStyle")}</div>
                    <Segmented
                        className="w-full !p-1 [&_.ant-segmented-group]:!flex [&_.ant-segmented-item]:!min-h-8 [&_.ant-segmented-item]:!flex-1 [&_.ant-segmented-item-label]:!min-h-8 [&_.ant-segmented-item-label]:!leading-8"
                        value={backgroundMode}
                        onChange={(value) => onBackgroundModeChange(value as CanvasBackgroundMode)}
                        options={[
                            {
                                value: "dots",
                                label: (
                                    <span className="inline-flex items-center gap-1.5">
                                        <CircleDot className="size-4" />{t("canvas.toolbar.dots")}
                                    </span>
                                ),
                            },
                            {
                                value: "lines",
                                label: (
                                    <span className="inline-flex items-center gap-1.5">
                                        <Grid2x2 className="size-4" />{t("canvas.toolbar.lines")}
                                    </span>
                                ),
                            },
                            {
                                value: "blank",
                                label: (
                                    <span className="inline-flex items-center gap-1.5">
                                        <Square className="size-4" />
                                        {t("canvas.toolbar.blank")}
                                    </span>
                                ),
                            },
                        ]}
                    />
                    <div className="mt-3 flex items-center justify-between gap-3 rounded-lg px-1.5 py-1">
                        <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium opacity-65">
                            <Info className="size-3.5" />
                            {t("canvas.toolbar.imageInfo")}
                        </span>
                        <Switch size="small" checked={showImageInfo} onChange={onShowImageInfoChange} />
                    </div>
                </div>
            ) : null}
        </div>
    );
}

function ToolbarButton({
    id,
    label,
    active,
    hovered,
    activeStyle,
    hoverStyle,
    wrapRef,
    onTipX,
    onHover,
    onClick,
    disabled = false,
    danger = false,
    children,
}: {
    id: string;
    label: string;
    active?: boolean;
    hovered: string | null;
    activeStyle?: CSSProperties;
    hoverStyle: CSSProperties;
    wrapRef: RefObject<HTMLDivElement | null>;
    onTipX: (x: number) => void;
    onHover: (id: string | null) => void;
    onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
    disabled?: boolean;
    danger?: boolean;
    children: ReactNode;
}) {
    const theme = canvasThemes[useThemeStore((state) => state.theme)];

    return (
        <Button
            type="text"
            aria-label={label}
            className="lj-dock-icon !h-8 !p-0"
            disabled={disabled}
            style={active ? activeStyle : hovered === id && !disabled ? hoverStyle : { color: danger ? "#f87171" : theme.toolbar.item, opacity: disabled ? 0.35 : 1 }}
            icon={children}
            onMouseEnter={(event) => {
                onHover(id);
                onTipX(getTipX(wrapRef.current, event.currentTarget));
            }}
            onMouseLeave={() => onHover(null)}
            onClick={onClick}
        />
    );
}

function Divider({ theme }: { theme: CanvasTheme }) {
    return <div className="mx-1 h-6 w-px" style={{ background: theme.toolbar.border }} />;
}

function CanvasThemeButton({ colorTheme, targetTheme, onThemeChange, children }: { colorTheme: CanvasColorTheme; targetTheme: CanvasColorTheme; onThemeChange: (theme: CanvasColorTheme) => void; children: ReactNode }) {
    const theme = canvasThemes[colorTheme];
    const active = colorTheme === targetTheme;
    const activeStyle = colorTheme === "light" ? { background: "#111111", color: "#ffffff" } : { background: theme.toolbar.activeBg, color: theme.toolbar.activeText };
    const { t } = useTranslation();
    const label = targetTheme === "dark" ? t("topNav.darkTheme") : t("topNav.lightTheme");

    return (
        <AnimatedThemeToggler
            theme={colorTheme}
            targetTheme={targetTheme}
            onThemeChange={onThemeChange}
            className="inline-flex h-8 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 text-sm transition"
            style={active ? activeStyle : { color: theme.toolbar.item }}
            aria-label={label}
            title={label}
        >
            {children}
        </AnimatedThemeToggler>
    );
}

function DockTip({ label, x, theme }: { label: string; x: number; theme: CanvasTheme }) {
    return (
        <span className="absolute bottom-[calc(100%+8px)] -translate-x-1/2 rounded-md px-2 py-1 text-xs shadow-lg" style={{ left: x, background: theme.node.text, color: theme.node.panel }}>
            {label}
        </span>
    );
}

function toolLabel(id: string, t: (key: string) => string) {
    if (id === "tool-select") return t("canvas.toolbar.select");
    if (id === "tool-pan") return t("canvas.toolbar.pan");
    if (id === "tool-undo") return t("canvas.undo");
    if (id === "tool-redo") return t("canvas.redo");
    if (id === "tool-focus") return t("canvas.toolbar.focus");
    if (id === "tool-organize") return "整理布局（选中节点；未选择时整理全部普通节点）";
    if (id === "tool-text") return t("canvas.toolbar.text");
    if (id === "tool-image") return t("canvas.toolbar.image");
    if (id === "tool-video") return t("canvas.toolbar.video");
    if (id === "tool-audio") return t("canvas.toolbar.audio");
    if (id === "tool-config") return t("canvas.toolbar.config");
    if (id === "tool-group") return t("canvas.toolbar.group");
    if (id === "tool-extensions") return t("canvas.toolbar.extensions");
    if (id === "tool-upload") return t("canvas.toolbar.upload");
    if (id === "tool-style") return t("canvas.toolbar.appearance");
    if (id === "tool-delete") return t("canvas.deleteSelected");
    if (id === "tool-clear") return t("canvas.toolbar.clear");
    return "";
}

function getTipX(wrap: HTMLDivElement | null, target: HTMLElement) {
    if (!wrap) return 0;
    const wrapBox = wrap.parentElement?.getBoundingClientRect() || wrap.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    return box.left - wrapBox.left + box.width / 2;
}

function WorkflowMenuItem({
    icon,
    title,
    desc,
    theme,
    onClick,
}: {
    icon: ReactNode;
    title: string;
    desc: string;
    theme: CanvasTheme;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            className="flex w-full min-w-0 items-start gap-2.5 overflow-hidden rounded-lg px-2 py-2 text-left transition"
            style={{ color: theme.toolbar.item }}
            onMouseEnter={(event) => (event.currentTarget.style.background = theme.toolbar.itemHover)}
            onMouseLeave={(event) => (event.currentTarget.style.background = "transparent")}
        >
            <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md" style={{ background: theme.toolbar.itemHover }}>
                {icon}
            </span>
            <span className="min-w-0 flex-1">
                <span className="block text-xs font-semibold leading-4" style={{ color: theme.toolbar.activeText }}>
                    {title}
                </span>
                <span className="mt-0.5 block truncate text-[11px] leading-4 opacity-65">{desc}</span>
            </span>
        </button>
    );
}
