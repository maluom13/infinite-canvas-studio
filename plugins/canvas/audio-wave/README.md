# 音频波形节点插件

Infinite Canvas 画布节点插件:把上游音频可视化为波形,可试听并导出波形图。

## 功能

- 自动读取上游音频节点(`resource` 为 audio),也支持本地上传音频
- 用 WebAudio 解码,按像素计算峰值包络绘制波形;包络会四舍五入持久化到 `metadata.wavePeaks`,下次免重新解码
- 交互态下点击播放/暂停,显示播放进度与时长
- 工具栏「导出」把波形导出为 PNG

纯前端实现,零外部依赖。

## 构建

```bash
npm install
npm run build      # 产物 dist/audio-wave.js
npm run dev        # watch
```

## 安装

画布 → 左上菜单「节点插件」→ 安装 URL 填 `/plugins/audio-wave.js`(或托管后的公网 URL)。

插件契约见 `plugins/canvas/README.md`。
