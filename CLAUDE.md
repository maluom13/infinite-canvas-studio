# 给 Claude 的无限画布运营说明

你拿到的是一个已经扩展过的 Infinite Canvas 工作台。目标不是只查看源码，而是先让画布运行起来，再通过 Canvas Agent 读取当前画布，最后按用户要求创建、检查和优化节点。

## 一、先判断你拿到的是什么

- 项目根目录是本文件所在目录。
- 前端在 `web/`。
- 本地 Canvas Agent 在 `canvas-agent/`。
- Muse2API 程序在 `muse2api/`，它是可选生成通道。
- `canvas.config.json` 保存本机端口和路径配置。
- 当前画布作品本身通常保存在浏览器本地存储，不在 Git 源码目录里。只拿到源码 ZIP 时，不能假设能看到用户原来的画布节点、账号会话或生成媒体。

## 二、第一次运行

在 Windows PowerShell 中，从项目根目录执行：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1 -SkipDeps
```

如果依赖没有安装，改为：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

安装完成后启动：

```powershell
powershell -ExecutionPolicy Bypass -File .\Start-InfiniteCanvas.ps1
```

无浏览器自动打开时：

```powershell
powershell -ExecutionPolicy Bypass -File .\Start-InfiniteCanvas.ps1 -NoBrowser
```

本项目的画布地址是：

```text
http://127.0.0.1:3010
```

不要把 `localhost:3000` 当作本项目画布。端口 3000 属于另一个第三方程序。

如果脚本没有启动成功，按顺序检查：

```powershell
node -v
Test-NetConnection 127.0.0.1 -Port 3010
Invoke-RestMethod http://127.0.0.1:3010/muse/version
```

## 三、让 Claude 真正“查画布”和操作画布

先构建本地 Agent：

```powershell
Set-Location .\canvas-agent
npm install
npm run build
Set-Location ..
```

给 Claude Code 注册画布 MCP：

```powershell
claude mcp add --scope user --transport stdio infinite-canvas -- node "$PWD\canvas-agent\dist\index.js" mcp
```

启动画布并打开 `http://127.0.0.1:3010` 后，在画布右上角确认 Agent 已连接。然后 Claude 才能读取当前画布，而不是只凭源码猜测。

常用画布工具包括：

- `canvas_get_operator_guide`：第一次接手时读取启动方式、查画布顺序、素材路由和安全边界。
- `canvas_get_capabilities`：读取当前画布可用能力、工作流、节点统计和执行边界。
- `canvas_get_state`：读取画布节点、连线、标题、模型、提示词和生成状态。
- `canvas_get_selection`：读取用户当前选中的节点。
- `canvas_export_snapshot`：导出画布快照，适合先看整体布局。
- `canvas_apply_ops`：创建、连接、移动和修改节点。
- `canvas_create_text_node`：写剧本、分镜表、旁白和发布文案。
- `canvas_create_image_prompt_flow`：创建图片生成流程。

每次开始工作时，先执行以下检查逻辑：

1. 调用 `canvas_get_operator_guide`，确认当前 Agent 已经连接到哪一个画布，以及下一步应该读取什么。
2. 读取画布能力和状态。
3. 读取当前选中节点。
4. 导出快照确认布局。
5. 区分原始素材、参考图、生成配置、生成结果、失败节点和音频节点。
6. 只在确认素材职责后再改提示词或提交生成。

## 四、这个画布能做什么

### 画布和素材

- 图片、视频、音频、文本和生成配置节点。
- 节点之间可以连线，参考图和参考视频会进入对应生成配置。
- 自动整理会按流程关系排版，不应只按屏幕坐标猜顺序。
- 可以查看失败原因、重试、删除失败节点和继续未完成任务。

### 图片和视频

- 图片生成、参考图编辑、首帧和尾帧视频。
- Muse 视频生成支持用户选择时长和宽高比，当前服务能力以账号返回为准。
- 长剧本会拆成多个 Muse 可接受的片段，再合成时间线。
- 智能成片流程是“剧本 → 导演规划 → 分镜 → 首帧 → 视频 → 配音 → 字幕 → 合成”。
- 商品广告有商品识别、卖点、镜头规划、旁白、配乐、字幕和平台发布文案。
- 时间线剪辑支持排序、裁剪、转场、配乐、片头片尾、字幕和成片导出。
- 爆款视频拆镜仿拍会保存参考视频的动作、节奏、比例和镜头职责。
- 角色替换只能把人物身份和外观交给模型，必须明确告诉用户场景、动作和镜头不一定能完全保持，生成后要对比原片。

