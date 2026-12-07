# 去背景节点插件

Infinite Canvas 画布节点插件:按颜色键 + 边缘泛洪去除纯色背景,输出透明 PNG。

## 功能

- 自动读取上游图片节点,也支持本地上传
- 从四角取样背景色,按容差做边缘泛洪标记背景,再用羽化做软边过渡
- 单击节点打开参数面板,调节「容差」「羽化」后一键去背景
- 工具栏「导出」下载透明 PNG,「还原」回到原图重新处理

纯前端、离线可用,不下载任何 AI 模型。**适合纯色/接近纯色的背景**(证件照、白底产品图、贴纸等);复杂背景建议用专业抠图模型。

## 构建

```bash
npm install
npm run build      # 产物 dist/background-removal.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/background-removal.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
