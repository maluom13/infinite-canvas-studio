/**
 * 本地真人音色（CosyVoice2）预热。
 *
 * 这个模型首次合成要先加载约 3GB 权重，冷启动 40 多秒，画布上就是干转圈。
 * 所以进画布时在后台先把它拉起来：等用户写完稿子点生成，模型通常已经热了。
 *
 * 只在用本地真人音色、且在本机打开画布时才预热；用 Edge 或第三方语音渠道不占这份显存。
 */

let warming = false;

export function warmLocalVoice(audioModel: string) {
    if (warming) return;
    try {
        const { protocol, hostname, origin } = window.location;
        if (!/^https?:$/.test(protocol)) return;
        if (!["localhost", "127.0.0.1", "[::1]", "0.0.0.0"].includes(hostname)) return;
        // audioModel 形如 local-cosy-tts::cosyvoice2
        if (!/cosy/i.test(audioModel || "")) return;
        warming = true;
        void fetch(`${origin}/tts/warm`, { method: "POST", cache: "no-store" })
            .then(() => {
                // 预热请求很快就返回（真正加载在后台），放开标记，
                // 页面重新可见时还能再叫一次，把闲置退出的模型重新拉起来
                warming = false;
            })
            .catch(() => {
                warming = false;
            });
    } catch {
        /* 非浏览器环境（测试）跳过 */
    }
}
