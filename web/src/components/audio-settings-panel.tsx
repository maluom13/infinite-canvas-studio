import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { ImageSettingsTheme } from "@/components/image-settings-panel";
import { audioFormatOptions, audioPerformancePresets, audioSpeedLabel, audioVoiceLabel, audioVoiceOptions, localAudioVoiceLabels, normalizeAudioFormatValue, normalizeAudioSpeedValue, normalizeAudioVoiceValue } from "@/lib/audio-generation";
import { doubaoVoices } from "@/lib/doubao-voice";
import { type CanvasTheme } from "@/lib/canvas-theme";
import type { AiConfig } from "@/stores/use-config-store";

const speedOptions = ["0.75", "1", "1.25", "1.5"];

type AudioSettingKey = "audioVoice" | "audioFormat" | "audioSpeed" | "audioInstructions";

type AudioSettingsPanelProps = {
    config: AiConfig;
    onConfigChange: (key: AudioSettingKey, value: string) => void;
    theme: CanvasTheme;
    showTitle?: boolean;
    className?: string;
};

export function AudioSettingsPanel({ config, onConfigChange, theme, showTitle = true, className = "w-[320px] space-y-4 rounded-2xl px-1 py-0.5" }: AudioSettingsPanelProps) {
    const { t } = useTranslation();
    const voice = normalizeAudioVoiceValue(config.audioVoice);
    const format = normalizeAudioFormatValue(config.audioFormat);
    const speed = normalizeAudioSpeedValue(config.audioSpeed);
    const localModel = /cosy|真人|克隆/i.test(String(config.model || ""));
    const doubao = /doubao-voice$/i.test(config.model || "");
    const [localVoices, setLocalVoices] = useState<Array<{ id: string; label: string }>>([]);

    useEffect(() => {
        if (!localModel) {
            setLocalVoices([]);
            return;
        }
        let cancelled = false;
        void fetch("/tts/voices", { cache: "no-store" })
            .then((response) => (response.ok ? response.json() : null))
            .then((data: { cosyVoices?: string[]; cosyVoiceLabels?: Record<string, string> } | null) => {
                if (cancelled || !data || !Array.isArray(data.cosyVoices)) return;
                const labels = data.cosyVoiceLabels && typeof data.cosyVoiceLabels === "object" ? data.cosyVoiceLabels : {};
                setLocalVoices(data.cosyVoices.map((id) => ({ id, label: labels[id] || localAudioVoiceLabels[id] || (id.startsWith("local-") ? "已导入本地音色" : id) })));
            })
            .catch(() => undefined);
        return () => {
            cancelled = true;
        };
    }, [localModel]);

    const currentLocalVoice = useMemo(() => {
        if (!localModel || !voice || localVoices.some((item) => item.id === voice)) return null;
        return { id: voice, label: audioVoiceLabel(voice) };
    }, [localModel, localVoices, voice]);
    const currentPreset = audioPerformancePresets.find((item) => item.instructions === (config.audioInstructions || ""))?.value || "";

    return (
        <ImageSettingsTheme theme={theme}>
            <div className={className} style={{ color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()}>
                {showTitle ? <div className="text-lg font-semibold">{t("settingsPanels.audio.title")}</div> : null}
                {localModel && localVoices.length ? (
                    <SettingGroup title="本地真人音色" color={theme.node.muted}>
                        <div className="mb-1 text-[11px] leading-4 opacity-70">不同参考音色会真正改变声线。旧节点的通用音色会自动匹配到不同参考音色。</div>
                        <div className="grid grid-cols-2 gap-2.5">
                            {[...(currentLocalVoice ? [currentLocalVoice] : []), ...localVoices.filter((item) => item.id !== currentLocalVoice?.id)].map((item) => (
                                <OptionPill key={item.id} selected={voice === item.id} theme={theme} onClick={() => onConfigChange("audioVoice", item.id)}>
                                    {item.label}
                                </OptionPill>
                            ))}
                        </div>
                    </SettingGroup>
                ) : null}
                {!localModel || !localVoices.length ? (
                    <SettingGroup title={t("settingsPanels.audio.voice")} color={theme.node.muted}>
                        <div className="grid grid-cols-3 gap-2.5">
                            {(doubao ? doubaoVoices : audioVoiceOptions).map((item) => (
                                <OptionPill key={item.value} selected={voice === item.value} theme={theme} onClick={() => onConfigChange("audioVoice", item.value)}>
                                    {item.label}
                                </OptionPill>
                            ))}
                        </div>
                    </SettingGroup>
                ) : null}
                {doubao ? <div className="text-xs" style={{ color: theme.node.muted }}>将台词发到豆包工作模式，输出 MP3。声音和语速为表演要求，以试听为准。</div> : <SettingGroup title={t("settingsPanels.audio.format")} color={theme.node.muted}>
                    <div className="grid grid-cols-3 gap-2.5">
                        {audioFormatOptions.map((item) => (
                            <OptionPill key={item.value} selected={format === item.value} theme={theme} onClick={() => onConfigChange("audioFormat", item.value)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                </SettingGroup>}
                <SettingGroup title={t("settingsPanels.audio.speed")} color={theme.node.muted}>
                    <div className="grid grid-cols-4 gap-2.5">
                        {speedOptions.map((value) => (
                            <OptionPill key={value} selected={speed === value} theme={theme} onClick={() => onConfigChange("audioSpeed", value)}>
                                {audioSpeedLabel(value)}
                            </OptionPill>
                        ))}
                    </div>
                    <input
                        type="number"
                        min={0.25}
                        max={4}
                        step={0.05}
                        className="h-9 w-full rounded-full border bg-transparent px-3 text-center text-sm outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text, WebkitTextFillColor: theme.node.text }}
                        value={config.audioSpeed || "1"}
                        onChange={(event) => onConfigChange("audioSpeed", event.target.value)}
                        onBlur={(event) => onConfigChange("audioSpeed", normalizeAudioSpeedValue(event.target.value))}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                </SettingGroup>
                <SettingGroup title={t("settingsPanels.audio.instructions")} color={theme.node.muted}>
                    <div className="grid grid-cols-2 gap-2.5">
                        {audioPerformancePresets.map((item) => (
                            <OptionPill key={item.value} selected={currentPreset === item.value} theme={theme} onClick={() => onConfigChange("audioInstructions", item.instructions)}>
                                {item.label}
                            </OptionPill>
                        ))}
                    </div>
                    <textarea
                        value={config.audioInstructions || ""}
                        placeholder={t("settingsPanels.audio.instructionsPlaceholder")}
                        className="thin-scrollbar h-20 w-full resize-none rounded-xl border bg-transparent px-3 py-2 text-sm leading-5 outline-none"
                        style={{ borderColor: theme.node.stroke, color: theme.node.text }}
                        onChange={(event) => onConfigChange("audioInstructions", event.target.value)}
                        onMouseDown={(event) => event.stopPropagation()}
                    />
                </SettingGroup>
            </div>
        </ImageSettingsTheme>
    );
}

function OptionPill({ selected, theme, onClick, children }: { selected: boolean; theme: CanvasTheme; onClick: () => void; children: ReactNode }) {
    return (
        <button type="button" className="h-9 cursor-pointer rounded-full border px-2 text-sm transition hover:opacity-80" style={{ background: "transparent", borderColor: selected ? theme.node.text : theme.node.stroke, color: theme.node.text }} onMouseDown={(event) => event.stopPropagation()} onClick={onClick}>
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
