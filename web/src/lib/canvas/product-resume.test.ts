import assert from "node:assert/strict";
import test from "node:test";
import { CanvasNodeType as T, type CanvasNodeData, type CanvasConnection } from "@/types/canvas";
import { productBatches, resumeState } from "./product-resume";

function fixture() {
    const nodes:CanvasNodeData[]=[], edges:CanvasConnection[]=[];
    function add(id:string,type:T,parent:string,metadata:CanvasNodeData["metadata"]){
        nodes.push({id,type,title:id,metadata,position:{x:0,y:0},width:100,height:100});
        if(parent) edges.push({id,fromNodeId:parent,toNodeId:id});
    }
    add("source",T.Image,"",{content:"original"});
    for(let i=6;i>=1;i--){
        add("frame"+i,T.Image,"source",{prompt:"第"+i+"/6镜",content:i===4?"":"still"});
        add("cfg"+i,T.Config,"frame"+i,{requiresProductFrame:true});
        if(i<4) add("video"+i,T.Video,"cfg"+i,{content:"clip"});
    }
    return {nodes,edges,read:()=>productBatches(nodes,edges)};
}
test("旧六镜任务只补第4张图和缺失视频",()=>{
    const {read}=fixture();
    const state=resumeState(read()[0]);
    assert.deepEqual(state.frames.map(s=>s.index),[4]);
    assert.deepEqual(state.missing.map(s=>s.index),[4,5,6]);
    assert.equal(state.busy,false);
});
test("补过的图保留，活跃视频阻止重复提交",()=>{
    const g=fixture().read()[0];
    g[3].frame.metadata={content:"fixed"};
    g[4].videos.push({...g[0].videos[0],metadata:{status:"loading"}});
    assert.equal(resumeState(g).frames.length,0);
    assert.equal(resumeState(g).busy,true);
    g.forEach(s=>s.videos=[g[0].videos[0]]);
    assert.equal(resumeState(g).missing.length,0);
});
test("断线及重复镜号不能拼成完整批次",()=>{
    const {nodes,edges,read}=fixture();
    nodes.push({...nodes.find(n=>n.id==="cfg3")!});
    assert.equal(read().length,0);
    nodes.pop();
    edges.splice(edges.findIndex(e=>e.toNodeId==="cfg6"),1);
    assert.equal(read().length,0);
});
