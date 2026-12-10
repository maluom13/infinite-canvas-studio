import type { ThemeConfig } from "antd";
import { theme as antdTheme } from "antd";

const neutral = {
    light: {
        primary: "#193cb8",
        primaryHover: "#155dfc",
        primaryText: "#ffffff",
        elevatedBg: "#fbfcfe",
        containerBg: "#ffffff",
        layoutBg: "#eef1f7",
        border: "#cfd6e4",
        borderSecondary: "#e2e7f0",
        itemHoverBg: "rgba(59, 130, 246, 0.08)",
        itemSelectedBg: "rgba(59, 130, 246, 0.14)",
        itemSelectedHoverBg: "rgba(59, 130, 246, 0.2)",
        itemText: "#1c2b4a",
        tableSelectedBg: "rgba(59, 130, 246, 0.07)",
        tableSelectedHoverBg: "rgba(59, 130, 246, 0.11)",
    },
    dark: {
        primary: "#60a5fa",
        primaryHover: "#93c5fd",
        primaryText: "#0b1220",
        elevatedBg: "#15181f",
        containerBg: "#1a1d26",
        layoutBg: "#111319",
        border: "#2c3240",
        borderSecondary: "#22262f",
        itemHoverBg: "rgba(96, 165, 250, 0.1)",
        itemSelectedBg: "rgba(96, 165, 250, 0.18)",
        itemSelectedHoverBg: "rgba(96, 165, 250, 0.24)",
        itemText: "#e6ecf7",
        tableSelectedBg: "rgba(96, 165, 250, 0.12)",
        tableSelectedHoverBg: "rgba(96, 165, 250, 0.18)",
    },
};

/** 主按钮统一用蓝色（具体渐变在 globals.css 里画）：深色底上比纯白更有产品感。 */
const accent = {
    primary: "#3b82f6",
    hover: "#60a5fa",
    text: "#ffffff",
};

export function getAntThemeConfig(dark: boolean): ThemeConfig {
    const color = dark ? neutral.dark : neutral.light;

    return {
        algorithm: dark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        cssVar: { key: dark ? "infinite-canvas-dark" : "infinite-canvas-light" },
        token: {
            colorPrimary: accent.primary,
            colorPrimaryHover: accent.hover,
            colorInfo: accent.primary,
            colorLink: accent.primary,
            colorLinkHover: accent.hover,
            colorLinkActive: dark ? "#93c5fd" : "#2563eb",
            colorTextLightSolid: dark ? accent.text : color.primaryText,
            colorBgElevated: color.elevatedBg,
            colorBgContainer: color.containerBg,
            colorBgLayout: color.layoutBg,
            colorBorder: color.border,
            colorBorderSecondary: color.borderSecondary,
            borderRadius: 10,
            borderRadiusLG: 14,
            borderRadiusSM: 8,
            controlItemBgHover: color.itemHoverBg,
            controlItemBgActive: color.itemSelectedBg,
            controlItemBgActiveHover: color.itemSelectedHoverBg,
        },
        components: {
            Button: {
                primaryShadow: "none",
            },
            Dropdown: {
                colorBgElevated: color.elevatedBg,
                colorText: color.itemText,
                controlItemBgHover: color.itemHoverBg,
                controlItemBgActive: color.itemSelectedBg,
                controlItemBgActiveHover: color.itemSelectedHoverBg,
            },
            Menu: {
                popupBg: color.elevatedBg,
                itemActiveBg: color.itemSelectedBg,
                itemHoverBg: color.itemHoverBg,
                itemSelectedBg: color.itemSelectedBg,
                itemSelectedColor: color.itemText,
                darkPopupBg: neutral.dark.elevatedBg,
                darkItemHoverBg: neutral.dark.itemHoverBg,
                darkItemSelectedBg: neutral.dark.itemSelectedBg,
                darkItemSelectedColor: neutral.dark.itemText,
            },
            Select: {
                optionActiveBg: color.itemHoverBg,
                optionSelectedBg: color.itemSelectedBg,
                optionSelectedColor: color.itemText,
            },
            Modal: {
                contentBg: color.elevatedBg,
                headerBg: color.elevatedBg,
                footerBg: color.elevatedBg,
            },
            Table: {
                rowSelectedBg: color.tableSelectedBg,
                rowSelectedHoverBg: color.tableSelectedHoverBg,
            },
        },
    };
}
