export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";

export const canvasThemes = {
    light: {
        canvas: {
            background: "#eef1f7",
            dot: "rgba(59,90,140,.26)",
            line: "rgba(59,90,140,.11)",
            selectionStroke: "#2563eb",
            selectionFill: "rgba(37,99,235,.08)",
        },
        node: {
            label: "#4a5568",
            fill: "#e4e8f0",
            panel: "#fbfcfe",
            stroke: "#cfd6e4",
            activeStroke: "#2563eb",
            placeholder: "#8892a4",
            text: "#222b3a",
            muted: "#6d7688",
            faint: "#a2aab8",
        },
        toolbar: {
            panel: "rgba(251,252,254,.96)",
            border: "#cfd6e4",
            item: "#4a5568",
            itemHover: "#e4e8f0",
            activeBg: "#dbe4f4",
            activeText: "#16305e",
        },
    },
    dark: {
        // 偏蓝近黑：和全局 --background(oklch .17 .012 260) 同族，
        // 选中描边用品牌蓝，和主按钮/顶栏渐变一致。
        canvas: {
            background: "#111319",
            dot: "rgba(140,170,230,.18)",
            line: "rgba(140,170,230,.08)",
            selectionStroke: "#3b82f6",
            selectionFill: "rgba(59,130,246,.14)",
        },
        node: {
            label: "#c2c9d6",
            fill: "#1a1d26",
            panel: "#15181f",
            stroke: "#2c3240",
            activeStroke: "#3b82f6",
            placeholder: "#828b9c",
            text: "#eaedf4",
            muted: "#b0b8c8",
            faint: "#737d8f",
        },
        toolbar: {
            panel: "rgba(19,22,29,.96)",
            border: "#2c3240",
            item: "#c2c9d6",
            itemHover: "#22262f",
            activeBg: "#28303f",
            activeText: "#ffffff",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
