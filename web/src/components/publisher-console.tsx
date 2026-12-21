import { useState } from "react";
import { App, Button } from "antd";
import { canSubmit, openPublisherConsole, type PublicationPlatform, type PublisherStatus } from "@/services/api/publication";

export function PublisherConsole({ platform, account, disabled, refresh }: {
    platform: PublicationPlatform; account?: PublisherStatus; disabled?: boolean; refresh: () => void;
}) {
    const { message } = App.useApp();
    const [opening, setOpening] = useState(false);
    const review = async () => {
        setOpening(true);
        try {
            await openPublisherConsole(platform);
            message.info("请在独立 Edge 窗口核对作品列表和审核状态，核对后关闭窗口。");
        } catch (error) {
            message.error(error instanceof Error ? error.message : "打开失败，请检查本机发布服务");
        } finally {
            setOpening(false);
            refresh();
        }
    };
    return <Button size="small" loading={opening} disabled={disabled || !canSubmit(account)} onClick={review}
        title="用本机已保存的登录会话打开独立 Edge 窗口，不会自动投稿">
        {account?.state === "reviewing" ? "核对窗口已打开" : "浏览器核对"}
    </Button>;
}
