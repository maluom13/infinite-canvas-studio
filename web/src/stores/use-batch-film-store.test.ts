import test from "node:test";
import assert from "node:assert/strict";
import { allMuseVideoLimited, createBatchFilmStore, loadPersistedQueue } from "./use-batch-film-store";

test("队列只按可用账号的当日视频限额待机", () => {
    const day = "2026-12-18";
    const ready = {enabled:true, ready:true};
    const limited = {...ready, videoDays:[{day, firstLimit:"12:34"}]};
    assert.equal(allMuseVideoLimited([limited, {...ready,enabled:false}],day), true);
    assert.equal(allMuseVideoLimited([limited,ready],day), false);
    assert.equal(allMuseVideoLimited([limited],"2026-12-19"), false);
    assert.equal(allMuseVideoLimited([{...ready, ready:false}],day), false);
});

test("队列按画布隔离，重新打开保留配置，清空不影响旧记录", () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis,"localStorage");
    const data = new Map<string,string>();
    Object.defineProperty(globalThis,"localStorage",{configurable:true,value:{
        getItem:(k:string)=>data.get(k) ?? null,
        setItem:(k:string,v:string)=>data.set(k,v),
    }});
    try {
        const a = createBatchFilmStore("a").getState();
        const [item] = a.enqueue([{title:"A",mode:"story",genre:"auto",ratio:"1:1",visualStyle:"realistic",segments:1,shotSeconds:6,
            characters:[{id:"1",name:"甲",desc:"",nodeId:"charlib:abc"}]}]);
        data.set("lingjing.batch.film.queue.v1",JSON.stringify([item]));
        assert.equal(createBatchFilmStore("b").getState().items.length,0);
        assert.deepEqual(createBatchFilmStore("a").getState().items,[item]);
        a.clearAll();
        assert.deepEqual(loadPersistedQueue(),[item]);
    } finally {
        if (previous) Object.defineProperty(globalThis,"localStorage",previous);
        else Reflect.deleteProperty(globalThis,"localStorage");
    }
});
