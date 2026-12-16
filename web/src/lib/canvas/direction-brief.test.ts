import assert from "node:assert/strict";
import test from "node:test";
import {directionBrief,shotWarnings} from "./direction-brief";
import {buildProductKeyframePrompt,buildProductTvcDirectorPrompt} from "./product-tvc";
import {buildDirectorPlanPrompt} from "./auto-short-film";
import {museMotion} from "./muse-motion";

test("题材决定镜头，物料不照搬示例",()=>{
    const brief=buildProductTvcDirectorPrompt({productName:"亚麻衬衣",sellingPoints:"织纹",tone:"fresh",visualStyle:"realistic",ratio:"9:16",segments:3,category:"apparel",shotSeconds:15});
    assert.ok(brief.includes(directionBrief("product",15)));
    assert.doesNotMatch(brief,/挂件随包带|第一镜俯拍/);
    assert.ok(buildDirectorPlanPrompt("山谷无人，雾气散去",3,"auto",10).includes(directionBrief("story",10)));
    assert.match(directionBrief("music",6),/音色/);
});

test("摄影方案与镜头目的传入首帧和视频",()=>{
    const filmStyle="树影投在墙面，窗光从右侧扫过织纹";
    const shot={title:"袖口",prompt:"【起始画面】卷起的袖口露出双线缝边。",beatRole:"跟着折痕找到缝线"};
    const text=buildProductKeyframePrompt({filmStyle,shot,productName:"衬衣",sellingPoints:"麻",index:0,total:3,ratio:"9:16",tone:"fresh",visualStyle:"realistic"});
    assert.ok(text.includes(filmStyle));
    const video=museMotion({prompt:"以输入首帧直接起拍",purpose:shot.beatRole,index:0,total:3,take:1,seconds:15,automatic:true});
    assert.ok(video.includes(shot.beatRole));
    assert.doesNotMatch(video,/开场让观众认清商品/);
});

test("区分镜头运动与画内运动，检查重复的动作",()=>{
    const prompt="0-5秒：袖口向上卷起，露出一截浅色缝边。";
    assert.equal(shotWarnings([{prompt},{prompt:prompt.replace("0-5","0-6")}]).length,1);
    assert.equal(shotWarnings([{cameraMove:"固定机位",prompt:"镜头缓慢推近"}]).length,1);
    assert.deepEqual(shotWarnings([{cameraMove:"固定机位",prompt:"人物向前走近镜头"}]),[]);
});
