import { type ReactNode } from "react";
import { Select, Slider } from "antd";
import type { TFunction } from "i18next";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { ImageSettingsTheme } from "@/components/image-settings-panel";
import { type CanvasTheme } from "@/lib/canvas-theme";
import { clampVideoSeconds, computeVideoSize, inferVideoRatio, parseVideoResolution, readVideoDimensions, VIDEO_SECONDS_MAX, VIDEO_SECONDS_MIN, videoRatioOptions } from "@/lib/media-size";
import { findVideoShot, VIDEO_SHOT_AUTO, VIDEO_SHOT_ROTATE, VIDEO_SHOTS, videoShotLabel } from "@/lib/video-shots";
import { modelOptionLabel, selectableModelsByCapability, type AiConfig } from "@/stores/use-config-store";

const resolutionOptions = [
    { value: "480", label: "480p" },
    { value: "720", label: "720p" },
    { value: "1080", label: "1080p" },
];
const videoModeOptions = [
    { value: "frames", labelKey: "frames" },
    { value: "reference", labelKey: "reference" },
];

export const videoResolutionOptions = resolutionOptions.map((item) => ({ value: item.value, label: item.label }));
export const videoSizeOptions = videoRatioOptions.map((item) => ({ value: item.value, get label() { return item.value === "auto" ? i18n.t("settingsPanels.common.auto") : item.value; } }));
export const videoSecondsRange = { min: VIDEO_SECONDS_MIN, max: VIDEO_SECONDS_MAX };

type VideoSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: "vquality" | "size" | "videoSeconds" | "videoGenerateAudio" | "videoWatermark" | "videoMode" | "videoShot" | "videoModel", value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

