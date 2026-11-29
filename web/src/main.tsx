import React from "react";
import { createRoot } from "react-dom/client";
import "antd/dist/reset.css";
import "streamdown/styles.css";
import "./styles/globals.css";
import { RouterProvider } from "react-router-dom";

import { AppProviders } from "@/components/layout/app-providers";
import "@/i18n";
import { initAnalytics } from "@/lib/analytics";
import { router } from "@/router";
import { syncMuse2apiChannel } from "@/services/muse2api-sync";

initAnalytics();

// 本地活跃记录：只写本机数据目录，不联网、不含身份信息，失败静默。
// 关闭方式：启动前设置环境变量 CANVAS_USAGE_DISABLED=1。
void fetch("/usage/ping", { method: "POST" }).catch(() => undefined);

// 跑着 Muse2API 且账号可用时，把 Muse 接进渠道，模型下拉里才有 muse-image / muse-video。
// 失败静默：没装 Muse2API 的机器不该看到任何提示。
void syncMuse2apiChannel().catch(() => undefined);

document.body.style.fontFamily = '"SF Pro Display","SF Pro Text","PingFang SC","Microsoft YaHei","Helvetica Neue",sans-serif';

createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <AppProviders>
            <RouterProvider router={router} />
        </AppProviders>
    </React.StrictMode>,
);
