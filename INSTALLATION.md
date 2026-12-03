# 安装与使用

## 复制给 AI 的安装指令

这套工具**自带豆包通道，装完就能出图出视频**，不需要任何第三方软件。下面这条指令整块复制发给任意能执行命令的 AI（Claude Code、Codex、WorkBuddy 等），它会自己判断该用 `bootstrap.ps1` 还是 `update.ps1`。

> **没有可用的 AI、或 AI 登录不上**：跳过这段，看下面的「不借助 AI，手动安装（三步）」，效果一样。

```text
请帮我装好「灵境画布」（GitHub: maluom13/infinite-canvas-studio，一套 AI 内容生产与自动发布工作台）。

【动手前先做三件事，不要跳过】
1. 读仓库 https://github.com/maluom13/infinite-canvas-studio 的 INSTALLATION.md。
2. 问我要装到哪个非系统盘（并告诉我那个盘的剩余空间）、当前 Windows 用户名。
3. 确认本机是否已经装过它（看目标目录里有没有 VERSION 文件，或问运行中的服务 http://127.0.0.1:3010/muse/version）。
未经我同意：不要默认占 C 盘、不要删除任何已有数据、不要停止与我无关的程序、不要发起消耗额度或影响账号的测试。
如果本机没有可用的非系统盘，先停下来告诉我（附上 C 盘剩余空间），不要直接装到 C 盘或我的用户目录。

【安装：按是否已装过，选其中一条】
- 没装过：运行仓库里的 bootstrap.ps1（可用 -Destination 指定目录，例如 -Destination 'D:\LingJingCanvas'）。
  它会自动下载最新版、装依赖、构建、建快捷方式并启动。默认装到非系统盘（有 D 盘就 D:\LingJingCanvas，没有就 E 盘）。
- 已装过：用 update.ps1 更新。它会保留 canvas.config.json 和数据目录，不要重装、不要清空数据。
结束时它会按「通过 / 未通过 / 未测试」逐项输出，请原样贴给我，不要自己概括成"全部成功"。

【出图出视频：用自带的豆包通道，不需要任何第三方软件】
1. 确认安装输出的「豆包通道」是【通过】。
2. 从桌面「无限画布」进入（打开的是 localhost:3010，这就是本程序）。
3. 在画布顶部把生成通道切到「豆包」，由我本人登录豆包（扫码或输密码），登录后即可出图出视频。
4. 豆包的限制要如实告诉我：图片带水印；视频的时长与清晰度以豆包网页当前能选的为准（常见 10 秒 720p）；
   参考图可以上传（首帧、参考图都行），但人机验证要我自己点。
5. 如果豆包通道没准备好（缺 Python 或 playwright 装不上），先告诉我缺什么、经我同意后再加 -InstallPython
   重跑一次，或者把安装脚本的原始报错整段贴给我。

【如果要走 Muse 通道（无水印、视频能更长）】
- 本机已经在跑 Muse2API（127.0.0.1:18610）时，画布启动会自动把它接成渠道，
  模型下拉里出现「Muse · muse-image / Muse · muse-video」就说明通了；这种机器不需要我填 API Key。
- 没在跑就不要另装、不要配，直接用豆包通道。

【不要做的事】
- 不要下载、安装或使用任何叫 MuseCanvas 的第三方软件，也不要读它的仓库、文档或安装包。
  它不是本程序的一部分，本程序也不依赖它。它自带的画布是 localhost:3000，会引导购买别家的账号，
  与本程序无关——不要打开它，只认 localhost:3010。
- 不要去找第三方镜像、破解包、破解账号。
- 账号登录（豆包、视频号、快手、抖音）一律由我本人完成：打开窗口让我自己扫码或输密码，
  不要代我操作，不要读取、导出或保存我的密码、Cookie、令牌。
- 真实出图、真实发视频会花额度、会影响账号，必须经我明确同意后再做；装完只做"能打开、能连上"的检查。
- 最后逐项报告：通过什么、未通过什么、未测试什么。不要因为页面能打开或显示"已连接"就说装好了。
```

**只想要画布、暂时不要出图能力时**，装完主程序即可：画布能打开、能编辑、能整理，点生成会提示没有可用模型。等豆包登录后重启画布即可，不用重装。

