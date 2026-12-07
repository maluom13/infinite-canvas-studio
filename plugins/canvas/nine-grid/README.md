# 九宫格切图节点插件

Infinite Canvas 画布节点插件:把一张图切成 N×M 网格,各块分别输出。

## 功能

- 自动读取上游图片节点,也支持本地上传
- 参数面板调行数/列数(1~10)与间距,一键预设 3×3 / 2×2 / 竖 1×3 / 横 3×1
- 图片上实时叠加网格线预览
- 工具栏「切分」按网格切分并在节点下方生成多个图片节点(可继续编辑/生成)
- 工具栏「导出全部」逐个下载所有切块 PNG

网格配置以 `metadata.nineGrid` 存储;纯前端 canvas 实现,零外部依赖。

## 构建

```bash
npm install
npm run build      # 产物 dist/nine-grid.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/nine-grid.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
