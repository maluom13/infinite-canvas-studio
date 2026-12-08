import { useEffect, useId, useMemo, useState } from "react";
import { Cpu, Plug } from "lucide-react";
import { useTranslation } from "react-i18next";

import i18n from "@/i18n";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { modelOptionLabel, modelOptionName, selectableModelsByCapability, type AiConfig, type ModelCapability } from "@/stores/use-config-store";

const DOUBAO_CHANNEL_ID = "doubao-local";
/** 豆包还没接入时用它占位：点一下直接去登录，而不是让下拉里根本看不到豆包。 */
const DOUBAO_ENTRY = "__doubao_connect__";

type ModelPickerProps = {
    config: AiConfig;
    value?: string;
    onChange: (model: string) => void;
    capability?: ModelCapability;
    className?: string;
    fullWidth?: boolean;
    placeholder?: string;
    onMissingConfig?: (kind?: "muse" | "doubao") => void;
};

export function ModelPicker({ config, value, onChange, capability, className, fullWidth = false, placeholder, onMissingConfig }: ModelPickerProps) {
    const { t } = useTranslation();
    const pickerId = useId();
    const [open, setOpen] = useState(false);
    const doubaoConnected = config.channels.some((channel) => channel.id === DOUBAO_CHANNEL_ID);
    const options = useMemo(() => {
        const base = Array.from(new Set([...(config.channelMode === "local" && !capability ? [value] : []), ...selectableModelsByCapability(config, capability)].filter((model): model is string => Boolean(model))));
        // 只有已经有可选模型时才补这一项：完全没配置的新用户仍然看到「先去添加渠道」的提示。
        const supportsDoubao = !capability || capability === "image" || capability === "video";
        return base.length && !doubaoConnected && supportsDoubao ? [...base, DOUBAO_ENTRY] : base;
    }, [capability, config, value, doubaoConnected]);
    // 同族多于一条时分组显示：9 个 Veo/Omni 组合平铺太长，看不出档次差异
    const groups = useMemo(() => {
        const map = new Map<string, string[]>();
        for (const model of options) {
            if (model === DOUBAO_ENTRY) {
                map.set("", [...(map.get("") || []), model]);
                continue;
            }
            const label = modelOptionLabel(config, model);
            const key = label.includes(" · ") ? label.split(" · ")[0] : "";
            map.set(key, [...(map.get(key) || []), model]);
        }
        return [...map.entries()].map(([label, models]) => ({ label, models }));
    }, [config, options]);
    const current = value || "";
    const pickerPlaceholder = placeholder || t("settingsPanels.model.select");

    useEffect(() => {
        const closeOtherPicker = (event: Event) => {
            if ((event as CustomEvent<string>).detail !== pickerId) setOpen(false);
        };
        window.addEventListener("model-picker-open", closeOtherPicker);
        return () => window.removeEventListener("model-picker-open", closeOtherPicker);
    }, [pickerId]);

    return (
        <Select
            open={open}
            value={current}
            onOpenChange={(nextOpen) => {
                if (nextOpen && !options.length && config.channelMode === "local") onMissingConfig?.();
                if (nextOpen) window.dispatchEvent(new CustomEvent("model-picker-open", { detail: pickerId }));
                setOpen(nextOpen);
            }}
            onValueChange={(next) => {
                if (next === DOUBAO_ENTRY) {
                    setOpen(false);
                    onMissingConfig?.("doubao");
                    return;
                }
                onChange(next);
            }}
        >
            <SelectTrigger
                className={cn(
                    "canvas-composer-model-picker h-8 w-fit max-w-full gap-2 rounded-full border border-input bg-transparent px-3 text-sm font-normal shadow-sm transition-colors",
                    fullWidth ? "w-full min-w-0 justify-start" : "min-w-[9rem] justify-start",
                    "data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/20",
                    className,
                )}
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                title={current ? modelOptionLabel(config, current) : pickerPlaceholder}
            >
                <ModelIcon model={current} />
                <span className="canvas-model-picker-text min-w-0 flex-1 truncate text-left">{current ? modelOptionLabel(config, current) : pickerPlaceholder}</span>
            </SelectTrigger>
            <SelectContent
                data-canvas-no-zoom
                className="z-[1200] w-80 max-w-[calc(100vw-24px)] rounded-xl border border-border/70 bg-popover p-1 shadow-xl"
                position="popper"
                align="start"
                side="bottom"
                sideOffset={6}
                onPointerDown={(event) => event.stopPropagation()}
                onMouseDown={(event) => event.stopPropagation()}
            >
                {options.length ? (
                    groups.map((group) => (
                        <SelectGroup key={group.label || "single"}>
                            {group.label ? <SelectLabel className="px-2 pt-2 pb-1 text-[11px] font-normal opacity-50">{group.label}</SelectLabel> : null}
                            {group.models.map((model) =>
                                model === DOUBAO_ENTRY ? (
                                    <SelectItem key={model} value={model} textValue={t("settingsPanels.model.doubaoConnect")}>
                                        <span className="flex min-w-0 items-center gap-2">
                                            <Plug className="size-4 shrink-0 opacity-70" />
                                            <span className="truncate">{t("settingsPanels.model.doubaoConnect")}</span>
                                        </span>
                                    </SelectItem>
                                ) : (
                                    <SelectItem key={model} value={model} textValue={modelOptionLabel(config, model)}>
                                        <ModelLabel config={config} model={model} />
                                    </SelectItem>
                                ),
                            )}
                        </SelectGroup>
                    ))
                ) : (
                    <SelectItem value="__empty__" disabled>
                        {emptyModelLabel(config, capability)}
                    </SelectItem>
                )}
            </SelectContent>
        </Select>
    );
}

function emptyModelLabel(config: AiConfig, capability?: ModelCapability) {
    const label = capability ? i18n.t(`settingsPanels.model.capabilities.${capability}`) : "";
    if (capability && config.models.length) return i18n.t("settingsPanels.model.assign", { capability: label });
    return config.models.length ? i18n.t("settingsPanels.model.noMatch", { capability: label }) : i18n.t("settingsPanels.model.addFirst");
}

function ModelLabel({ config, model }: { config: AiConfig; model: string }) {
    return (
        <span className="flex min-w-0 items-center gap-2">
            <ModelIcon model={model} />
            <span className="truncate">{modelOptionLabel(config, model)}</span>
        </span>
    );
}

function ModelIcon({ model }: { model: string }) {
    const icon = resolveModelIcon(modelOptionName(model));
    return icon ? <img src={icon} alt="" className="size-4 shrink-0 dark:invert" /> : <Cpu className="size-4 shrink-0 opacity-70" />;
}

function resolveModelIcon(model: string) {
    const name = model.toLowerCase();
    if (name.includes("claude") || name.includes("anthropic")) return "/icons/claude.svg";
    if (name.includes("gemini") || name.includes("google")) return "/icons/gemini.svg";
    if (name.includes("gpt") || name.includes("openai")) return "/icons/openai.svg";
    if (name.includes("grok") || name.includes("grok")) return "/icons/grok.svg";
    if (name.includes("deepseek") || name.includes("deepseek")) return "/icons/deepseek.svg";
    if (name.includes("glm") || name.includes("glm")) return "/icons/glm.svg";
    return "";
}