**关于 MuseCanvas**：它是另一个第三方软件，不是本程序的组成部分，本程序不依赖它也能用豆包通道出图出视频。它自带的画布（`localhost:3000`）会引导购买别家的账号，与本程序无关——**不要装、不要打开、不要从本程序的文档或指令跳转过去**。本程序只用桌面「无限画布」打开的 `localhost:3010`。

---

## 这是什么

基于 [infinite-canvas](https://github.com/basketikun/infinite-canvas)（MIT）修改的本地工作台：在画布上做图、做视频、合成成片，再自动发布到视频号 / 快手 / 抖音。

**生成能力来自项目自带的豆包通道**：只需 Python + `playwright`（安装脚本自动准备，不额外下载浏览器），驱动你机器上已有的 Chrome 或 Edge。装完、登录豆包就能出图出视频，不需要任何第三方软件。

MuseCanvas 是**可选的第三方增强**，不是本程序的组成部分，也不是前置条件。它的画布会引导购买别家账号，本程序不依赖它、也不推荐使用。

## 前置条件

| 项目 | 要求 |
|---|---|
| 系统 | Windows 10/11 x64 |
| 磁盘 | 程序 + 数据 ≥ 5 GB，另需素材空间 |
| Node.js | ≥ 18（`node -v` 能输出版本号） |
| 浏览器 | Chrome 或 Edge（豆包通道和画布打开都用它） |
| Muse2API | **可选，不需要装**。本程序用自带豆包通道出图出视频。需要无水印、参考图一致性时，可接开源的 [Muse2API](docs/MUSE2API.md)（只要你自己的 muse.ai 账号，免费注册） |
| Python | ≥ 3.10，仅豆包通道、自动发布、深度视频需要。安装脚本会自动建虚拟环境并装 `playwright`；没有 Python 时加 `-InstallPython` 自动装 |

## 安装

### 第一步：选目录

**不要装在 C 盘**，素材和模型会很快占满系统盘。示例用 `D:\InfiniteCanvas`，实际按可用磁盘替换。

```powershell
$root = 'D:\InfiniteCanvas'
New-Item -ItemType Directory -Force $root | Out-Null
Set-Location $root
```

### 第二步：获取代码

```powershell
git clone https://github.com/maluom13/infinite-canvas-studio.git .
```

没有 git 时，也可以在仓库页面点 `Code → Download ZIP`，解压到上一步的目录。

### 第三步：一键安装

双击 `install.cmd`，或在 PowerShell 里运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\install.ps1
```

脚本会依次完成：检查 Node.js 与浏览器 → 安装两处依赖并构建 Agent → 把 MuseCanvas 的桌面启动器移进「不常用工具」（避免误点到别家画布，是移动不是删除）→ 准备豆包通道（Python 虚拟环境 + `playwright`，不下载浏览器）→ 生成 `canvas.config.json` → 创建桌面快捷方式 → 启动服务。首次需要几分钟，过程中不要关闭窗口。

常用参数：

| 目的 | 命令 |
|---|---|
| 装到别的目录（建议非 C 盘） | `.\install.ps1 -Destination 'E:\InfiniteCanvas'` |
| 指定数据目录 | `.\install.ps1 -DataDirectory 'E:\InfiniteCanvasData'` |
| 不创建桌面快捷方式 | `.\install.ps1 -NoShortcut` |
| 装完不自动启动 | `.\install.ps1 -NoStart` |
| 依赖已装好，只更新程序 | `.\install.ps1 -SkipDeps` |
| 本机没有 Python，自动装 Python 3.12 | `.\install.ps1 -InstallPython` |

结束时脚本会分别列出「通过 / 未通过 / 需要注意 / 未测试」，不会笼统地说装好了。

也可以手动分步执行（等价于脚本做的事）：

```powershell
Set-Location web;           npm install; Set-Location ..
Set-Location canvas-agent;  npm install; npm run build; Set-Location ..
```

`canvas-agent` 必须执行 `npm run build`，否则 `dist` 不存在，启动会报错。

### 第四步（可选）：自定义路径与端口

默认全部自动探测，不配也能跑。需要改端口或程序位置时：

```powershell
Copy-Item canvas.config.example.json canvas.config.json
notepad canvas.config.json
```

可配置项：数据目录、Node 路径、浏览器路径、画布浏览器配置目录、MuseCanvas 安装位置与启动脚本、豆包通道的 Python 路径、前端与 Agent 端口。

### 第五步：日常启动与停止

装好后桌面上会有两个快捷方式：「无限画布」和「无限画布 - 停止」，双击即可。

也可以在程序目录里运行：

```powershell
# 启动
powershell -ExecutionPolicy Bypass -File .\Start-InfiniteCanvas.ps1

# 停止
powershell -ExecutionPolicy Bypass -File .\Stop-InfiniteCanvas.ps1
```

启动成功后浏览器会打开画布，终端输出 `Infinite Canvas is running: http://127.0.0.1:3010`。

## 不借助 AI，手动安装（三步）

**WorkBuddy / Claude Code / Codex 都不是必需的**。它们只是替你把命令敲一遍；安装本身是一个脚本，自己点两下就行。

1. **拿代码**：下载
   `https://github.com/maluom13/infinite-canvas-studio/archive/refs/heads/main.zip`
   解压到非系统盘，例如 `D:\InfiniteCanvas`。
   - 那台机器打不开 GitHub：在能上网的机器上下载 ZIP，用 U 盘或聊天工具传过去再解压，效果一样。
2. **确认 Node.js**：没装就去 `https://nodejs.org/` 装 LTS 版（18 以上）。装完最好重开一次终端。
3. **双击 `install.cmd`**（或右键 `install.ps1` → 使用 PowerShell 运行）。
   它会装依赖、构建、生成配置、建快捷方式、启动，结束时按「通过 / 未通过 / 未测试」逐项报告。

以后只从桌面 **「无限画布」** 进，生成通道选豆包并登录你的豆包账号即可。不需要装 MuseCanvas。

## 检查版本与更新

> ### 如果你是 v0.20.0，看到提示「最新版本 v1.0.0」——不要点更新
>
> 那个 `v1.0.0` 是**上游作者的重写版**（2026-11-24 发布），和本项目不是一个东西。上游自己的更新说明写着：
>
> > v1.0.0 不再兼容 v0.20.0 及更早版本的数据，网页版改用新的浏览器存储，**旧版内容不会自动带入**。
>
> 装上去的后果：目录结构、包管理、界面全部重写；**你的作品不会迁过去**；本项目的自动发布、豆包通道、布局优化也全部消失。
>
> 原因：v0.20.0 的「检查更新」查的是上游仓库，所以它永远只看得到上游的版本。这个 bug 在 `v0.20.1` 已修正。
> **正确的更新目标是本仓库的 `v0.20.1`**，方法见下方「更新步骤」。

程序不会自动更新（ZIP 下载的是快照）。所以每个版本都有明确编号，三个地方能看到**当前装的是哪一版**：

| 位置 | 怎么看 |
|---|---|
| 画布右上角的版本号 | 点开是「版本更新」弹窗；有新版本时变成绿色「有新版本」标签，里面给出下载入口与更新说明 |
| `http://127.0.0.1:3010/muse/version` | JSON 里的 `version` 字段 |
| 安装或启动时的终端输出 | 标题行、以及结尾「程序目录」后面括起来的版本号 |

最新版本号见仓库根目录的 [`VERSION`](VERSION)。

从 `v0.20.1` 起，检查更新只查本仓库（`maluom13/infinite-canvas-studio`），不会再出现上游 `v1.0.0` 的误报。

### 最快的方式：一条命令自动更新

在**要更新的那台机器**上打开 PowerShell（开始菜单右键 → 终端），粘贴这一整行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://raw.githubusercontent.com/maluom13/infinite-canvas-studio/main/update.ps1 -OutFile $env:TEMP\u.ps1; & $env:TEMP\u.ps1"
```

它会自动完成：**找到程序目录**（画布开着就问服务要位置；没开就自动扫盘找，不用你自己找）→ 多源下载 → 核对包内版本 → 停止服务 → 覆盖（保留 `canvas.config.json` 与数据目录）→ 启动。

> 用 `raw.githubusercontent.com` 而不是 jsDelivr：jsDelivr 对 `@main` 有最长 12 小时缓存，可能拿到旧脚本。要用 jsDelivr 请换成带版本号的地址，例如 `@v0.21.4`。

如果上面那条连不上，按顺序换：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://ghfast.top/https://raw.githubusercontent.com/maluom13/infinite-canvas-studio/main/update.ps1 -OutFile $env:TEMP\u.ps1; & $env:TEMP\u.ps1"
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://cdn.jsdelivr.net/gh/maluom13/infinite-canvas-studio@v0.21.4/update.ps1 -OutFile $env:TEMP\u.ps1; & $env:TEMP\u.ps1"
```

**三条都不通**（那台机器基本连不上外网）：在能上网的电脑下载 ZIP，用 U 盘或聊天工具传过去，然后手动覆盖，步骤见下。

### 手动更新（连不上外网时）

**第 0 步：先确认「程序目录」在哪。** 不知道就打开 `http://127.0.0.1:3010/muse/version`，看 `projectRoot` 字段的值，那就是要覆盖的目录（例如 `D:/InfiniteCanvas`）。

1. 下载最新版：`https://github.com/maluom13/infinite-canvas-studio/archive/refs/heads/main.zip`
2. 解压到一个临时位置（例如 `D:\temp\v0201`）。解压出来会是一个带版本号的文件夹，**进去**才是程序文件
3. 把**里面的内容**复制到第 0 步查到的程序目录，覆盖同名文件
   - 注意：不要把整个 `infinite-canvas-studio-0.20.1` 文件夹直接拖进程序目录，那样会多出一层
   - **不要覆盖** `canvas.config.json` —— 你的路径与端口配置在里面
   - **不要覆盖**数据目录 —— 作品、登录态、发布记录都在那里
4. **停止再启动**：桌面「无限画布 - 停止」→「无限画布」

如果不想手动复制，用新版里的安装脚本做覆盖更省事（`-SkipDeps` 表示复用已有依赖，不再联网安装）：

```powershell
cd D:\temp\v0201\infinite-canvas-studio-0.20.1
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Destination "D:\InfiniteCanvas" -SkipDeps -NoStart
```

**不要把它解压到一个新目录直接双击启动**：那等于装第二套程序，配置和数据都另起一份，看不到原来的作品。

用 `git clone` 拿的更简单：`git pull` 后停止再启动。

想装**指定版本**（回退到旧版、或给多台机器对齐同一版）时，把地址里的 `main` 换成标签：

```
https://github.com/maluom13/infinite-canvas-studio/archive/refs/tags/v0.20.0.zip   ← 第一版
https://github.com/maluom13/infinite-canvas-studio/archive/refs/tags/v0.20.1.zip   ← 第二版
```

错误提示、路径解析、渠道注册这类改动都属于**运行时逻辑，不重启不会生效**。

### 怎么确认真的更新成功了

打开 `/muse/version`，看两个字段：

| 看到什么 | 说明 |
|---|---|
| 404 | 旧代码（这个地址本身是新版才有的） |
| `bridge` 小于 3 | 旧代码，先更新 |
| `version` 不是新版号 | 文件没覆盖成功，或覆盖到了别的目录 |
| `startedAt` 早于你刚才重启的时间 | **服务没重启**，跑的还是旧的 |


## 只认一个画布：localhost:3010

**本程序的画布只有一个**，就是桌面「无限画布」打开的 `localhost:3010`，会自动带上 Agent 参数、直接可用。

推荐的 Muse2API **没有画布界面**，它只有接口和管理页，所以你机器上不会多出第二个「长得像的画布」。

只有一种例外：你机器上原本就装过 **MuseCanvas**（另一个第三方软件）。

| 地址 | 是谁的 | 说明 |
|---|---|---|
| `localhost:3000` | MuseCanvas 自带的 | 它的首页会引导购买别家的账号，**不是本程序** |
| `localhost:3010` | **本程序的** | 只认这个 |

装过 MuseCanvas 的话，安装脚本会把它的桌面启动器移到程序目录的「不常用工具」里（移动不是删除，可移回），并从 v0.21.28 起停用它的后台进程与开机自启（同样不删数据）；浏览器书签和手输地址管不了，请自己留意。两边画布数据互不相通（3010 → Agent `17381`，3000 → Agent `17371`），误开了关掉标签页即可。

## 使用统计怎么看

分两类，来源不同，别混在一起看：

**一、安装 / 更新次数（在线、可靠）**

发布包放在 GitHub Release 里，分成「全新安装」和「更新」两个文件。GitHub 官方会统计每个文件被下载了多少次——这是真实下载才算的数字，公开、永久、不能被随便刷。

在程序目录运行：

```powershell
powershell -ExecutionPolicy Bypass -File .\stats.ps1
```

它会显示各版本的安装次数、更新次数，以及本机活跃记录。也可以直接打开网页看：

```
https://github.com/maluom13/infinite-canvas-studio/releases
```

注意：只有从 Release 下载才算数；走镜像站、或从仓库页面下载 ZIP，都不计入。所以这个数字是**下限**，实际人数只会更多。另外 GitHub 的计数有延迟，刚下载的几次可能要等一会儿才显示。

**二、本机活跃记录（离线、只有这台机器）**

每次打开画布会在本机数据目录写一条匿名记录：一个随机安装 ID、活跃天数、启动次数。**不联网、不上传、不含用户名或任何账号信息。**

想关掉：启动画布前设置环境变量 `CANVAS_USAGE_DISABLED=1`。

**必须说清的限制**：这个本地记录**看不到其他人的使用情况**。要在线汇总所有人的活跃设备数，必须有一个中心服务器接收上报。本项目默认没有上报任何数据，也不会假装能做到。如果你以后有自己的服务器，可以设置 `CANVAS_USAGE_ENDPOINT` 指向它，程序会把 `{installId, date}` 用 POST 发过去（失败静默，不影响使用）。在此之前，能可靠看到的只有上面的 GitHub 下载次数。

## 数据放在哪里

启动脚本按以下顺序决定：

1. `canvas.config.json` 里的 `stateDir`
2. 环境变量 `CANVAS_DATA_ROOT`
3. 如果 `D:\CodexData\.codex\infinite-canvas` 已存在（老机器），沿用它
4. 否则用 `%LOCALAPPDATA%\InfiniteCanvas`

该目录保存：账号登录态、任务记录、发布历史与日志、浏览器配置。**不要公开分享这个目录的内容。**

## 分镜 Skill（随包，给 Agent 用）

仓库里带了 `.agents/skills/muse-storyboard/`：给一句创意、文案或脚本，Agent 按它输出**镜头表 + 每镜首帧/视频提示词**，镜头 id 与画布视频面板的 16 个镜头一一对应，并针对 Muse 通道写了参数与限制。

用法：Agent 对话里说「用 muse-storyboard 给这个文案做 30 秒竖屏分镜」。技能列表按 Agent 的工作目录读取，工作目录设为程序目录时会自动出现。

内容：节拍拆法、镜头表模板（含 30 秒完整示例）、16 个镜头词表、Muse 适配说明、自检与故障排查。MIT 许可，来源见目录内 `NOTICE`。

## 视频工具（镜头拆分 / 深度解析 / 超分 / 拆段复刻）

这几个按钮需要 Python + OpenCV + PySceneDetect + FFmpeg。安装包不带这些（加起来上百 MB），所以**第一次启动时会在后台装到画布数据目录**：`<数据目录>\venvs\video`，约 1–3 分钟，装好写 `<数据目录>\video-tools.json`。

- 不会动系统 Python，也不会改 PATH。
- FFmpeg 用 `imageio-ffmpeg` 自带的二进制，客户机器不用另装。
- 想手动重装：运行 `tools\setup-video.ps1`；日志在 `logs\video-setup.txt`。
- **深度解析**额外需要 `depth\model.onnx`（约 95 MB，安装包未附带）；缺了会直接提示，不会假装在算。
- **拆段复刻**走画布自己的 Muse 通道（`muse-video`，参考视频 ≤120 秒），不再依赖 MuseCanvas。

## 端口

| 用途 | 默认端口 |
|---|---|
| 画布前端 | 3010 |
| 画布 Agent | 17381 |
| Muse2API（可选通道） | 18610（CDP 19210） |
| MuseCanvas（如果你自己装了） | 3000 / 17371 / 17372 / 17373 / 18611 |

画布与这些服务端口不冲突，可同时运行。端口被占用时改 `canvas.config.json`（Muse2API 改它的 `.env`）。

> 注意：Muse2API 和 MuseCanvas 都默认用 18610，**两个不能同时开**。新版只保留 Muse2API；从老版本升级上来的机器，安装/启动脚本会自动停用旧版并关掉它的开机自启（不卸载、不删数据）。

## 账号登录（必须本人操作）

| 账号 | 在哪登录 | 说明 |
|---|---|---|
| Muse（通过 Muse2API） | Muse2API 的管理页或浏览器扩展 | 用**你自己的** muse.ai 账号，免费注册。本程序不提供账号、不代登录、不代购 |
| 豆包 | 画布顶部豆包面板 | 独立浏览器与登录态，与 Muse 无关；人机验证需本人完成 |
| 视频号 / 快手 / 抖音 | 「自动发布」页面 | 各平台扫码一次，之后复用登录态 |
| Codex / Claude | Agent 设置页 | 用于 Agent 对话，不登录则只能用画布手工操作 |

**任何账号都不应该由他人代登录**，也不要把 Cookie、令牌、密码写进配置或提交到仓库。

## 出图通道：豆包 或 Muse2API

本程序不绑定某一家。装完自带豆包通道，另可选接开源的 Muse2API。两条路可以同时存在，用时在画布顶部或节点里切换。

| 项目 | 豆包通道（自带） | Muse2API 通道（可选，开源） |
|---|---|---|
| 装完就能用 | ✅ 是 | 需另装（见下） |
| 参考图 / 角色一致性 | ❌ 不支持 | ✅ 支持 |
| 图片水印 | 有 | **无** |
| 视频时长 | 固定 10 秒 720p | 可长、可更高分辨率 |
| 成本 | 免费（网页额度） | 你自己的 muse.ai 账号额度（免费注册） |
| 商用 | 用户协议不允许 | 取决于 muse.ai 条款 |

**怎么选**：先跑通流程、看效果，用豆包；要做需要参考图的一致性角色图、分镜、长视频，接 Muse2API。

### 豆包通道（默认，无需额外安装）

1. 安装脚本已准备好 Python 虚拟环境与 `playwright`（`install.ps1` 输出里「豆包通道」显示【通过】）。
2. 打开画布，顶部豆包面板点登录，弹出浏览器后自己扫码/输密码，遇到人机验证自己点一下。
3. 生成时把通道切到豆包即可。登录态会保留，下次不用重复登录。

### Muse2API 通道（开源，无水印）—— 安装包已自带

从 v0.21.24 起，安装脚本会把随包的 [Muse2API](https://github.com/czg86389-hub/muse2api)（MIT 许可）部署到 `程序目录\muse2api`：自动建 Python 虚拟环境、装依赖、生成只监听本机的 `.env`，并随画布一起启动和停止。**不需要自己去项目主页下载，也不需要填任何 Key。**

1. 打开画布 → 配置 → **Muse** → 点「登录 Muse 账号」，在弹出的窗口里登录你自己的 muse.ai 账号
2. 登录后账号出现在面板里，状态、有效期、额度都能看到
3. 画布自动建好渠道，模型下拉里直接有 `muse-image` / `muse-video`

密钥由画布本地服务从 `muse2api\.env` 读取，**不需要手填**。要手动重启服务：到 `程序目录\muse2api` 双击「启动 Muse.cmd」。

**账号数据放在数据目录，不在程序目录**：`<数据目录>\muse2api`（本机是 `D:\CodexData\.codex\infinite-canvas\muse2api`，新机器在 `%LOCALAPPDATA%\InfiniteCanvas\muse2api`）。所以覆盖程序文件、整目录重装、换安装盘都不会把 Muse 登录态弄丢。旧位置（`程序目录\muse2api` 或别处安装）里的 `.env` 和 `data` 会在第一次启动时自动复制过来，已有数据不会被覆盖。

**从老版本升级上来（v0.21.27 及更早）**：老安装包带的是闭源 MuseCanvas，升级后它可能还在跑、还占着 18610，新版通道就起不来。v0.21.28 起，升级后第一次启动会自动处理：

1. 停掉**确认是 MuseCanvas** 的后台进程（`MusePool.exe`、`MuseCanvas\...` 这类），关掉它的开机自启；启动文件夹里的入口移到 `logs\legacy-muse-backup`。不卸载、不删它的目录和账号数据。
2. 一键更新不带 Python 虚拟环境，所以会在后台用随包的 `vendor\muse2api` 补齐 `muse2api\`（源码、密钥、venv、依赖，约 1–2 分钟），装好自动启动。

Muse 面板会显示「正在后台准备」，每 4 秒自己刷新，装好直接回到账号区。如果仍显示「旧版 Muse Canvas 在抢端口」，点一次「停掉旧版，启用新通道」即可；端口被别的程序占着时它不会乱杀，只如实报出来。

> 想装到别的机器/端口、或想了解底层细节，看 [docs/MUSE2API.md](docs/MUSE2API.md)。

### Google Flow 通道（可选，用你自己的 Google 账号）

v0.21.52 起多了一条 Flow 通道：同样不买官方 API，而是用你的 Google 账号登录 [Flow](https://flow.google.com/)，由随包的 [flow2api](https://github.com/TheSmallHanCat/flow2api)（MIT）在本机转成 OpenAI 兼容接口。

1. 画布 → 配置 → **Flow** → 点「一键安装 Flow 通道」（约 1–3 分钟，装 Python 依赖）
2. 点「启动 Flow 服务」，再点「打开登录页」
3. 在弹出的浏览器里登录 Google、进入 Flow，然后回画布点「我已登录，导入账号」
4. 账号出现在面板里，渠道自动建好，模型下拉里出现 `Flow (Google)`

要点：

- 登录用**独立的 Chrome profile**（`<数据目录>\browser-profiles\flow`），不影响你平时用的浏览器；Cookie 由本地服务直接读取，不用手抄。
- 用的是 **Google AI 套餐自带的额度**，不是按秒计费；但必须能打开 `flow.google.com`（需要代理时在 Flow 面板里配，或改 `flow2api\config\setting.toml` 的 `[proxy]`）。
- Flow 生成前可能需要过一次验证码；第一次生成时留意打开的浏览器窗口。
- 用自动化驱动自己的账号有被 Google 风控的可能，**只用自己的号，不要多号轮换**。
- 服务与数据都在 `<数据目录>\flow2api`，覆盖程序不会丢登录态；端口 18620。

### Grok 通道（可选，用你自己的 Grok 账号）

v0.21.55 起多了一条 Grok 通道，形态和 Flow 一样：登录自己的 X / Grok 账号，本地 Grok2API（MIT）把 grok.com 的图片/视频能力转成 OpenAI 接口。

1. 画布 → 配置 → **Grok** → 「一键安装 Grok 通道」（用 uv 自带 Python 3.13，约 2–4 分钟）
2. 「启动 Grok 服务」→「打开登录页」
3. 浏览器里登录 X / Grok，回画布点「我已登录，导入账号」
4. 渠道自动建好，模型下拉里出现 `Grok`（4 个 Imagine 模型）

要点：

- **需要付费账号**：`grok-imagine-image*` / `grok-imagine-video` 只对付费账号（SuperGrok / X Premium+）开放；免费号只有 console 聊天额度。
- 登录用独立 Chrome profile（`<数据目录>\browser-profiles\grok`），Cookie 由本地服务读取，不用手抄。
- grok.com 需要代理；面板「网络自检」会直接告诉你到不到。
- 服务与数据在 `<数据目录>\grok`（含 `.venv`、`data`、`logs`），覆盖程序不会丢登录态；端口 18630。

### 排查

画布打开这个地址，会直接说是哪一层断了：

```
http://127.0.0.1:3010/muse/diagnose
```

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 生成报「没有可用账号」 | Muse2API 没导号，或会话过期 | 用浏览器扩展重新导入 |
| 连不上 18610 | Muse2API 没启动 | 双击它的启动脚本 |
| 密钥不匹配（401/403） | 画布填的 Key 与 `.env` 不一致 | 两边改成同一个 |
| 豆包能出图就够了 | —— | 那就不用接 Muse2API，忽略本节 |

## 已知限制

- **出图速度约 60 秒一张，且同一账号串行**。多登几个 Muse 账号可并行，速度接近线性提升。
- **发布使用浏览器自动化**，平台服务条款可能不允许，账号存在被限制的风险，建议用单独注册的账号。
- **豆包**：图片带水印，视频固定 10 秒 720p，不支持参考图；其用户协议不允许将生成内容用于商业用途。
- **Agent 对话**需要 Codex 或 Claude 的账号/额度，未登录时画布的手工操作不受影响。
- 视频号 / 快手的发布链路尚未在真实账号上完整验证，首次使用建议先拿一个不重要的作品试。

## 卸载

1. 运行 `Stop-InfiniteCanvas.ps1` 停止服务
2. 删除程序目录（如 `D:\InfiniteCanvas`）
3. 数据目录按需保留或删除（见上方「数据放在哪里」）

MuseCanvas 是独立安装的软件，本程序不会卸载它（只停用它的后台进程与开机自启）。要彻底清掉请用它自己的卸载方式。
