import { Button, Input, InputNumber, Modal, Segmented, Select, Tag } from "antd";
import { Flame, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
    buildViralCloneFallback,
    buildViralClonePrompt,
    parseViralCloneBlueprint,
    type RoleReplacementFacePolicy,
    type RoleReplacementStyle,
    type RoleReplacementVariation,
    type ViralCloneBlueprint,
    type ViralCloneTargetType,
} from "@/lib/canvas/viral-clone";
import type { CanvasNodeData } from "@/types/canvas";

type Props = {
    open: boolean;
    initialTargetType?: ViralCloneTargetType;
    videoNodes: CanvasNodeData[];
    imageNodes: CanvasNodeData[];
    onClose: () => void;
    onApplyBlueprint: (payload: {
        targetType: ViralCloneTargetType;
        subjectName: string;
        subjectDetails: string;
        subjectImageNodeId: string;
        blueprint: ViralCloneBlueprint;
    }) => void;
    onReplaceCharacter: (payload: {
        sourceVideoNodeId: string;
        subjectImageNodeId: string;
        subjectName: string;
        subjectDetails: string;
        style: RoleReplacementStyle;
        variation: RoleReplacementVariation;
        facePolicy: RoleReplacementFacePolicy;
    }) => void;
};

/** 在浏览器端从参考视频均匀抽帧并拼成一张横向联系表（供视觉 AI 拆镜分析，零后端依赖）。 */
async function sampleVideoContactSheet(videoUrl: string, count: number): Promise<{ dataUrl: string; durationSec: number; ratio: "16:9" | "9:16" }> {
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.playsInline = true;
    video.src = videoUrl;
    await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error("无法读取参考视频"));
    });
    const durationSec = Math.max(4, Number.isFinite(video.duration) ? video.duration : 24);
    const ratio: "16:9" | "9:16" = video.videoHeight > video.videoWidth ? "9:16" : "16:9";
    const tileW = ratio === "9:16" ? 180 : 320;
    const tileH = ratio === "9:16" ? 320 : 180;
    const canvas = document.createElement("canvas");
    canvas.width = tileW * count;
    canvas.height = tileH;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("画布上下文不可用");

    for (let i = 0; i < count; i += 1) {
        const ts = Math.min(Math.max(0.2, (durationSec * (i + 0.5)) / count), Math.max(0.2, durationSec - 0.1));
        await new Promise<void>((resolve) => {
            const onSeeked = () => {
                video.removeEventListener("seeked", onSeeked);
                resolve();
            };
            video.addEventListener("seeked", onSeeked);
            video.currentTime = ts;
        });
        ctx.drawImage(video, i * tileW, 0, tileW, tileH);
    }
    return { dataUrl: canvas.toDataURL("image/jpeg", 0.82), durationSec, ratio };
}

