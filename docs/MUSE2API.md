# 用 Muse2API 接入 Muse 通道（开源方案）

本程序出图默认用**豆包通道**，不需要任何第三方软件。但豆包有三个限制：图片带水印、视频固定 10 秒、不支持参考图。

如果你需要**无水印、支持参考图、视频可长**，可以接 Muse 通道。本文介绍用开源项目 **Muse2API** 接入，而不是闭源的 MuseCanvas。

---

## 为什么用 Muse2API

[Muse2API](https://github.com/czg86389-hub/muse2api) 是 MIT 协议的开源项目，把 muse.ai 网页端封装成标准的 OpenAI 兼容接口。

| 对比 | MuseCanvas（闭源） | Muse2API（开源） |
|---|---|---|
| 协议 | 闭源，无法修改 | MIT，可自己改 |
| 体积 | 约 1 GB 安装包 | 几 MB 源码 + Python |
| 自带的画布 | 有，而且会引导买别家账号 | **没有**，只有 API |
| 接口格式 | 私有池 + 协议 | **标准 OpenAI 接口** |
| 多账号 | 支持 | 支持，还带轮转与自动续期 |
| 去水印 | 支持 | 支持 |

**最省事的一点**：它提供的接口和我们画布用的格式完全一致，所以接进来只需要填一个 OpenAI 渠道，不用写任何脚本。

---

## 一、准备

| 需要 | 说明 |
|---|---|
| Python 3.10+ | Windows 官方安装包即可，安装时勾选「Add to PATH」 |
| Chrome 或 Edge | Muse2API 要用它打开 muse.ai |
| FFmpeg | 视频缩略图需要（可选，没有也能出片） |
| 一个 muse.ai 账号 | 免费注册，用你自己的 |

---

## 二、安装 Muse2API

### 1. 下载源码

打开 https://github.com/czg86389-hub/muse2api ，点 **Code → Download ZIP**，解压到一个**非系统盘**目录，例如 `D:\muse2api`。

> 也可以用 `git clone`，但如果你机器上配了 GitHub 加速代理，命令行可能会走错地址；直接下 ZIP 最稳。

### 2. 建虚拟环境并装依赖

在该目录打开终端（地址栏输入 `cmd` 回车），依次执行：

```bat
python -m venv venv
venv\Scripts\python.exe -m pip install -r requirements.txt -i https://mirrors.aliyun.com/pypi/simple
```

> 用阿里云镜像更快更稳。清华镜像偶尔会返回空索引导致「找不到 fastapi」，换阿里云即可。

### 3. 写配置

在目录里新建文件 `.env`（注意前面有个点），内容：

```ini
MUSE2API_KEY=m2a_改成你自己的随机字符串
MUSE2API_HOST=127.0.0.1
MUSE2API_PORT=18610
MUSE2API_CHROMIUM=C:/Program Files/Google/Chrome/Application/chrome.exe
MUSE2API_CDP_PORT=19210
MUSE2API_IMAGE_TIMEOUT=240
MUSE2API_VIDEO_TIMEOUT=600
MUSE2API_CONCURRENCY=2
```

| 字段 | 说明 |
|---|---|
| `MUSE2API_KEY` | 你自己定的密钥，`m2a_` 开头，后面随便一串。**画布会自动读这个值，不用手填** |
| `MUSE2API_CHROMIUM` | Chrome 的完整路径。用正斜杠；Edge 的话改成 msedge.exe 的路径 |
| `MUSE2API_PORT` | 默认 18610。如果被占用改成别的（画布那边同步改） |
| `MUSE2API_CONCURRENCY` | 同时跑几个任务。默认 2，机器好可以调大 |

### 4. 启动

在该目录执行：

```bat
venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 18610
```

看到 `Uvicorn running on http://127.0.0.1:18610` 就成了。

**建议做成 `启动.cmd` 放在目录里**，以后双击即可：

```bat
@echo off
title Muse2API
cd /d "%~dp0"
venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 18610
pause
```

---

## 三、导入 muse.ai 账号

服务刚起来时日志会提示「没有可用账号」，这是正常的——需要把浏览器里已登录的 muse.ai 会话导进去。

### 方式 A：在画布里点一下（推荐）

画布 → 配置 → **Muse** → 「登录 Muse 账号」。会弹一个独立浏览器窗口，在里面登录 muse.ai，登录完成账号自动收进面板，窗口可以关掉。

面板里能直接看到：账号名称、状态（可用／待验证／已过期）、有效期、已用次数，以及「查额度」——点一下读套餐、本周已用百分比、重置日期、额外额度余量（要开一次 muse.ai 面板，约 10–20 秒）。

### 方式 B：Chrome 扩展

1. Chrome 打开 `chrome://extensions`，右上角打开**开发者模式**
2. 点「加载已解压的扩展程序」，选择 Muse2API 目录下的 **`extension`** 文件夹
3. 在同一个浏览器里登录 https://muse.ai/ ，进到聊天主界面
4. 点右上角刚加载的扩展图标
5. 服务地址填 `http://127.0.0.1:18610`，Key 填 `.env` 里那个
6. 点「读取并导入」

### 方式 C：油猴脚本（不想开开发者模式）

1. 浏览器装 Tampermonkey
2. 打开 https://raw.githubusercontent.com/czg86389-hub/muse2api/main/tools/muse2api_cookie_importer.user.js ，Tampermonkey 会自动弹安装
3. 打开 muse.ai，右下角点 ⚡，填服务地址与 Key，推送

导入后访问管理页确认：

```
http://127.0.0.1:18610/admin?key=你的KEY
```

能看到账号列表，点「测试」显示可用即可。

> 账号会话 48 小时会自动续期。上游撤销登录后需要重新导入一次。

---

## 四、接进画布

**不用手配了。** 只要 Muse2API 在跑、里面至少有一个可用账号，画布启动时会自动建好 Muse 渠道：

- 模型下拉里直接出现 `muse-image` / `muse-video` / `muse-spark`
- 渠道地址是画布自己的 `/muse2api/v1`，密钥由画布本地服务在转发时补上，**密钥不写进浏览器**
- 以前手动建过 `127.0.0.1:18610/v1` 渠道的机器，会被自动接管到这个转发地址（旧 Key 到期也不会再 401）

如果下拉里没看到 Muse：配置 → Muse 面板确认至少一个账号显示「可用」，再刷新页面。

<details>
<summary>想手动建渠道也可以（旧方式）</summary>

| 字段 | 填什么 |
|---|---|
| 渠道名称 | `Muse（muse2api）` |
| 接口地址 | `http://127.0.0.1:18610/v1` |
| API Key | `.env` 里的 `MUSE2API_KEY` |
| 接口格式 | **OpenAI** |

模型：`muse-image`（图片）、`muse-video`（视频）、`muse-spark`（文本）。

> 手动方式会把 Key 存进浏览器，且上游改 Key 后要回来改一次；能用自动的就别手动。
</details>

---

## 五、可用接口

| 功能 | 接口 |
|---|---|
| 文生图 | `POST /v1/images/generations` |
| 图生图 / 参考图编辑 | `POST /v1/images/edits` |
| 视频（异步） | `POST /v1/videos` → 轮询 `GET /v1/videos/{id}` |
| 对话 | `POST /v1/chat/completions` |

---

## 六、排错

| 现象 | 原因 | 怎么办 |
|---|---|---|
| 生成报「没有可用账号」 | 还没导号，或会话过期 | 用扩展重新导入 |
| 端口 18610 被占用 | 上一个实例没关 | 关掉旧窗口，或换端口 |
| 一直转圈不出图 | 上游慢，或该账号额度用尽 | 看管理页账号状态，多导几个号轮转 |
| 视频超时 | 视频本身要 3–6 分钟 | 等，或调大 `MUSE2API_VIDEO_TIMEOUT` |
| 模型下拉里没有 Muse | 没有可用账号，或画布还没探测到 | 配置 → Muse 看账号是否「可用」，然后刷新页面 |
| 点「查额度」很慢 | 它会真的打开一次 muse.ai 设置面板 | 正常，10–20 秒；读到后会缓存并显示更新时间 |
| 启动报找不到 Chrome | 路径写错 | `.env` 里改成实际路径，用正斜杠 |
| pip 装不上 fastapi | 镜像索引失败 | 换阿里云镜像，见上文 |

---

## 七、边界与风险

- 用的是**你自己的 muse.ai 账号额度**，本程序不提供账号、不代登录、不保存密码
- 这是逆向项目，muse.ai 一旦改版可能临时不可用，届时更新 Muse2API 即可
- 商用前请自行确认 muse.ai 的服务条款
- 本程序只提供接入方式，不对该第三方项目的可用性与合规性负责
