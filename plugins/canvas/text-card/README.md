# 文字排版卡节点插件

Infinite Canvas 画布节点插件:把一段文字(或上游文本)排成可导出的标题卡 / 台词卡。

## 功能

- 可手动输入文字,或从上游文本节点自动取文字
- 参数面板实时调节:字号、行距、对齐(左/中/右)、文字色、背景色/透明、描边宽度与颜色
- 工具栏「应用」把排版结果写回本节点,作为图片资源供下游使用
- 工具栏「导出」下载 PNG(1600px 宽,清晰)
- 中英文自动按最大宽度折行,支持手动换行符

样式以 `metadata.textCard` 存储;纯前端 canvas 2D 实现,零外部依赖。

## 构建

```bash
npm install
npm run build      # 产物 dist/text-card.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/text-card.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
