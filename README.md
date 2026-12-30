<div align="center">
  <p><strong>简体中文</strong> · <a href="README.en.md">English</a></p>
  <img src="src/renderer/assets/arcove/mark.svg" width="76" height="76" alt="Arcove 弧岛">
  <h1>Arcove 弧岛</h1>
  <p>把一句玩法创意做成能试玩、能查看源码、能继续修改的 Web 或 Godot 4 游戏。</p>
  <p><code>macOS</code> · <code>Godot 4.6</code> · <code>Electron</code> · <code>React 19</code> · <code>TypeScript</code> · <code>Vite</code></p>
  <p><strong><a href="https://github.com/yuezehan49-dot/arcove/releases/download/v1.0.0/Arcove-1.0.0-arm64.dmg">下载 v1.0.0 · Apple 芯片 Mac</a></strong> · <a href="https://github.com/yuezehan49-dot/arcove/releases/download/v1.0.0/Arcove-1.0.0-arm64.dmg.sha256">校验文件</a> · <a href="RELEASE_NOTES.md">版本说明</a></p>
  <p><a href="#安装与启动">安装</a> · <a href="#连接模型和图像服务">连接模型</a> · <a href="#制作第一款游戏">制作游戏</a> · <a href="#工作台与设置">工作台</a> · <a href="#构建与测试">构建测试</a> · <a href="#来源与许可">来源与许可</a></p>
</div>

![弧岛工作台，左侧是创意简报和制作助手，右侧是八个制作阶段与游戏预览](src/renderer/assets/review/after-workbench.png)

