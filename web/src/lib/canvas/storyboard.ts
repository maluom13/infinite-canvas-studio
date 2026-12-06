/**
 * 分镜表 → 可执行镜头列表。
 *
 * 用户画布里的分镜表是普通 markdown 表格（| # | 时长 | 景别 | 运镜 | 画面内容 | 台词/音效 |），
 * 这里按表头名字认列，不依赖列的顺序；表头认不出来就返回空数组，由调用方提示。
 */
export type StoryboardShot = {
    /** 表里第一列的编号，缺省用行号 */
    index: string;
    duration: string;
    shotSize: string;
    camera: string;
    action: string;
    audio: string;
};

const HEADER_ALIASES: Record<keyof Omit<StoryboardShot, "index">, string[]> = {
    duration: ["时长", "duration", "length"],
    shotSize: ["景别", "shot", "shot size", "镜头"],
    camera: ["运镜", "camera", "camera movement", "机位"],
    action: ["画面内容", "action", "画面", "content", "描述"],
    audio: ["台词", "音效", "台词/音效", "audio", "sound", "音乐"],
};

function splitRow(line: string): string[] {
    const cells = line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|");
    return cells.map((cell) => cell.trim());
}

function matchColumn(header: string): keyof Omit<StoryboardShot, "index"> | "index" | null {
    const text = header.toLowerCase().replace(/\s+/g, " ");
    if (/^#?$|序号|镜号|编号|no\.?$|index/i.test(text)) return "index";
    for (const [key, aliases] of Object.entries(HEADER_ALIASES) as [keyof Omit<StoryboardShot, "index">, string[]][]) {
        if (aliases.some((alias) => text.includes(alias.toLowerCase()))) return key;
    }
    return null;
}

export function parseStoryboardMarkdown(content: string): StoryboardShot[] {
    const lines = String(content || "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line.startsWith("|"));
    if (lines.length < 3) return [];
    const header = splitRow(lines[0]).map(matchColumn);
    // 至少要认出"画面内容"，否则这张表不是分镜表
    if (!header.includes("action")) return [];
    const shots: StoryboardShot[] = [];
    for (const line of lines.slice(1)) {
        const cells = splitRow(line);
        if (!cells.length || cells.every((cell) => /^:?-{2,}:?$/.test(cell))) continue; // 分隔行
        const shot: StoryboardShot = { index: String(shots.length + 1), duration: "", shotSize: "", camera: "", action: "", audio: "" };
        cells.forEach((cell, column) => {
            const key = header[column];
            if (!key) return;
            (shot as Record<string, string>)[key] = cell;
        });
        if (!shot.action || shot.action === "-") continue;
        shots.push(shot);
    }
    return shots;
}

/** 把一行分镜写成一条生图提示词：摄影语言在前，动作在后。 */
export function shotToPrompt(shot: StoryboardShot) {
    const head = [shot.shotSize, shot.camera ? `${shot.camera}机位` : "", shot.duration ? `${shot.duration}` : ""].filter(Boolean).join("，");
    return `${head ? `${head}。` : ""}${shot.action}`;
}
