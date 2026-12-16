/** Shared by all three director requests. Keep planning instructions out of the media prompt. */
export function directionBrief(mode: "story"|"product"|"music", seconds:number) {
    const purpose = {
        story:"从人物此刻想做却还没做到的事出发。先让观众看见选择，再看见代价。没有人物的题材用环境变化讲清因果，不凭空安排演员。",
        product:"从这件实物独有的形态或使用行为选一个视觉主题。先让画面提出一个问题，再给出可见证据，最后让观众记住它的轮廓。主体是生物时以行为和环境关系为线索。",
        music:"从音乐里选一个反复出现的音色，把它对应到一个可见动作或形状。下一次出现时改变距离、速度或空间关系，让副歌有累积后的释放。",
    };
    return [
        "【全片摄影方案】"+purpose[mode],
        "先想清最后一个让观众记住的画面，再倒推前面的镜头。把本片独有的视觉线索、主光来自哪里、暗部如何保留层次、主色和一处点色写进 style。以参考图及用户指定风格为准，后续每镜沿用。",
        "每镜起始画面写清视线先落在哪里，哪条边缘把主体从背景分开，哪一处留空给动作进入。按材质写可见光感，如粗糙面散开亮度、光滑面映出窄亮边。只选眼前真实存在的细节。",
        "每镜只回答一个新问题。写出触发动作、接触处的变化、最终落点。镜头移动必须能揭示原本看不到的信息，写明从哪里到哪里；主体动作已清楚时让摄影机静止。声音先后和画面接触点对应。",
        seconds===15?"长镜头靠动作的起因、过程和余波支撑时间，中段必须出现新的可见信息。保持同一条运动路径，避免单纯慢推或静置到结束。":"按实际时长删减动作，先让主动作完整发生，再保留短暂余韵。",
        "输出前逐镜检查：删掉某镜若不影响理解，就改写它。相邻镜以同一视线、形状、运动方向或声音接起来。删去无法拍到的形容词、无来源的光效、无关陈设和重复运镜。只提交检查后的 JSON。",
    ].join("\n");
}

export function shotWarnings(shots:ReadonlyArray<{prompt:string;cameraMove?:string}>) {
    const seen = new Map<string,number>();
    const warnings:string[]=[];
    shots.forEach(({prompt,cameraMove},i)=>{
        const beats = prompt.split(/\r?\n/).filter(line=>/^\s*(?:\d+(?:\.\d+)?\s*[-~至–]|起势|推进[：:]|收束)/.test(line));
        const action=(beats.length?beats.join(""):prompt)
            .replace(/\d+(?:\.\d+)?\s*[-~至–]\s*\d+(?:\.\d+)?秒|\[[^\]]*\]|[\s，。；：]/g,"");
        if(action.length>=12){
            const prev=seen.get(action);
            if(prev!==undefined) warnings.push("第 "+(prev+1)+" 镜和第 "+(i+1)+" 镜的动作描述相同，可能生成重复画面。");
            else seen.set(action,i);
        }
        if(/^(固定|静止|锁定机位)/.test(cameraMove||"") && /(?:摄影机|镜头|机位)(?:平稳|缓缓|缓慢|轻轻|逐渐|向前|向后)*(?:推近|后拉|拉远|横移|环绕|跟拍)/.test(prompt))
            warnings.push("第 "+(i+1)+" 镜同时要求固定机位和移动摄影机。");
    });
    return warnings;
}
