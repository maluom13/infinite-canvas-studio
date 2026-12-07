# 裁剪节点插件

Infinite Canvas 画布节点插件:对上游图片框选裁剪,支持拖动/缩放裁剪框、导出 PNG。

## 功能

- 自动读取上游图片节点,也支持本地上传
- 交互态下拖动裁剪框、拖 8 个句柄缩放,带三分辅助线
- 工具栏「裁剪」把裁剪结果写回本节点,作为图片资源供下游使用
- 工具栏「导出」下载裁剪结果 PNG,「还原」回到整图重新裁剪

裁剪框以 0~1 比例坐标存储(`metadata.cropRect`),与图片分辨率无关;纯前端 canvas 实现,零外部依赖。

## 构建

```bash
npm install
npm run build      # 产物 dist/image-crop.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/image-crop.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
