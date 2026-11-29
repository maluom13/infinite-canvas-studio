/**
 * 视频镜头（景别 / 角度 / 运镜）。
 *
 * 作用：用户选一个镜头，生成时把对应的摄影语言拼进提示词。模型对「中景」
 * 这种词的理解比「拍得近一点」稳定得多，尤其是在批量出多条视频时，
 * 每条指定不同景别，出来的片子才像一个分镜，而不是同一个镜头的复读。
 *
 * 「多镜头轮换」= 每生成一条就换下一个镜头，用来一次产出不同景别的版本。
 */

export type VideoShotGroup = "size" | "angle" | "move";

export type VideoShot = {
    id: string;
    /** 界面上的短标签 */
    label: string;
    /** 英文界面用的短标签 */
    labelEn: string;
    /** 一句话说明，鼠标悬停或选中时显示 */
    hint: string;
    group: VideoShotGroup;
    /** 拼进提示词的摄影语言（中英都给，模型更容易读懂） */
    prompt: string;
};

export const VIDEO_SHOT_AUTO = "auto";
export const VIDEO_SHOT_ROTATE = "rotate";

export const VIDEO_SHOTS: VideoShot[] = [
    { id: "wide", label: "远景", labelEn: "Wide", hint: "主体较小，交代环境与空间", group: "size", prompt: "远景镜头（wide shot），主体在画面中较小，强调环境与空间关系" },
    { id: "full", label: "全景", labelEn: "Full", hint: "人物全身入画，保留环境", group: "size", prompt: "全景镜头（full shot），人物全身入画，保留周围环境" },
    { id: "medium", label: "中景", labelEn: "Medium", hint: "腰部以上，动作与表情兼顾", group: "size", prompt: "中景镜头（medium shot），人物腰部以上，动作与表情兼顾" },
    { id: "close", label: "近景", labelEn: "Close", hint: "胸部以上，突出表情", group: "size", prompt: "近景镜头（close shot），人物胸部以上，突出面部表情" },
    { id: "extreme", label: "特写", labelEn: "Close-up", hint: "聚焦局部细节，背景虚化", group: "size", prompt: "特写镜头（extreme close-up），聚焦局部细节，背景虚化" },
    { id: "overhead", label: "俯拍", labelEn: "High angle", hint: "从高处往下拍", group: "angle", prompt: "俯拍镜头（high angle shot），摄影机从高处向下拍摄" },
    { id: "low", label: "仰拍", labelEn: "Low angle", hint: "从下往上拍，主体显高大", group: "angle", prompt: "仰拍镜头（low angle shot），摄影机从下向上拍摄，主体显得高大" },
    { id: "aerial", label: "航拍", labelEn: "Aerial", hint: "无人机视角俯瞰", group: "angle", prompt: "航拍镜头（aerial shot），无人机视角俯瞰全景" },
    { id: "dutch", label: "斜角", labelEn: "Dutch angle", hint: "画面倾斜，制造不安感", group: "angle", prompt: "斜角镜头（dutch angle），画面倾斜构图，制造紧张感" },
    { id: "dolly-in", label: "推镜", labelEn: "Dolly in", hint: "缓慢靠近主体", group: "move", prompt: "推镜（dolly in），摄影机缓慢靠近主体，画面逐渐收紧" },
    { id: "dolly-out", label: "拉镜", labelEn: "Dolly out", hint: "缓慢后退，展开环境", group: "move", prompt: "拉镜（dolly out），摄影机缓慢后退，逐渐交代周围环境" },
    { id: "pan", label: "摇镜", labelEn: "Pan", hint: "原地水平转动", group: "move", prompt: "摇镜（pan），摄影机原地水平转动，扫过场景" },
    { id: "truck", label: "移镜", labelEn: "Truck", hint: "平行移动，跟随空间", group: "move", prompt: "移镜（truck），摄影机平行移动，带出空间层次" },
    { id: "tracking", label: "跟拍", labelEn: "Tracking", hint: "跟随主体移动", group: "move", prompt: "跟拍镜头（tracking shot），摄影机跟随主体一起移动" },
    { id: "orbit", label: "环绕", labelEn: "Orbit", hint: "围绕主体旋转", group: "move", prompt: "环绕镜头（orbit shot），摄影机围绕主体缓慢旋转" },
    { id: "handheld", label: "手持", labelEn: "Handheld", hint: "轻微晃动，纪实感", group: "move", prompt: "手持镜头（handheld），画面有轻微晃动，纪实风格" },
];

/** 轮换时用的顺序：从远到近，再走角度和运镜，一组下来像一段完整的分镜。 */
export const VIDEO_SHOT_ROTATION = ["wide", "full", "medium", "close", "extreme", "overhead", "low", "aerial", "tracking", "dolly-in", "orbit"];

const ROTATION_KEY = "canvas:video-shot-rotation";
let memoryIndex = 0;

export function findVideoShot(id: string | undefined) {
    return VIDEO_SHOTS.find((shot) => shot.id === id) || null;
}

export function videoShotLabel(id: string | undefined, lang = "zh") {
    const english = lang.toLowerCase().startsWith("en");
    if (!id || id === VIDEO_SHOT_AUTO) return english ? "Auto" : "自动";
    if (id === VIDEO_SHOT_ROTATE) return english ? "Rotate shots" : "多镜头轮换";
    const item = findVideoShot(id);
    if (!item) return english ? "Auto" : "自动";
    return english ? item.labelEn : item.label;
}

function nextRotationIndex() {
    try {
        const raw = window.localStorage.getItem(ROTATION_KEY);
        const index = raw ? Number(raw) : memoryIndex;
        const next = (Number.isFinite(index) ? index : 0) % VIDEO_SHOT_ROTATION.length;
        window.localStorage.setItem(ROTATION_KEY, String(next + 1));
        return next;
    } catch {
        const next = memoryIndex % VIDEO_SHOT_ROTATION.length;
        memoryIndex += 1;
        return next;
    }
}

/**
 * 把镜头写进提示词。
 *
 * - 空 / auto：原样返回
 * - 具体镜头：追加「镜头：…」，不动用户原文
 * - rotate：按固定顺序取下一个，并把这个镜头记进返回值（界面上可以告诉用户这次用了哪个）
 */
export function applyVideoShot(prompt: string, shot: string | undefined): { prompt: string; shot: string } {
    const id = (shot || "").trim();
    if (!id || id === VIDEO_SHOT_AUTO) return { prompt, shot: VIDEO_SHOT_AUTO };
    if (id === VIDEO_SHOT_ROTATE) {
        const picked = VIDEO_SHOT_ROTATION[nextRotationIndex()];
        const item = findVideoShot(picked);
        return { prompt: item ? `${prompt}\n\n镜头：${item.prompt}` : prompt, shot: picked };
    }
    const item = findVideoShot(id);
    return item ? { prompt: `${prompt}\n\n镜头：${item.prompt}`, shot: item.id } : { prompt, shot: VIDEO_SHOT_AUTO };
}