### 配音和声音

- Edge 云端中文音色。
- 本地 CosyVoice2 真人参考音色。
- 本地音色可以在智能成片的「电影配音」里选择。
- 点击「导入本地音色」可上传 8～20 秒清晰人声，系统会转换成 24kHz 单声道 WAV，并加入音色列表。
- AI 配音有电影旁白、纪录片、温柔叙事、悬疑低语、轻快口播和自然对白六种表现预设。
- AI 人声会做清理、压缩和响度统一，再与原片环境声和配乐混合。

### Agent 和外接模型

- WorkBuddy、Codex、反代、Sub2API、CLIProxyAPI 等入口由用户配置决定。
- Agent 负责理解需求、规划画布操作和生成提示词。
- 图片和视频生成仍由画布当前选择的模型完成。
- 外接模型不能凭空生成视频文件。它应先写剧本和分镜，再调用画布配置生成。
- 一分钟视频不能直接作为单个 Muse 请求。必须拆成多个不超过服务上限的片段，再合成。

### 发布

- 支持发布预览、标题、简介、标签、封面和 AI 使用声明。
- 支持视频号、快手、抖音、小红书和哔哩哔哩的发布准备流程，实际投稿状态必须以平台页面确认。
- 登录、扫码、Cookie、令牌和密码由用户本人处理。不要读取、导出或复制这些信息。

## 五、运行数据和账号在哪里

启动脚本会根据 `canvas.config.json`、`CANVAS_DATA_ROOT` 和机器环境选择数据目录。常见目录是：

```text
%CODEX_HOME%\infinite-canvas
```

其中可能包含：

- `muse2api\data\accounts.json`：Muse 账号池数据，属于敏感数据。
- `muse2api\.env`：本地服务密钥，属于敏感数据。
- `voice-refs\`：本地参考音色。
- `logs\`：启动、生成和诊断日志。
- `agent\`：Canvas Agent 状态。
- `temp\`：临时文件。

源码 ZIP 不应默认包含账号、Cookie、令牌、密码、完整生成媒体或浏览器配置。若需要让 Claude 查看原来的画布，用户应在画布中导出项目或快照，再单独提供不含登录凭据的导出文件。

## 六、运营工作规范

### 开始前

- 先查画布，不要直接重建一套新流程。
- 先确认用户选中了哪些素材。
- 先确认目标画幅、时长、平台和生成账号。
- 先确认 Muse 账号是否有额度，日限额用完的账号不要继续提交。

### 生成前

- 每段视频提示词必须包含主体、连续动作、机位、光线、声音和收束状态。
- 参考视频复刻时，先锁定原片动作和镜头，再替换商品或角色。
- 商品广告只能使用图片中或用户确认的事实，不编造功效、参数、销量、评价和品牌背书。
- 多段视频必须有不同镜头职责，不能只换几个形容词导致结果几乎一样。

### 生成后

- 检查结果节点是否真的有媒体，不要只看“生成中”提示。
- 对比原片和结果的画幅、时长、人物、动作、镜头和场景。
- 失败时记录真实错误，保留已完成段，不要整批盲目重提交。
- 发布前检查标题、简介、标签、封面和 AI 使用声明。

### 禁止事项

- 不要把 `localhost:3000` 当成本项目。
- 不要未经用户同意消耗 Muse、豆包或第三方模型额度。
- 不要代替用户登录或发布。
- 不要把账号文件、Cookie、令牌、密码打包给别人。
- 不要在没有查画布的情况下声称“已经生成”“已经发布”或“已经修复”。

## 七、给 Claude 的第一条指令

可以直接发送：

> 请先读取项目根目录的 `CLAUDE.md`、`AGENTS.md` 和 `canvas-agent/README.md`。启动本地画布，连接 Canvas Agent。连接成功后先调用 `canvas_get_state`、`canvas_get_selection` 和 `canvas_export_snapshot`，用中文汇报当前画布有哪些节点、哪些流程、哪些失败任务、哪些生成账号和哪些功能可继续使用。不要先生成、不要登录、不要发布。确认我下一步要求后，再操作画布。
