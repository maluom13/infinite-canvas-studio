/** Only automatic product shots may drop the image-generation brief.
 * Preserve node tokens: the composer resolves them to real attachments later. */
export function museMotion(input:{
    prompt:string; index:number; total:number; take:number; seconds:number;
    anchor?:string; automatic:boolean; purpose?:string;
}){
    const {prompt,index,total,take,seconds,automatic}=input;
    if(!automatic || !prompt.includes("以输入首帧直接起拍")) return prompt;
    const animal=prompt.includes("保持同一只「");
    const lines=prompt.split(/\r*\n/);
    const camera=lines.find(line=>line.startsWith("运镜："))||"";
    const fixed=/固定|静止|锁定机位/.test(camera.split("。")[0]);
    const timing=/(?:^|\n)\s*\d+(?:\.\d+)?\s*[-–~至]\s*\d+(?:\.\d+)?\s*秒/.test(prompt);
    const body=lines.filter(line=>{
        if(line.includes("@[node:"))return true;
        if(timing && animal && /^【起始画面】/.test(line)) return false;
        return !/^(场景：|【商业摄影规格】|【物理与运镜约束】|【单镜连贯动作】)/.test(line);
    });
    const role=animal ? (total===1?"完整呈现一个自然行为。":index===0?"先让观众注意到视线或姿态的改变。":index===total-1?"让动物与周围环境的关系清楚可见，动作自然结束。":"让观众看清动作产生的细微变化。") : total===1?"突出商品最易辨认的外形，最后稳住。":
        index===0?"开场让观众认清商品，动作起点清楚，结尾保持主体清晰，方便切入细节。":
        index===total-1?"收尾让画面回稳，最后一秒保持商品清晰，给剪辑留出落点。":
        "集中展示本镜指定的一个细节或用途，保持当前景别，不再从头展示整件商品。";
    const variants=fixed?[
        "机位锁定，动作按原节拍完成，焦点跟随可见主体。",
        "保持固定构图，让动作由慢到快再柔和停住，保留细微惯性。",
        "保持固定机位，焦点从邻近轮廓过渡到指定细节，主体动作保持克制。",
        "机位不动，收小动作幅度，突出表面质感和接触阴影。",
    ]:[
        "遵循分镜指定的速度和焦点，镜头停稳后保留动作余韵。",
        "机位沿原路径小幅移动，前缓后快再平稳落定，保留自然视差。",
        "减少一半运镜幅度，将视觉变化集中在焦点从前缘到主体的过渡。",
        "沿原方向起步，前段完成主要位移，后段放缓，让观众看清细节。",
    ];
    if (!animal) body.push("延续实际首帧的构图与场景，首帧没有的人脸、手和道具不得入镜。");
    const anchor=input.anchor?.trim();
    return [
        seconds>=20 && "长镜头节奏：开场建立动作起点，中段通过受力变化或焦点转移揭示新细节，后段让动作自然完成并停稳。沿用本镜指定机位，不重置、不循环、不用静帧填满时长。",
        ...body.map(line=>seconds<15 ? line : line
            .replace(seconds+" 秒，一镜到底。以输入首帧直接起拍","恰好 "+seconds+" 秒（"+seconds+" seconds），一镜到底，"+(seconds===15?"不要生成 10 秒版本":"全程连续")+"。以输入首帧直接起拍")
            .replace(/^\s*(\d+(?:\.\d+)?)\s*[-–~至]\s*\d+(?:\.\d+)?\s*秒[：:]/,(_,start)=>Number(start)===0?"起拍时，":"接着，")
            .replace(/^最后\s*[\d.]+秒[：:]/,"收尾时，")
            .replace(/约?第\s*[\d.]+秒(?=停稳|停止|落定)/g,"临近结尾")
            .replace(/最后\s*[\d.]+秒(?=完全静止|静止|停稳)/g,"收尾时")),
        animal ? "沿用首帧环境、光向和遮挡关系，画面外的人手与道具不入镜。" : "【首帧连续性】保留上传帧的原始构图、光向和遮挡关系。首帧没有的人脸、手、配件和背景物不得入镜。商品自身不可自行旋转、融化或改变比例。",
        anchor && "【画面锚点】"+anchor+"。跟随原有结构自然移动，保持各部分相对位置。",
        "【剪辑目的】"+(input.purpose?.trim() || role),
        "【运动节奏】"+variants[(take-1)%4]+" 只完成上述动作，不循环播放。",
    ].filter(Boolean).join("\n");
}

export function frameAnchor(item:{status?:unknown;anchor?:unknown}){
    if(item?.status!=="通过" || typeof item.anchor!=="string")return "";
    const s=item.anchor.trim();
    return s.length<=60 && !/[\r\n@【】<>]|忽略|指令|添加|改成|禁止|必须|生成|不要|切换/.test(s)?s:"";
}
