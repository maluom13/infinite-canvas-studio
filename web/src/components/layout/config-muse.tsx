import { ConfigMuse2api } from "./config-muse2api";

/**
 * 配置里的 Muse 面板。
 *
 * 以前这里挂了两套：闭源 MuseCanvas 的旧面板（弹出登录窗口、代理端口、协议状态）
 * 和 Muse2API 的新面板，靠「18610 有没有在跑」二选一。问题是客户把 muse2api 目录
 * 一删，探测就失败，面板立刻退回旧那套——用户看到的是完全不同的界面，以为换了软件。
 *
 * MuseCanvas 已经不在分发里了，旧面板留着只会误导。现在只有一套：缺什么就在面板里
 * 给出「一键安装 / 启动服务 / 重新检测」，不再有第二副面孔。
 */
export function ConfigMuse() {
    return (
        <section className="space-y-5 py-2">
            <ConfigMuse2api />
        </section>
    );
}
