import test from "node:test";
import assert from "node:assert/strict";
import { formatApiError, toChineseErrorMessage } from "./api-error";

test("视频服务异常区分提交、查询和本地保存失败", () => {
    assert.match(formatApiError(500, "Internal Server Error", "", "submit"), /避免重复提交/);
    assert.match(formatApiError(502, "Bad Gateway", "", "query"), /继续查询原任务/);
    const detail = "视频任务保存失败，尚未发送给 Muse。";
    assert.equal(formatApiError(503, { detail }, "", "submit"), detail);
    assert.doesNotMatch(formatApiError(500, "Internal Server Error", ""), /Internal/);
});

test("常见浏览器和 Codex 重连错误全部显示中文", () => {
    assert.match(toChineseErrorMessage("fetch failed"), /网络请求失败/);
    assert.match(toChineseErrorMessage("ERROR: Reconnecting... 2/5"), /网络连接中断/);
    assert.match(toChineseErrorMessage("error_during_execution"), /外接智能体执行失败/);
    assert.match(toChineseErrorMessage("module video_daily has no attribute weekly_video_limit"), /组件版本不一致/);
    assert.match(toChineseErrorMessage("First input link main parameters do not match the corresponding second input link xfade parameters"), /分辨率或画幅不一致/);
    assert.match(toChineseErrorMessage("Could not open encoder before EOF"), /编码器启动失败/);
});
