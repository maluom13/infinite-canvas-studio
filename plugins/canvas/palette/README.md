# 色板提取节点插件

Infinite Canvas 画布节点插件:从图片提取主色调色板。

## 功能

- 自动读取上游图片节点,也支持本地上传
- 用 k-means 聚类提取主色调色板,颜色数可在 2~12 之间调节
- 底部显示色块(宽度按占比),点击色块复制 HEX,悬停显示占比
- 工具栏「提取」重新计算,「导出」把色板画成一张预览图下载

提取结果以 `metadata.swatches` 存储;纯前端 canvas 实现,零外部依赖。

## 构建

```bash
npm install
npm run build      # 产物 dist/palette.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/palette.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
