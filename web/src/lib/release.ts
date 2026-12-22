export type ReleaseInfo = {
    version: string;
    date: string;
    items: { type: string; content: string }[];
};

export function parseChangelog(content: string): ReleaseInfo[] {
    const releases = content
        .split(/^## /m)
        .slice(1)
        .map((block) => {
            const [title = "", ...lines] = block.trim().split(/\r?\n/);
            const [, version = title.trim(), date = ""] = title.match(/^(.+?)(?:\s+-\s+(.+))?$/) || [];
            const items: { type: string; content: string }[] = [];
            for (const raw of lines) {
                const line = raw.trim();
                const match = line.match(/^[+-]\s+\[(.+?)\]\s+(.+)$/);
                if (match) {
                    items.push({ type: match[1], content: match[2] });
                    continue;
                }
                // 缺少分类的首条说明也要展示，保留历史多行说明的拼接规则。
                if (!items.length && /^[+-]\s+\S/.test(line)) {
                    items.push({ type: "调整", content: line.replace(/^[+-]\s+/, "") });
                    continue;
                }
                // 续行（缩进的空格被 trim 掉了，这里按「上一行没写完」判断）：
                // 以前只取第一行，一条更新被截成半句，看的人得猜后半段是什么。
                // 续行开头的 "+ " / "- " 只是 Markdown 的列表记号，拼进来会变成「… + 另外…」，要去掉。
                const continuation = line.replace(/^[+-]\s+/, "");
                if (items.length && continuation && !line.startsWith("#")) {
                    const last = items[items.length - 1];
                    last.content = `${last.content}${continuation}`;
                }
            }
            return { version: version.trim(), date: date.trim(), items };
        })
        .filter((release) => release.items.length);

    // 历史上多次发版忘了把「## Unreleased」改成版本号，于是文件里堆了好几个同名块，
    // 弹窗里就会冒出好几条「未发布」，还夹着早就发布过的内容，看着像版本记录乱了。
    // 这里把它们合并成一条放在最前：未发布的东西本来就该只有一栏。
    const unreleased = releases.filter((release) => release.version === "Unreleased");
    if (unreleased.length > 1) {
        return [
            {
                version: "Unreleased",
                date: unreleased.find((release) => release.date)?.date || "",
                items: unreleased.flatMap((release) => release.items),
            },
            ...releases.filter((release) => release.version !== "Unreleased"),
        ];
    }
    return releases;
}
