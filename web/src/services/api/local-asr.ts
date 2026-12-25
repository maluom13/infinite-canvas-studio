/** 与录音或读取素材并行。预热不传音频，失败时仍可正常提交转写。 */
export function warmLocalDictation() {
    void fetch("/local-asr/warmup", {
        method: "POST",
        headers: { "X-Canvas-Local": "1" },
    }).catch(() => undefined);
}
