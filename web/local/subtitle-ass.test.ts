import assert from "node:assert/strict";
import test from "node:test";
import { buildSubtitleAss } from "./subtitle-ass";
import { normalizeSubtitleAppearance, wrapSubtitleLines } from "../src/lib/subtitle-appearance";
const cues=[{start:1,end:3,text:"我的朋友，今天的故事开始了。",secondaryText:"안녕하세요, 테스트입니다."}];
test("每行字数可独立限制，主副字幕保留原文和对齐时间",()=>{
 const result=buildSubtitleAss(cues,1920,1080,{maxChars:6,secondaryMaxChars:8});
 const rows=result.rowsByCue[0];
 assert.ok(rows.length>2); assert.ok(rows.every(row=>Array.from(row.text).length <= (row.family==="Malgun Gothic"?8:6)));
 assert.ok(result.ass.includes("0:00:01.00,0:00:03.00"));
 assert.ok(result.ass.includes("Malgun Gothic")); assert.ok(result.fontFiles.includes("malgun.ttf"));
 assert.ok(wrapSubtitleLines("Hello friend, how are you?",8).every(s=>Array.from(s).length<=8));
});
test("底部和顶部/中间定位独立于底框，主副字号、字体均可独立调整",()=>{
 const raw={fontSize:40,secondaryFontSize:28,font:"kai" as const,secondaryFont:"malgun" as const,margin:2};
 const bottom=buildSubtitleAss(cues,1920,1080,raw), top=buildSubtitleAss(cues,1920,1080,{...raw,position:"top"}), middle=buildSubtitleAss(cues,1920,1080,{...raw,position:"middle"});
 const a=bottom.rowsByCue[0],b=top.rowsByCue[0],c=middle.rowsByCue[0];
 assert.equal(a.at(-1)?.y,1058); assert.ok(b[0].y<150); assert.ok(c[0].y<b[0].y+560&&c[0].y>b[0].y); assert.equal(a[0].size,40); assert.equal(a.at(-1)?.size,28);
 assert.equal(a[0].family,"KaiTi"); assert.equal(a.at(-1)?.family,"Malgun Gothic");
 const box=buildSubtitleAss(cues,1920,1080,{...raw,style:"bar"}); assert.deepEqual(box.rowsByCue,bottom.rowsByCue); assert.ok(box.ass.includes("100,100,0,0,3,")); assert.ok(bottom.ass.includes("100,100,0,0,1,"));
});
test("竖屏按短边计算字号，边距不越界，字幕文本不能注入 ASS 指令",()=>{
 const portrait=buildSubtitleAss([{start:0,end:1,text:"{\\pos(0,0)}"}],1080,1920,{fontSize:50,position:"bottom",margin:4}); assert.equal(portrait.rowsByCue[0][0].size,50); assert.ok(portrait.rowsByCue[0][0].y<1920); assert.ok(!portrait.ass.includes("{\\pos(0,0)}"));
 const normalized=normalizeSubtitleAppearance({margin:999,fontSize:999,maxChars:-1}); assert.equal(normalized.margin,25); assert.equal(normalized.fontSize,100); assert.equal(normalized.maxChars,6);
});
