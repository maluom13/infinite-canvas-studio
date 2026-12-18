import test from "node:test";
import assert from "node:assert/strict";
import { allMuseVideoLimited } from "./use-batch-film-store";

test("队列只按可用账号的当日视频限额待机", () => {
    const day = "2026-12-18";
    const ready = {enabled:true, ready:true};
    const limited = {...ready, videoDays:[{day, firstLimit:"12:34"}]};
    assert.equal(allMuseVideoLimited([limited, {...ready,enabled:false}],day), true);
    assert.equal(allMuseVideoLimited([limited,ready],day), false);
    assert.equal(allMuseVideoLimited([limited],"2026-12-19"), false);
    assert.equal(allMuseVideoLimited([{...ready, ready:false}],day), false);
});