export function ViralCloneModal(props: Props) {
    const { open, initialTargetType, videoNodes, imageNodes, onClose, onApplyBlueprint, onReplaceCharacter } = props;
    const fileRef = useRef<HTMLInputElement | null>(null);
    const [sourceNodeId, setSourceNodeId] = useState("");
    const [sourceFile, setSourceFile] = useState<File | null>(null);
    const [sourcePreviewUrl, setSourcePreviewUrl] = useState("");
    const [targetType, setTargetType] = useState<ViralCloneTargetType>("product");
    const [subjectName, setSubjectName] = useState("");
    const [subjectDetails, setSubjectDetails] = useState("");
    const [subjectImageNodeId, setSubjectImageNodeId] = useState("");
    const [roleStyle, setRoleStyle] = useState<RoleReplacementStyle>("cinematic");
    const [roleVariation, setRoleVariation] = useState<RoleReplacementVariation>("balanced");
    const [roleFacePolicy, setRoleFacePolicy] = useState<RoleReplacementFacePolicy>("follow-original");
    const [segmentCount, setSegmentCount] = useState(4);
    const [analyzing, setAnalyzing] = useState(false);
    const [contactSheetUrl, setContactSheetUrl] = useState("");
    const [blueprint, setBlueprint] = useState<ViralCloneBlueprint | null>(null);
    const [statusNote, setStatusNote] = useState("");
    const selectedRoleImage = imageNodes.find((node) => node.id === subjectImageNodeId);

    useEffect(() => {
        if (open && initialTargetType) setTargetType(initialTargetType);
    }, [initialTargetType, open]);

    const pickRecentAssets = () => {
        const latestVideo = videoNodes[videoNodes.length - 1];
        const latestImage = imageNodes[imageNodes.length - 1];
        if (latestVideo) {
            setSourceNodeId(latestVideo.id);
            setSourceFile(null);
            setSourcePreviewUrl(latestVideo.metadata?.content || "");
        }
        if (latestImage) setSubjectImageNodeId(latestImage.id);
        setBlueprint(null);
        setContactSheetUrl("");
        setStatusNote(latestVideo || latestImage ? "已配对最近的视频和图片，请先确认下方预览" : "画布里还没有可配对的视频或图片");
    };

    const runAnalyze = async (): Promise<ViralCloneBlueprint | null> => {
        if (!sourcePreviewUrl) {
            setStatusNote("请先上传一条参考爆款视频，或从画布选择已有视频");
            return null;
        }
        setAnalyzing(true);
        setStatusNote("正在抽帧拆解爆款视频的 3 秒钩子与分镜节奏…");
        try {
            const sampled = await sampleVideoContactSheet(sourcePreviewUrl, segmentCount);
            setContactSheetUrl(sampled.dataUrl);
            const fallback = buildViralCloneFallback({
                targetType,
                subjectName,
                subjectDetails,
                segmentCount,
                ratio: sampled.ratio,
            });
            const prompt = buildViralClonePrompt({
                targetType,
                subjectName,
                subjectDetails,
                durationSec: sampled.durationSec,
                segmentCount,
                ratio: sampled.ratio,
            });
            let raw = "";
            try {
                const res = await fetch("/local-product-recognize", {
                    method: "POST",
                    headers: { "Content-Type": "application/json", "X-Canvas-Local": "1" },
                    body: JSON.stringify({ image: sampled.dataUrl, prompt }),
                });
                if (res.ok) raw = String(((await res.json()) as { text?: string }).text || "");
            } catch {
                // 视觉通道不可用时自动降级本地爆款节奏模板
            }
            const parsed = parseViralCloneBlueprint(raw, fallback);
            setBlueprint(parsed);
            setStatusNote(raw ? `✨ 已完成 AI 拆镜分析（共 ${parsed.shots.length} 镜 · ${parsed.recommendedRatio}）` : `已按爆款四段黄金节奏拆出 ${parsed.shots.length} 镜分镜`);
            return parsed;
        } catch (err) {
            setStatusNote(err instanceof Error ? `拆镜失败：${err.message}` : "拆镜失败，请重试");
            return null;
        } finally {
            setAnalyzing(false);
        }
    };

    const applyBlueprint = (nextBlueprint: ViralCloneBlueprint) => {
        onApplyBlueprint({
            targetType,
            subjectName: subjectName.trim() || nextBlueprint.title,
            subjectDetails: subjectDetails.trim(),
            subjectImageNodeId,
            blueprint: nextBlueprint,
        });
    };

    const handlePrimaryAction = async () => {
        if (targetType === "character") {
            if (!sourceNodeId || !subjectImageNodeId || sourceFile) return;
            onReplaceCharacter({
                sourceVideoNodeId: sourceNodeId,
                subjectImageNodeId,
                subjectName: subjectName.trim(),
                subjectDetails: subjectDetails.trim(),
                style: roleStyle,
                variation: roleVariation,
                facePolicy: roleFacePolicy,
            });
            return;
        }
        const nextBlueprint = blueprint || await runAnalyze();
        if (nextBlueprint) applyBlueprint(nextBlueprint);
    };

    return (
        <Modal
            open={open}
            title={
                <div className="flex items-center gap-2">
                    <Flame className="size-4 text-orange-500" />
                    <span>爆款视频 · 一键拆镜仿拍</span>
                    <Tag color="volcano">复刻节奏与运镜 · 替换为你自己的商品或主角</Tag>
                </div>
            }
            width={760}
            onCancel={onClose}
            footer={
                <div className="flex items-center justify-between gap-2">
                    <span className="text-xs text-stone-400">
                        {targetType === "character" ? "原片动作与镜头为骨架，可选择电影质感、广告升级或表演增强" : "只复刻爆款的景别/运镜/钩子节奏，主体 100% 替换为你的商品或原创角色"}
                    </span>
                    <div className="flex items-center gap-2">
                        <Button onClick={onClose}>取消</Button>
                        {targetType === "character" ? (
                            <Button
                                type="primary"
                                disabled={!sourceNodeId || !subjectImageNodeId || Boolean(sourceFile)}
                                onClick={() => void handlePrimaryAction()}
                            >
                                🎭 生成换角色视频
                            </Button>
                        ) : (
                            <Button
                                type="primary"
                                disabled={!sourcePreviewUrl}
                                loading={analyzing}
                                onClick={() => void handlePrimaryAction()}
                            >
                                {blueprint ? "🚀 载入导演台按同款节奏开拍" : "✨ AI 分析并载入导演台"}
                            </Button>
                        )}
                    </div>
                </div>
            }
        >
            <input
                ref={fileRef}
                type="file"
                accept="video/mp4,video/quicktime,video/webm,.mp4,.mov,.webm"
                className="hidden"
                onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) {
                        setSourceFile(f);
                        setSourceNodeId("");
                        setSourcePreviewUrl(URL.createObjectURL(f));
                        setBlueprint(null);
                        setContactSheetUrl("");
                        setStatusNote("");
                    }
                    e.target.value = "";
                }}
            />

            <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1 text-sm">
                {/* 1. 选择参考爆款视频 */}
                <div className="space-y-2 rounded-lg border border-orange-500/30 bg-orange-500/[0.04] p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-orange-500">① 选择参考爆款视频</span>
                        <div className="flex items-center gap-2">
                            <Button size="small" onClick={pickRecentAssets} disabled={!videoNodes.length && !imageNodes.length}>
                                ✨ 自动配对最近素材
                            </Button>
                            <span className="text-xs text-stone-500">拆镜数</span>
                            <InputNumber size="small" min={1} max={8} value={segmentCount} onChange={(v) => setSegmentCount(Number(v) || 4)} className="!w-16" />
                        </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="small" icon={<Upload className="size-3.5" />} onClick={() => fileRef.current?.click()}>
                            {sourceFile ? `已选：${sourceFile.name.slice(0, 18)}` : "上传本地爆款视频"}
                        </Button>
                        <Select
                            size="small"
                            className="min-w-[200px] flex-1"
                            allowClear
                            placeholder="或从画布选择已有视频节点"
                            value={sourceNodeId || undefined}
                            onChange={(val) => {
                                setSourceNodeId(val || "");
                                setSourceFile(null);
                                const hit = videoNodes.find((n) => n.id === val);
                                setSourcePreviewUrl(hit?.metadata?.content || "");
                                setBlueprint(null);
                                setContactSheetUrl("");
                                setStatusNote("");
                            }}
                            options={videoNodes.map((n) => ({ value: n.id, label: n.title || "视频节点" }))}
                        />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            <div className="overflow-hidden rounded-md border border-white/10 bg-black/20">
                                <div className="border-b border-white/10 px-2 py-1 text-[11px] text-stone-400">原视频预览</div>
                                {sourcePreviewUrl ? (
                                    <video className="h-28 w-full object-contain" src={sourcePreviewUrl} controls muted playsInline />
                                ) : (
                                    <div className="flex h-28 items-center justify-center text-xs text-stone-500">选择视频后显示</div>
                                )}
                            </div>
                            <div className="overflow-hidden rounded-md border border-white/10 bg-black/20">
                                <div className="border-b border-white/10 px-2 py-1 text-[11px] text-stone-400">
                                    {targetType === "product" ? "商品参考图预览" : targetType === "story" ? "主角参考图预览" : "角色参考图预览"}
                                </div>
                                {selectedRoleImage?.metadata?.content ? (
                                    <img className="h-28 w-full object-contain" src={selectedRoleImage.metadata.content} alt="目标参考图预览" />
                                ) : (
                                    <div className="flex h-28 items-center justify-center text-xs text-stone-500">选择目标图片后显示</div>
                                )}
                            </div>
                    </div>
                    {contactSheetUrl ? (
                        <img src={contactSheetUrl} alt="爆款抽帧联系表" className="w-full rounded border border-white/10 object-cover" />
                    ) : null}
                </div>

                {/* 2. 替换主体设定 */}
                <div className="space-y-2 rounded-lg border border-stone-200/70 p-3 dark:border-white/10">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-medium text-stone-400">② 替换为你自己的商品或主角</span>
                        <Segmented
                            size="small"
                            value={targetType}
                            onChange={(val) => setTargetType(val as ViralCloneTargetType)}
                            options={[
                                { label: "🛍️ 仿拍商品大片", value: "product" },
                                { label: "🎬 仿拍剧情短剧", value: "story" },
                                { label: "🎭 视频换角色", value: "character" },
                            ]}
                        />
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <Input
                            size="small"
                            value={subjectName}
                            onChange={(e) => setSubjectName(e.target.value)}
                            placeholder={targetType === "product" ? "你的商品名（如：青釉胡桃木马克杯）" : targetType === "character" ? "替换后的角色名（可选）" : "你的主角/短剧主题（如：雨夜女侦探）"}
                        />
                        <Select
                            size="small"
                            allowClear
                            placeholder={targetType === "product" ? "选画布上的商品原图（推荐）" : targetType === "story" ? "选画布上的主角参考图（可选）" : "选画布上的角色参考图（必选）"}
                            value={subjectImageNodeId || undefined}
                            onChange={(val) => setSubjectImageNodeId(val || "")}
                            options={imageNodes.map((n) => ({ value: n.id, label: n.title || "图片节点" }))}
                        />
                    </div>
                    <Input
                        size="small"
                        value={subjectDetails}
                        onChange={(e) => setSubjectDetails(e.target.value)}
                        placeholder={targetType === "product" ? "核心卖点与材质特征（选填）" : targetType === "character" ? "角色外观补充（如服装、发型、头套状态）" : "核心剧情反转与氛围设定（选填）"}
                    />
                    {targetType === "character" ? (
                        <div className="space-y-2 rounded-md border border-blue-500/20 bg-blue-500/[0.04] p-2.5">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-medium text-blue-400">③ 生成策略</span>
                                <Tag color="blue">同一角色 · 多种成片方向</Tag>
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                <Select
                                    size="small"
                                    value={roleStyle}
                                    onChange={(value) => setRoleStyle(value as RoleReplacementStyle)}
                                    options={[
                                        { value: "faithful", label: "原片复刻" },
                                        { value: "cinematic", label: "电影质感" },
                                        { value: "commercial", label: "广告升级" },
                                        { value: "story", label: "剧情重演" },
                                    ]}
                                />
                                <Select
                                    size="small"
                                    value={roleVariation}
                                    onChange={(value) => setRoleVariation(value as RoleReplacementVariation)}
                                    options={[
                                        { value: "locked", label: "低变化 · 严格跟拍" },
                                        { value: "balanced", label: "中变化 · 自然丰富" },
                                        { value: "performance", label: "高表现 · 情绪递进" },
                                    ]}
                                />
                                <Select
                                    size="small"
                                    value={roleFacePolicy}
                                    onChange={(value) => setRoleFacePolicy(value as RoleReplacementFacePolicy)}
                                    options={[
                                        { value: "follow-original", label: "脸部跟随原片" },
                                        { value: "reference-face", label: "优先参考脸" },
                                        { value: "keep-covered", label: "全程保持遮挡" },
                                    ]}
                                />
                            </div>
                            <div className="text-[11px] leading-5 text-stone-400">
                                {roleStyle === "cinematic"
                                    ? "保留原片动作和镜头，增强景深、光影层次与色彩过渡。"
                                    : roleStyle === "commercial"
                                      ? "保留原片动作顺序，强化主体高光、材质细节和结尾记忆点。"
                                      : roleStyle === "story"
                                        ? "保留走位与情绪节拍，增加自然的眼神、停顿和表演递进。"
                                        : "逐帧贴合原片，优先保证动作、构图和角色一致。"}
                            </div>
                        </div>
                    ) : null}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                        {targetType === "character" ? (
                            <span className="text-xs text-stone-400">请选择画布中的原视频和角色图。生成时会把它们一起送入 Muse，原视频负责动作与镜头，角色图负责身份，策略控制成片变化。</span>
                        ) : (
                            <span className="text-xs text-stone-400">点底部主按钮后，AI 会分析原视频并直接载入导演台。上传或选图不会自动识别。</span>
                        )}
                        {statusNote ? <span className="text-xs text-orange-500">{statusNote}</span> : null}
                    </div>
                </div>

                {/* 3. 拆镜蓝图预览 */}
                {blueprint ? (
                    <div className="space-y-2 rounded-lg border border-emerald-500/30 bg-emerald-500/[0.03] p-3">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span className="font-semibold text-emerald-500">{blueprint.title}</span>
                            <Tag color="green">{blueprint.recommendedRatio}</Tag>
                            <span className="text-stone-400">钩子：{blueprint.hookFormula}</span>
                        </div>
                        <div className="text-xs text-stone-400">{blueprint.pacingSummary}</div>
                        <div className="space-y-1.5">
                            {blueprint.shots.map((shot) => (
                                <div key={shot.index} className="rounded border border-stone-200/60 p-2 text-xs dark:border-white/10">
                                    <div className="flex flex-wrap items-center gap-1.5 font-medium">
                                        <span>{shot.title}</span>
                                        <Tag className="m-0 text-[10px]">{shot.shotScale}</Tag>
                                        <Tag className="m-0 text-[10px]">{shot.cameraAngle}</Tag>
                                        <Tag className="m-0 text-[10px]">{shot.cameraMove}</Tag>
                                        <span className="ml-auto text-[11px] text-stone-400">{shot.referenceBeat}</span>
                                    </div>
                                    <div className="mt-1 whitespace-pre-wrap text-[11px] opacity-75">{shot.prompt}</div>
                                </div>
                            ))}
                        </div>
                    </div>
                ) : null}
            </div>
        </Modal>
    );
}
