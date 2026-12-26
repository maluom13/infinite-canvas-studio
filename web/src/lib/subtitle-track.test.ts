import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SUBTITLE_APPEARANCE } from "./subtitle-appearance";
import { applySubtitleTextEdits, prepareEditableSubtitleCues, renderEditableSubtitleTrack, validateEditableSubtitleCues, type EditableSubtitleTrack } from "./subtitle-track";
import { collectMediaStorageKeys } from "./media-storage-keys";

const cues=[{start:0,end:2,text:"错字校队",secondaryText:"테스트"},{start:2,end:4,text:"下一句"}];
const track:EditableSubtitleTrack={source:{nodeId:"original",storageKey:"video:original",width:1920,height:1080},cues,appearance:{...DEFAULT_SUBTITLE_APPEARANCE},ratio:"keep",targetLanguage:"简体中文",secondaryLanguage:"韩语"};
test("校对只修改选中的字幕内容，双语对应、起止时间、原稿均保留",()=>{
 const edited=applySubtitleTextEdits(cues,[{index:0,text:"错字校对",secondaryText:"자막 테스트"}]);
 assert.deepEqual(edited.map(c=>[c.start,c.end]),cues.map(c=>[c.start,c.end]));assert.equal(edited[0].text,"错字校对");assert.equal(edited[0].secondaryText,"자막 테스트");assert.equal(cues[0].text,"错字校队");assert.equal(edited[1].text,cues[1].text);
 const second=applySubtitleTextEdits(edited,[{index:0,text:"再次校对"}]);assert.equal(second[0].secondaryText,"자막 테스트");assert.equal(second[0].text,"再次校对");
 assert.deepEqual(applySubtitleTextEdits(edited,[{index:1,remove:true}]),[edited[0]]);assert.throws(()=>applySubtitleTextEdits(edited,[{index:9,text:"非现有字幕"}]));assert.throws(()=>validateEditableSubtitleCues([{start:0,end:1,text:""}]));
 assert.ok(collectMediaStorageKeys({metadata:{storageKey:"video:rendered",subtitleTrack:track}}).has("video:original"));
});
test("短句生成保存实际分段，双语不各自重切，编辑时不改变时间",()=>{
 const original=[{start:0,end:5,text:"先说清楚第一句话，然后再说第二句话，最后结束。"}];const split=prepareEditableSubtitleCues(original,"short",{...DEFAULT_SUBTITLE_APPEARANCE,maxChars:8});assert.ok(split.length>1);assert.equal(split[0].start,0);assert.equal(split.at(-1)?.end,5);assert.deepEqual(prepareEditableSubtitleCues(cues,"short",DEFAULT_SUBTITLE_APPEARANCE),cues);
});
test("再次烧录仅将校对后的字幕和无字幕原片发给本地渲染接口，不再次识别或翻译",async()=>{
 const originalFetch=globalThis.fetch;let calls=0;
 try{
  globalThis.fetch=(async (url,init)=>{calls++;assert.equal(url,"/local-subtitle");const form=init?.body as FormData;assert.equal(form.get("pace"),"whole");assert.equal(form.get("ratio"),"keep");assert.equal(await (form.get("video") as Blob).text(),"original video");const parsed=JSON.parse(String(form.get("cues")));assert.equal(parsed[0].text,"校对完成");assert.equal(parsed[0].secondaryText,"테스트");assert.equal(parsed[0].start,0);assert.equal(parsed[0].end,2);return new Response("rendered video",{headers:{"X-Video-Width":"1920","X-Video-Height":"1080"}});}) as typeof fetch;
  const fixed=applySubtitleTextEdits(cues,[{index:0,text:"校对完成"}]);const result=await renderEditableSubtitleTrack(new Blob(["original video"],{type:"video/mp4"}),{...track,cues:fixed});assert.equal(await result.output.text(),"rendered video");assert.equal(result.width,1920);assert.equal(result.height,1080);assert.equal(calls,1);
 }finally{globalThis.fetch=originalFetch;}
});
