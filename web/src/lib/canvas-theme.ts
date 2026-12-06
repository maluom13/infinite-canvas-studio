export type CanvasColorTheme = "light" | "dark";
export type CanvasBackgroundMode = "dots" | "lines" | "blank";

export const canvasThemes = {
    light: {
        canvas: {
            background: "#f4f2ed",
            dot: "rgba(68,64,60,.28)",
            line: "rgba(68,64,60,.12)",
            selectionStroke: "#1c1917",
            selectionFill: "rgba(28,25,23,.06)",
        },
        node: {
            label: "#57534e",
            fill: "#e7e5df",
            panel: "#fbfaf7",
            stroke: "#d6d3ca",
            activeStroke: "#1c1917",
            placeholder: "#8a8479",
            text: "#292524",
            muted: "#78716c",
            faint: "#a8a29e",
        },
        toolbar: {
            panel: "rgba(251,250,247,.96)",
            border: "#d6d3ca",
            item: "#57534e",
            itemHover: "#e7e5df",
            activeBg: "#e7e5df",
            activeText: "#292524",
        },
    },
    dark: {
        // 原来偏暖的 stone 色在深色屏上发褐；改成中性近黑，和首页 #08080a 同族，
        // 选中描边换成蓝色，和主按钮/顶栏渐变一致。
        canvas: {
            background: "#121214",
            dot: "rgba(255,255,255,.16)",
            line: "rgba(255,255,255,.07)",
            selectionStroke: "#3b82f6",
            selectionFill: "rgba(59,130,246,.12)",
        },
        node: {
            label: "#c9c9ce",
            fill: "#1b1b1f",
            panel: "#161618",
            stroke: "#313136",
            activeStroke: "#3b82f6",
            placeholder: "#8c8c93",
            text: "#ededf0",
            muted: "#b9b9c0",
            faint: "#77777e",
        },
        toolbar: {
            panel: "rgba(20,20,23,.96)",
            border: "#313136",
            item: "#c9c9ce",
            itemHover: "#232327",
            activeBg: "#2c2c31",
            activeText: "#ffffff",
        },
    },
} as const;

export type CanvasTheme = (typeof canvasThemes)[CanvasColorTheme];
