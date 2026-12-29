import test from "node:test";
import assert from "node:assert/strict";
import { museVideoMeta, museVideoPollAttempts } from "./muse-video-delivery";

test("本机 Muse 模型不依赖通道地址，长视频与其他模型沿用原规则", () => {
    assert.equal(museVideoPollAttempts("muse2api-local::muse-video", 6), 360);
    assert.equal(museVideoPollAttempts("muse-video", "15"), 360);
    assert.equal(museVideoPollAttempts("muse-video", 20), 780);
    assert.equal(museVideoPollAttempts("other-video", 6), undefined);
});

test("仅对匹配的完整文件复用实际时长，不把缺失的尺寸当成封面尺寸", () => {
    const blob = new Blob(["1234"], { type: "video/mp4" });
    const result = { kind: "video", bytes: 4, actual_seconds: 9 };
    assert.deepEqual(museVideoMeta(result, blob), { durationMs: 9000 });
    assert.deepEqual(museVideoMeta({ ...result, width: 1280, height: 720 }, blob), { width: 1280, height: 720, durationMs: 9000 });
    assert.equal(museVideoMeta({ ...result, actual_seconds: NaN }, blob), undefined);
    assert.equal(museVideoMeta({ ...result, bytes: 6 }, blob), undefined);
    assert.equal(museVideoMeta({ ...result, kind: "image" }, blob), undefined);
    assert.equal(museVideoMeta(result), undefined);
});
