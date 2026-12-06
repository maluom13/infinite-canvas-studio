# 提示词拼接节点插件

Infinite Canvas 画布节点插件:把多个上游文本节点按一个可编辑模板拼成一条提示词,结果作为文本资源向下游生成节点输出。

## 模板语法

- `{{1}}` `{{2}}` … 引用「第 N 个上游文本」(从 1 起)
- `{{all}}` 追加所有上游原文(换行分隔)

默认模板 `{{1}}, {{2}}`。双击节点编辑模板。

## 构建

```bash
npm install
npm run build      # 产物 dist/prompt-compose.js,并同步到 web/public/plugins/prompt-compose.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/prompt-compose.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
