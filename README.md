<div align="center">
  <p><strong>简体中文</strong> · <a href="README.en.md">English</a></p>
  <img src="src/renderer/assets/arcove/mark.svg" width="76" height="76" alt="Arcove 弧岛">
  <h1>Arcove 弧岛</h1>
  <p>把一句玩法创意做成能试玩、能修改的 Web 或 Godot 4 游戏工程。</p>
  <p><code>macOS</code> · <code>Electron</code> · <code>React</code> · <code>TypeScript</code> · <code>Vite</code></p>
  <p><strong><a href="https://github.com/yuezehan49-dot/arcove/releases/download/v0.1.0/Arcove-0.1.0-arm64.dmg">下载 Mac 安装包 v0.1.0 · Apple Silicon</a></strong> · <a href="https://github.com/yuezehan49-dot/arcove/releases/tag/v0.1.0">发行说明与 SHA-256</a></p>
  <p><a href="#安装-mac-版">安装 Mac 版</a> · <a href="#从源码运行">从源码运行</a> · <a href="#选择制作内核">选择制作内核</a> · <a href="#制作第一款游戏">制作第一款游戏</a> · <a href="#构建与测试">构建与测试</a> · <a href="#许可">许可</a></p>
</div>

![弧岛工作台，左边是项目目标与制作助手，右边是八阶段进度和正在制作的 Signal Garden](src/renderer/assets/review/after-workbench.png)

**macOS 开发预览版**。项目文件保存在本机。你可以查看模型写了什么、哪些素材需要重试、试玩时卡在哪一步，再提出一条具体修改。模型和媒体请求会发送到你配置的服务，可能产生费用。

## 安装 Mac 版

1. [直接下载安装包](https://github.com/yuezehan49-dot/arcove/releases/download/v0.1.0/Arcove-0.1.0-arm64.dmg)（约 245 MiB），无需登录 GitHub。此版本仅适用于 Apple 芯片 Mac。也可以在[发行页](https://github.com/yuezehan49-dot/arcove/releases/tag/v0.1.0)展开 **Assets**，选择 `Arcove-0.1.0-arm64.dmg`。
2. 打开 DMG，将 **Arcove** 拖入 **Applications（应用程序）**，推出磁盘映像，再从「应用程序」打开弧岛。
3. 在右上角 **设置** 中[选择制作内核](#选择制作内核)，并配置图像服务。安装包不含账号或 API Key。

此预览版使用本地临时签名（ad hoc），未经 Developer ID 签名或 Apple 公证。macOS 可能阻止首次打开。请核对下载来源和发布页的 SHA-256，参阅 [Apple 的安全打开说明](https://support.apple.com/zh-cn/102445)。

## 从源码运行

从源码开发需要 macOS、Git、Node.js 22 和 npm 10 或更高版本。

```bash
git clone https://github.com/yuezehan49-dot/arcove.git
cd arcove
npm ci
npm run dev
```

出现「今天想做什么游戏？」即启动成功。窗口右上角打开 **设置**。第一次启动时，可以先到 **项目默认值** 确认工作区，默认文件夹名为 `Arcove Games`。

![弧岛首页，包含玩法输入、图片和文件附件、模型选择及最近的游戏](src/renderer/assets/review/after-home.png)

## 选择制作内核

| 制作方式 | 模型配置 | 图像要求 |
| --- | --- | --- |
| Codex App Server | 在 **Codex 账户** 登录，或启用兼容供应商，经本机代理接入 Codex | Codex ImageGen 或已启用的外部图像服务 |
| 自研 API 内核 | 配置兼容 OpenAI Chat Completions 的供应商，模型须支持流式输出与工具调用。无需登录 Codex | 在 **媒体 API** 中启用外部图像服务 |

使用自己的模型时，打开 **设置 → LLM Provider → 新增供应商**，填入名称、模型 ID、Base URL 和 API Key，勾选 **启用供应商**，点击 **保存供应商**。同时只能启用一家。密钥通过 Electron `safeStorage` 在本机加密保存。

打开 **设置 → Agent 内核**，选择制作方式并点击 **保存设置**。首页修改的是新项目默认值。项目内切换会保留文件并开启新会话。若主页仍提示 **配置图像服务**，先完成 **媒体 API** 的图像配置。手动导入参考图不能代替制作流程要求的生成图。

## 制作第一款游戏

以截图中的 **Signal Garden** 为例。确认主页显示 **工作室已就绪** 后，粘贴下面的玩法，点击输入框右下角的发送箭头。

> 做一个单屏俯视角小游戏。用方向键移动信号采集器，在移动障碍之间收集 5 个能量节点。碰到障碍就失败，集齐节点就获胜。显示收集进度，按 R 可以立即重开。

1. **跟踪制作。** 从「需求拆解」到「完成交付」共八个阶段。需要审批时，先核对命令和目标项目，再决定是否允许。
2. **检查结果。** 在 **预览** 里试方向键、碰撞、胜负和重开。在 **素材** 里查看失败原因并按需点击 **重新生成**。在 **文件** 里查看代码。
3. **迭代一轮。** 在制作助手中输入「前两个节点保持静止，收集第三个后再让障碍加速」。重新试玩，确认提速发生在第三个节点之后。若构建或试玩未通过，先检查体验评测中的失败步骤。

可在 **设置 → 弧岛伙伴** 分别选择伙伴与场景，或配置多人编队。下图为实际设置界面。工作台中的角色动画表示制作进度，最终游戏在构建后预览。

![设置中的弧岛伙伴，展示小弧、芽芽、逐光、望舒和泡芙](src/renderer/assets/review/after-settings.png)

## 构建与测试

| 命令 | 用途 |
| --- | --- |
| `npm run verify` | 依次执行类型检查、测试、生产构建 |
| `npm run smoke:ui` | 启动独立测试窗口并截图到 `.noobi-smoke/workbench.png` |
| `npm run package:mac` | 在 `release/` 下生成本地 DMG |

仅当游戏需要 Godot 时，才需要 Godot 4 与匹配版本的 Web 导出模板。可在 **设置 → 环境管理** 检查。当前 Godot 交付目标为 Web 导出。

**联调范围**　Codex 代理的流式回合与自研内核的 `fs_write` 工具调用已通过本地模拟。真实供应商尚待验证。如需实测，先在终端环境中安全设置 `NOOBI_SMOKE_BASE_URL`、`NOOBI_SMOKE_MODEL`、`NOOBI_SMOKE_API_KEY`，再分别运行以下命令。请勿提交密钥或将密钥写进命令历史。

```bash
npm run smoke:provider-proxy
npx tsx scripts/api-agent-smoke.ts
```

第一条检查 Codex 能否收到 `OK`，第二条核对临时工作区内 `smoke.txt` 的内容是否为 `API_AGENT_OK`。

## 许可

[上游许可说明](https://github.com/Innate-Labs/Noobi.ai#license) 表明原项目尚未发布开源许可证。本仓库不为上游代码或资产另行授予使用或分发权利。第三方依赖沿用各自许可。
