# 二维码节点插件

Infinite Canvas 画布节点插件:把文本或链接编码成二维码,可双击编辑内容、工具栏导出 PNG。

## 功能

- 双击节点编辑要编码的文本(默认填项目仓库地址)
- 支持中英文(UTF-8 Byte 模式)、纠错等级 M
- 工具栏「导出」把当前二维码导出为 1024×1024 PNG

编码基于成熟库 `qrcode` 的核心编码器,构建时内联进插件产物,离线可用,不依赖模型配置。

## 构建

```bash
npm install
npm run build      # 产物 dist/qr-code.js,并同步到 web/public/plugins/qr-code.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/qr-code.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