export function VideoSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5" }: VideoSettingsPanelProps) {
    const { t } = useTranslation();
    const seconds = Number(clampVideoSeconds(config.videoSeconds || "6"));
    const videoMode = normalizeVideoModeValue(config.videoMode);
    const resolution = parseVideoResolution(config.vquality);
    const selectedRatio = inferVideoRatio(config.size || "auto");
    const dimensions = readVideoDimensions(config.size || "auto", resolution, selectedRatio);
    const applySize = (nextResolution: string, ratio: string) => {
        onConfigChange("vquality", nextResolution);
        onConfigChange("size", computeVideoSize(nextResolution, ratio));
    };
    /** 比例变了也要换模型（16:9↔9:16 对应 landscape/portrait） */
    const applyRatio = (ratio: string) => {
        applySize(`${parseVideoResolution(config.vquality)}p`, ratio);
        syncModel(config.videoSeconds || "6", ratio);
    };
    /**
     * 模型下拉按档位分组，并且"选模型 = 选整组参数"：
     * 选中「Veo 3.1 Lite · 4s · 横屏」就把秒数设 4、比例设 16:9；
     * 反过来改秒数/比例，也会把模型换成对应的变体，避免胶囊和参数对不上。
     */
    const modelGroups = (() => {
        const groups = new Map<string, Array<{ value: string; label: string }>>();
        for (const value of selectableModelsByCapability(config, "video")) {
            const label = modelOptionLabel(config, value);
            const key = label.split(" · ")[0];
            const list = groups.get(key) || [];
            list.push({ value, label });
            groups.set(key, list);
        }
        return [...groups.entries()].map(([label, options]) => ({ label, options }));
    })();

    const variantOf = (model: string) => {
        const match = /-(\d+)s-(landscape|portrait)$/.exec(model);
        return match ? { seconds: match[1], ratio: match[2] === "portrait" ? "portrait" : "landscape" } : null;
    };

    /** 参数变了：把当前模型换成同一族里匹配的新变体（找不到就保持原样，交给生成时换算） */
    const syncModel = (nextSeconds: string, nextRatio: string) => {
        const current = config.videoModel || "";
        const family = /^(.*?)-\d+s-(?:landscape|portrait)$/.exec(current)?.[1];
        if (!family) return;
        const wanted = `${family}-${nextSeconds}s-${nextRatio === "portrait" ? "portrait" : "landscape"}`;
        if (selectableModelsByCapability(config, "video").includes(wanted)) onConfigChange("videoModel", wanted);
    };

    const pickModel = (value: string) => {
        onConfigChange("videoModel", value);
        const variant = variantOf(value);
        if (!variant) return;
        onConfigChange("videoSeconds", variant.seconds);
        applySize(`${parseVideoResolution(config.vquality)}p`, variant.ratio);
    };
    const selectResolution = (nextResolution: string) => {
        if (selectedRatio === "auto") onConfigChange("vquality", nextResolution);
        else applySize(nextResolution, selectedRatio);
    };

    return (
        <ImageSettingsTheme theme={theme}>
            <div className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
                {showTitle ? <div className="text-lg font-semibold">{t("settingsPanels.video.title")}</div> : null}
                {modelGroups.length ? (
                    <SettingGroup title={t("settingsPanels.video.model")} color={theme.node.muted}>
                        {/*
                            这里用原生 select：antd 的弹层挂在画布面板里会被层叠上下文压住（试过一次没修好），
                            原生下拉由系统绘制，永远在最上面，也不用跟 z-index 打架。
                        */}
                        <select
                            value={config.videoModel || ""}
                            onChange={(event) => pickModel(event.target.value)}
                            className="w-full rounded-lg border px-2 py-1.5 text-sm outline-none"
                            style={{ background: theme.node.fill, color: theme.node.text, borderColor: theme.node.stroke }}
                        >
                            {modelGroups.map((group) => (
                                <optgroup key={group.label || "single"} label={group.label || ""}>
                                    {group.options.map((option) => (
                                        <option key={option.value} value={option.value}>
                                            {option.label}
                                        </option>
                                    ))}
                                </optgroup>
                            ))}
                        </select>
                    </SettingGroup>
                ) : null}

                <SettingGroup title={t("settingsPanels.video.quality")} color={theme.node.muted}>
                    <div className="grid grid-cols-4 gap-2.5">
                        {resolutionOptions.map((item) => (
                            <OptionPill key={item.value} selected={resolution === item.value} theme={theme} onClick={() => selectResolution(item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                        <ResolutionInput value={resolution} theme={theme} onChange={selectResolution} />
                    </div>
                    <p className="text-[11px] leading-4" style={{ color: theme.node.muted }}>
                        {t("settingsPanels.video.qualityHint")}
                    </p>
                </SettingGroup>
                <SettingGroup title={t("settingsPanels.video.size")} color={theme.node.muted}>
                    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2.5">
                        <DimensionInput prefix="W" value={dimensions.width} disabled={selectedRatio === "auto"} theme={theme} onChange={(value) => updateDimension("width", value, dimensions, onConfigChange)} />
                        <span className="text-lg opacity-45">↔</span>
                        <DimensionInput prefix="H" value={dimensions.height} disabled={selectedRatio === "auto"} theme={theme} onChange={(value) => updateDimension("height", value, dimensions, onConfigChange)} />
                    </div>
                </SettingGroup>
                <SettingGroup title={t("settingsPanels.video.ratio")} color={theme.node.muted}>
                    <div className="grid grid-cols-4 gap-2.5">
                        {videoRatioOptions.map((item) => (
                            <button
                                key={item.value}
                                type="button"
                                className="flex h-[72px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border bg-transparent text-sm transition hover:opacity-80"
                                style={{ borderColor: selectedRatio === item.value ? theme.node.text : theme.node.stroke, color: theme.node.text }}
                                onMouseDown={(event) => event.stopPropagation()}
                                onClick={() => applyRatio(item.value)}
                            >
                                <SizePreview width={item.width} height={item.height} color={theme.node.text} />
                                <span>{item.value === "auto" ? t("settingsPanels.common.auto") : item.value}</span>
                            </button>
                        ))}
                    </div>
                </SettingGroup>
                <SettingGroup title={t("settingsPanels.video.seconds")} color={theme.node.muted}>
                    <div className="flex items-center gap-3" onMouseDown={(event) => event.stopPropagation()}>
                        <Slider className="min-w-0 flex-1" min={VIDEO_SECONDS_MIN} max={VIDEO_SECONDS_MAX} step={1} value={seconds} onChange={(value) => {
                            const next = String(Array.isArray(value) ? value[0] : value);
                            onConfigChange("videoSeconds", next);
                            syncModel(next, selectedRatio);
                        }} />
                        <SecondsInput value={seconds} theme={theme} onCommit={(value) => { onConfigChange("videoSeconds", String(value)); syncModel(String(value), selectedRatio); }} />
                        <span className="shrink-0 text-sm" style={{ color: theme.node.muted }}>s</span>
                    </div>
                </SettingGroup>
                <SettingGroup title={t("settingsPanels.video.shot")} color={theme.node.muted}>
                    <Select
                        className="w-full"
                        value={normalizeVideoShotValue(config.videoShot)}
                        onChange={(value) => onConfigChange("videoShot", value)}
                        options={videoShotOptions(t)}
                        popupMatchSelectWidth
                    />
                    <p className="text-[11px] leading-4" style={{ color: theme.node.muted }}>
                        {shotHint(config.videoShot, t)}
                    </p>
                </SettingGroup>
                <SettingGroup title={t("settingsPanels.video.mode")} color={theme.node.muted}>
                    <div className="grid grid-cols-2 gap-2.5">
                        {videoModeOptions.map((item) => (
                            <OptionPill key={item.value} selected={videoMode === item.value} theme={theme} onClick={() => onConfigChange("videoMode", item.value)}>
                                {t(`settingsPanels.video.modes.${item.labelKey}`)}
                            </OptionPill>
                        ))}
                    </div>
                    {/* 以前没有说明：选了首尾帧、连了 3 张图就被悄悄改成全能参考，用户只会觉得「首尾帧没用」 */}
                    <p className="mt-2 text-[11px] leading-4" style={{ color: theme.node.muted }}>
                        {videoMode === "frames"
                            ? t("settingsPanels.video.modeHints.frames")
                            : t("settingsPanels.video.modeHints.reference")}
                    </p>
                </SettingGroup>
            </div>
        </ImageSettingsTheme>
    );
}

export function videoResolutionLabel(value: string) {
    return `${parseVideoResolution(value)}p`;
}

export function videoSizeLabel(value: string) {
    const ratio = inferVideoRatio(value);
    return ratio === "auto" ? i18n.t("settingsPanels.video.adaptive") : ratio;
}

/** 实际输出尺寸（例如 720p + 16:9 = 1280×720），比只写「16:9」直观。 */
export function videoOutputLabel(resolutionValue: string, sizeValue: string) {
    const resolution = parseVideoResolution(resolutionValue);
    const ratio = inferVideoRatio(sizeValue || "auto");
    if (ratio === "auto") return i18n.t("settingsPanels.video.adaptive");
    const dimensions = readVideoDimensions(sizeValue || "auto", resolution, ratio);
    return dimensions.width && dimensions.height ? `${dimensions.width}×${dimensions.height}` : `${resolution}p`;
}

export function normalizeVideoShotValue(value: string | undefined) {
    const id = (value || "").trim();
    if (!id || id === VIDEO_SHOT_AUTO) return VIDEO_SHOT_AUTO;
    if (id === VIDEO_SHOT_ROTATE) return VIDEO_SHOT_ROTATE;
    return findVideoShot(id)?.id || VIDEO_SHOT_AUTO;
}

export function videoShotOptions(t: TFunction) {
    const group = (labelKey: string, kind: string) => ({
        label: t(labelKey),
        options: VIDEO_SHOTS.filter((shot) => shot.group === kind).map((shot) => ({ value: shot.id, label: videoShotLabel(shot.id, i18n.language) })),
    });
    return [
        { value: VIDEO_SHOT_AUTO, label: t("settingsPanels.video.shots.auto") },
        group("settingsPanels.video.shotGroups.size", "size"),
        group("settingsPanels.video.shotGroups.angle", "angle"),
        group("settingsPanels.video.shotGroups.move", "move"),
        { value: VIDEO_SHOT_ROTATE, label: t("settingsPanels.video.shots.rotate") },
    ];
}

function shotHint(value: string | undefined, t: TFunction) {
    const id = normalizeVideoShotValue(value);
    if (id === VIDEO_SHOT_ROTATE) return t("settingsPanels.video.shots.rotateHint");
    const shot = findVideoShot(id);
    return shot ? `${videoShotLabel(shot.id, i18n.language)}：${shot.hint}` : t("settingsPanels.video.shots.autoHint");
}

export function videoSecondsLabel(value: string) {
    if (String(value).trim() === "-1") return i18n.t("settingsPanels.video.smart");
    return `${value || "6"}s`;
}

export function videoModeLabel(value: string) {
    return i18n.t(`settingsPanels.video.modes.${normalizeVideoModeValue(value)}`);
}

export function normalizeVideoModeValue(value: string | undefined) {
    return value === "reference" ? "reference" : "frames";
}

export function normalizeVideoSizeValue(value: string, resolution = "720") {
    if (value === "auto") return "auto";
    if (/^\d+x\d+$/.test(value || "")) return value;
    const ratio = inferVideoRatio(value);
    return ratio === "auto" ? "auto" : computeVideoSize(resolution, ratio);
}

export function normalizeVideoResolutionValue(value: string) {
    return parseVideoResolution(value);
}

function updateDimension(key: "width" | "height", value: number | null, dimensions: { width: number; height: number }, onConfigChange: VideoSettingsPanelProps["onConfigChange"]) {
    const next = Math.max(1, Math.floor(value || dimensions[key] || 720));
    onConfigChange("size", `${key === "width" ? next : dimensions.width}x${key === "height" ? next : dimensions.height}`);
}

function OptionPill({ selected, disabled = false, theme, onClick, children }: { selected: boolean; disabled?: boolean; theme: CanvasTheme; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" disabled={disabled} className="h-9 cursor-pointer rounded-full border px-2 text-sm transition hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-35" style={{ background: "transparent", borderColor: selected ? theme.node.text : theme.node.stroke, color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()} onClick={onClick}>
            {children}
        </button>
    );
}

function SettingGroup({ title, color, children }: { title: string; color: string; children: ReactNode }) {
    return (
        <div className="space-y-2.5">
            <div className="text-xs font-medium" style={{ color }}>
                {title}
            </div>
            {children}
        </div>
    );
}

function ResolutionInput({ value, theme, onChange }: { value: string; theme: CanvasTheme; onChange: (value: string) => void }) {
    return (
        <label className="flex h-9 overflow-hidden rounded-full border text-sm" style={{ borderColor: theme.node.stroke, color: theme.node.text }}>
            <input type="number" min={1} className="min-w-0 flex-1 bg-transparent px-3 text-center outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={value} onChange={(event) => onChange(event.target.value)} onMouseDown={(event) => event.stopPropagation()} />
            <span className="grid w-7 place-items-center pr-1" style={{ color: theme.node.muted }}>
                p
            </span>
        </label>
    );
}

function SecondsInput({ value, theme, onCommit }: { value: number; theme: CanvasTheme; onCommit: (value: number) => void }) {
    const commit = (input: HTMLInputElement) => {
        const next = Number(clampVideoSeconds(input.value));
        input.value = String(next);
        onCommit(next);
    };

    return (
        <label className="flex h-9 w-[68px] shrink-0 overflow-hidden rounded-xl text-sm" style={{ background: theme.node.fill, color: theme.node.text }}>
            <input
                type="number"
                min={VIDEO_SECONDS_MIN}
                max={VIDEO_SECONDS_MAX}
                className="min-w-0 flex-1 bg-transparent px-2 text-center outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                defaultValue={value}
                key={value}
                onBlur={(event) => commit(event.currentTarget)}
                onKeyDown={(event) => {
                    if (event.key === "Enter") event.currentTarget.blur();
                }}
                onMouseDown={(event) => event.stopPropagation()}
            />
        </label>
    );
}

function DimensionInput({ prefix, value, disabled, theme, onChange }: { prefix: string; value: number; disabled: boolean; theme: CanvasTheme; onChange: (value: number | null) => void }) {
    return (
        <label className="flex h-9 overflow-hidden rounded-xl text-sm" style={{ background: theme.node.fill, color: theme.node.text, opacity: disabled ? 0.55 : 1 }}>
            <span className="grid w-9 place-items-center" style={{ color: theme.node.muted }}>
                {prefix}
            </span>
            <input type="number" min={1} disabled={disabled} className="min-w-0 flex-1 bg-transparent px-2 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" value={value || ""} onChange={(event) => onChange(Number(event.target.value) || null)} onMouseDown={(event) => event.stopPropagation()} />
        </label>
    );
}

function SizePreview({ width, height, color }: { width: number; height: number; color: string }) {
    if (!width || !height) return null;
    const longSide = Math.max(width, height);
    const previewWidth = Math.max(10, Math.round((width / longSide) * 26));
    const previewHeight = Math.max(10, Math.round((height / longSide) * 26));
    return <span className="rounded-[3px] border-2" style={{ width: previewWidth, height: previewHeight, borderColor: color }} />;
}
