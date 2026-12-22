import test from "node:test";
import assert from "node:assert/strict";
import { toChineseErrorMessage } from "./api-error";

test("常见浏览器和 Codex 重连错误全部显示中文", () => {
    assert.match(toChineseErrorMessage("fetch failed"), /网络请求失败/);
    assert.match(toChineseErrorMessage("ERROR: Reconnecting... 2/5"), /网络连接中断/);
    assert.match(toChineseErrorMessage("error_during_execution"), /外接智能体执行失败/);
    assert.match(toChineseErrorMessage("module video_daily has no attribute weekly_video_limit"), /组件版本不一致/);
});
