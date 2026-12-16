import test from "node:test";
import assert from "node:assert/strict";
import { legacyVideoDays } from "./muse-video-history";
test("历史仅按所选账号视频归集，首次限额后完成的不计入当时数量",()=>{
    const now=new Date(2026,11,16,12);
    const task={kind:"video",account:"a",status:"completed",updated_at:now.getTime()/1000};
    const rows=legacyVideoDays([{...task,updated_at:task.updated_at+3},{...task,kind:"image"},
        {...task,account:"b"},{...task,status:"failed",error:"每日视频生成数量上限",updated_at:task.updated_at+2},task],"a",now);
    assert.deepEqual(rows,[{day:"2026-12-16",success:2,firstLimit:"12:00:02",atLimit:1}]);
});
