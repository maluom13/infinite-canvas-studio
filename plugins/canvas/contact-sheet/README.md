# 分镜总览板节点插件

Infinite Canvas 画布节点插件:把所有上游图片节点按网格铺成一张「联系表(contact sheet)」总览,方便选片、对比与审稿。纯前端 Canvas 渲染,不依赖模型配置。

## 功能

- 自动读取所有上游图片节点,按可调列数(2-6)铺成网格
- 工具栏「导出」把当前总览导出为 PNG(离屏 canvas 渲染,cover 居中裁切)

## 构建

```bash
npm install
npm run build      # 产物 dist/contact-sheet.js,并同步到 web/public/plugins/contact-sheet.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/contact-sheet.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
