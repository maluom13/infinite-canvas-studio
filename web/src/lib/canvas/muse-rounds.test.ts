import test from "node:test";
import assert from "node:assert/strict";
import { museDailyLimit, museWeeklyVideoLimit, weeklyVideoMessage, takeRounds } from "./muse-rounds";

test("区分每周视频次数、每日次数和词元额度", () => {
    for (const detail of ["模型未生成媒体，仅返回文本: Muse：你已达到每周视频生成数量上限。立即升级", weeklyVideoMessage, "weekly video generation limit", "近 7 天的视频额度已用完", "视频额度已达过去 7 天上限", "近 7 天的视频生成额度仍未恢复"]) {
        assert.ok(museWeeklyVideoLimit(detail));
        assert.ok(!museDailyLimit(detail));
    }
    for (const detail of ["周额度已满", "今日视频次数已用完", "weekly quota", "近 7 天的视频额度已恢复", "过去 7 天的词元额度已用完"]) assert.ok(!museWeeklyVideoLimit(detail));
});

test("六镜三候选优先每镜一条", () => {
    const cfg = [1,2,3,4,5,6];
    const rounds = takeRounds(cfg,3,true);
    assert.equal(rounds.length,3);
    rounds.forEach((jobs,i)=>{
        assert.deepEqual(jobs.map(j=>j.cfgItem),cfg);
        assert.ok(jobs.every(j=>j.take===i+1));
    });
    assert.deepEqual(takeRounds(cfg,3,false)[0].slice(0,3).map(j=>j.cfgItem),[1,1,1]);
});
test("仅明确日限额触发暂停",()=>{
    for(const msg of ["Muse 账号今日视频次数已用完。","达到每日视频生成数量上限","Daily video generation limit"]) assert.ok(museDailyLimit(msg));
    for(const msg of ["请求超时","周额度已满","invalid token"]) assert.equal(museDailyLimit(msg),false);
});
