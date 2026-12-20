import { expect, test } from "bun:test";
import { accountStatus, classifyFailure } from "./publication-account-bridge";

test("登录失效优先识别，避免盲目重试", () => {
    expect(classifyFailure(1, "Error: cookie missing or expired", false).kind).toBe("expired");
    expect(classifyFailure(1, "请先登录后再上传", false).kind).toBe("expired");
    expect(classifyFailure(1, "login required", false).kind).toBe("expired");
});

test("超时提示先确认是否已发出，防止重复发布", () => {
    const failure = classifyFailure(-1, "", true);
    expect(failure.kind).toBe("timeout");
    expect(failure.hint).toContain("创作者后台");
});

test("重新扫码时旧会话不能把等待或错误状态覆盖为已连接", () => {
    for (const state of ["waiting", "error", "expired"]) {
        expect(accountStatus("douyin", { state }, true).publishingReady).toBe(false);
    }
    expect(accountStatus("douyin", { state: "connected" }, false).state).toBe("unconnected");
    expect(accountStatus("douyin", { state: "connected" }, true).publishingReady).toBe(true);
});

test("网络中断提示先核对作品", () => {
    expect(classifyFailure(1, "ECONNRESET", false).kind).toBe("transient");
    expect(classifyFailure(1, "request timed out", false).hint).toContain("核对作品");
});

test("未知失败把最后一行日志当原因", () => {
    const failure = classifyFailure(3, "step 1 ok\n上传失败：文件损坏\n", false);
    expect(failure.kind).toBe("unknown");
    expect(failure.hint).toContain("文件损坏");
});

test("分辨平台上传、上传完成和发表待核对", async () => {
    const {publicationStage} = await import("./publication-account-bridge");
    expect(publicationStage("小人正在努力上传视频")).toContain("正在上传");
    expect(publicationStage("视频已经传完啦")).toContain("上传完成");
    expect(publicationStage("已点击发表，等待平台确认")).toContain("等待平台确认");
    expect(classifyFailure(1,"发表后 10s 页面未变化",false).hint).toContain("作品列表");
    expect(classifyFailure(-1,"检测到上传失败",true).hint).toContain("上传失败");
});
test("快手保留最后进度并区分投稿阶段", async () => {
    const {publicationStage} = await import("./publication-account-bridge");
    const ks = "KS_STAGE 上传中 12%\nKS_STAGE 上传中 75%\n小人正在努力上传视频";
    expect(publicationStage(ks)).toContain("75%");
    expect(classifyFailure(1,ks+"\n上传完成超时",false).hint).toContain("75%");
    expect(classifyFailure(1,ks+"\n快手上传检查停止：转码失败",false).hint).toContain("转码失败");
    expect(classifyFailure(1,ks+"\n视频已经传完啦",true).hint).not.toContain("未点击发布");
});
test("发布默认使用可见浏览器，后台模式需显式开启", async () => {
    const { publishBrowserArgs } = await import("./publication-account-bridge");
    const previous = process.env.CANVAS_PUBLISH_HEADLESS;
    delete process.env.CANVAS_PUBLISH_HEADLESS;
    expect(publishBrowserArgs(["douyin", "upload-video"])).toContain("--headed");
    process.env.CANVAS_PUBLISH_HEADLESS = "1";
    expect(publishBrowserArgs(["kuaishou", "upload-video"])).toContain("--headless");
    if (previous === undefined) delete process.env.CANVAS_PUBLISH_HEADLESS;
    else process.env.CANVAS_PUBLISH_HEADLESS = previous;
});
test("跨分块接收 JPEG 封面，原视频字节保持不变", async () => {
    const { saveUpload } = await import("./publication-account-bridge");
    const { mkdtemp, readFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const dir = await mkdtemp(join(tmpdir(),"cover-test-"));
    try {
        const file=join(dir,"test.mp4");
        const req=Object.assign([Buffer.from([255,216]),Buffer.from([255,217,1]),Buffer.from([2,3])],{headers:{"x-cover-bytes":"4"}});
        expect(await saveUpload(req as unknown as import("node:http").IncomingMessage,file)).toBe(3);
        expect([...await readFile(file)]).toEqual([1,2,3]);
        expect([...await readFile(file+".jpg")]).toEqual([255,216,255,217]);
    } finally { await rm(dir,{recursive:true,force:true}); }
});