**[弧岛 1.0](https://github.com/yuezehan49-dot/arcove/releases/tag/v1.0.0)** 已为 Apple 芯片 Mac 内置 Godot 4.6 和 Web 导出模板。描述一款 3D 游戏即可自动选用 Godot。你可以为每个项目单独选模型，也可以点「专注画布」放大试玩区域。

工程、素材和试玩记录保存在本机。制作时会向所选模型和媒体服务发送必要的内容，服务商可能收费。

## 安装与启动

### 在 Mac 上安装

1. 从上方链接下载安装包和同名校验文件，放在同一目录中。安装包约 449 MiB，适用于 Apple 芯片 Mac。
2. 在下载目录执行下方命令。结果应为 `Arcove-1.0.0-arm64.dmg: OK`。也可以对照[版本说明中的 SHA-256](RELEASE_NOTES.md)。
3. 打开 DMG，把 **Arcove** 拖入 **Applications（应用程序）**，推出磁盘映像，再从「应用程序」启动。

```sh
shasum -a 256 -c Arcove-1.0.0-arm64.dmg.sha256
```

此版本使用临时签名，未经 Apple 公证。首次启动遇到安全提示时，先确认下载来源与校验结果，再参考 [Apple 的应用打开说明](https://support.apple.com/zh-cn/102445)。

### 从源码运行

准备 Git、Node.js 22 和 npm 10 或更高版本。在已有源码目录中可直接从 `npm ci` 开始。若要复现安装包对应的代码，安装依赖前执行 `git switch --detach v1.0.0`。

```sh
git clone https://github.com/yuezehan49-dot/arcove.git
cd arcove
npm ci
npm run dev
```

首页会显示「今天想做什么游戏？」。新项目默认保存在 `~/Arcove Games`，可以在「设置 → 项目默认值」更改。

### 用 Godot 制作 3D 游戏

Mac 版 1.0 已内置 Godot 4.6 和配套的 Web 模板，无需另外下载。新建时输入「做一款 3D 迷宫游戏」，弧岛会在本机选用 Godot，生成的项目通过 `build/web/index.html` 试玩。明确要求 Three.js 或 WebGL 时使用 Web。已有项目保留原来的引擎。

在「设置 → 高级与扩展 → 环境管理」可以查看 Godot 的来源和 Web 模板状态。如果原先手动选过其他版本，点「恢复自动查找」切回内置版本。引擎和模型分别检查，制作游戏仍需要可用的模型账号或 API 配置。

## 连接模型和图像服务

安装包没有预置账号或密钥。先在「设置 → Agent 内核」选择制作方式，再按下表配置。

| 制作方式 | 模型接入 | 图像服务 |
| --- | --- | --- |
| Codex App Server，使用 ChatGPT 账户 | 在「Codex 账户」登录，保持模型供应商停用 | 账户提供的 Codex ImageGen，或在「媒体 API」启用图像服务 |
| Codex App Server，使用供应商 | 在「LLM Provider」启用兼容供应商，通过本机代理接入 | 在「媒体 API」启用图像服务 |
| 自研 API 内核 | 在「LLM Provider」配置支持流式响应和工具调用的 Chat Completions 模型，无需登录 Codex | 在「媒体 API」启用图像服务 |

使用供应商时，在「LLM Provider」填写名称、Base URL 和 API Key，选择模型，勾选「启用供应商」并点击「保存供应商」。可以用「获取供应商模型」读取服务端列表。「测试连通」只检查列表接口，模型调用权限和工具调用能力还需分别确认。

![模型目录中可搜索模型、查看服务返回的条目或输入自定义 ID](src/renderer/assets/review/after-model-catalog.png)

**每个项目可以用不同的模型。** 在工作台输入框底部点模型名，搜索版本或手填 ID，再选择可用的推理强度。项目会自动保存，下次发送时生效。重置后跟随默认值。制作运行中暂时不能改选，切换内核会清空项目选模并开启新会话。

[内置目录](docs/model-catalog.md)有 84 项、8 个系列，其中 GPT 占 23 项。界面会合并账户或供应商返回的模型，所以显示总数可能不同。档位取决于运行时和服务商，Ultra 是档位名称。

## 制作第一款游戏

![弧岛首页的玩法输入框、模型选择和灵感示例](src/renderer/assets/review/after-home.png)

看到「工作室已就绪」后，在首页输入以下玩法，点发送按钮或按 `⌘ + Enter`。也可先附上参考图、文档、音频或 GLB 模型。参考图不能替代项目要求的生成图。

> 做一款单屏俯视角游戏。用方向键移动信号采集器，避开移动障碍，收集五个能量节点。碰到障碍就失败，集齐五个就获胜。显示进度，按 R 重新开始。

1. **看制作进度。** 工作台从「需求拆解」推进到「完成交付」。需要审批时，先核对命令和目标目录。
2. **检查结果。** 打开「预览」，验证移动、拾取计数、碰撞失败、收集获胜和 `R` 重开。「素材」里可检查失败工单，「文件」里可查看源码。
3. **继续修改。** 例如输入「前两个节点保持静止，收集第三个后再让障碍加速」。重建后验证速度变化的时机。

## 工作台与设置

点击「专注画布」收起制作助手，点击「展开助手」继续对话。点「创意简报」可收起目标文字。简洁视图折叠长消息，切到「详细」可查看事件方法名。

![设置页的常用配置、高级与扩展入口、伙伴选择和工作场景](src/renderer/assets/review/after-settings.png)

「设置」列出七项常用配置。「高级与扩展」展开后可检查环境、Skills、MCP Servers 和提示词。在「弧岛伙伴」中可以选择单人工作室或多人舞台。收起编队设置会保留当前选择。

## 构建与测试

| 命令 | 检查内容 |
| --- | --- |
| `npm run typecheck` / `npm test` | 主进程和渲染进程类型检查、Vitest 回归 |
| `npm run verify` | 类型检查、测试和生产构建。构建前会清理 `dist/` 和 `.noobi-smoke/` |
| `npm run smoke:models` | 本地模拟 23 个 GPT 模型在两条链路上的选模、保存、重载与对话，无需供应商密钥 |
| `NOOBI_SMOKE_KEEP=1 npm run smoke:harness` | 使用真实 Codex 账户与图像生成能力，保留并打印临时项目。CLI 检查图片证明、构建和试玩配置，实际桌面试玩另验 |
| `npm run package:mac` | 在 Mac 上构建内置 Godot 的 DMG，输出到 `release/` |
| `npm run smoke:godot -- --bundled build/godot-runtime --3d` | 验证本地选用 Godot、3D 场景导出和预览文件，无需模型请求 |

构建机需准备已签名的标准版 Godot 4.app 和版本一致的单线程 Web 调试、发布模板。可通过 `NOOBI_GODOT_BIN` 指定应用路径。运行 `npm run build:main && npm run bundle:godot` 可单独准备开发资源，再执行上面的 3D 测试。安装包在 `Contents/Resources/godot-runtime/` 中附带 [Godot 许可](https://godotengine.org/license/)及第三方声明。

需要真实供应商联调时，在本机环境提供 `NOOBI_SMOKE_BASE_URL`、`NOOBI_SMOKE_MODEL`、`NOOBI_SMOKE_API_KEY`，再执行 `npm run smoke:provider-proxy` 和 `npx tsx scripts/api-agent-smoke.ts`。不要把密钥写进仓库、终端历史或截图。

[模型目录维护](docs/model-catalog.md) · [设计规范](docs/ui-style-guide.md) · [应用架构](docs/ARCHITECTURE.md) · [品牌与兼容标识](docs/debrand-audit.md)

## 来源与许可

Arcove 弧岛基于 [Innate-Labs/Noobi.ai](https://github.com/Innate-Labs/Noobi.ai) 开发。感谢原作者和贡献者。保留部分内部通信标识和旧目录读取逻辑，以兼容已有项目。

请参阅[上游许可说明](https://github.com/Innate-Labs/Noobi.ai#license)。本仓库没有为上游代码或素材另行授予使用或分发许可。第三方依赖沿用各自的许可。
