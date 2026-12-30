# Arcove 弧岛 · 版本说明 / Release notes

[简体中文指南](README.md) · [English guide](README.en.md) · [v1.0.0](#v100) · [v0.2.0](#v020) · [v0.1.0](#v010)

## v1.0.0

2026-12-30 · [GitHub Release](https://github.com/yuezehan49-dot/arcove/releases/tag/v1.0.0) · [对应源码 / Source](https://github.com/yuezehan49-dot/arcove/tree/v1.0.0)

**Arcove 弧岛 1.0** 现已内置 Godot 4.6 和 Web 导出模板。在首页输入「做一款 3D 迷宫游戏」，弧岛会自动选用 Godot，无需单独下载安装引擎。

### 这一版可以做什么

- **创建和试玩**　明确要求 3D 时在本机选用 Godot。指定 Three.js 或 WebGL 时使用 Web。已有项目保留原引擎。引擎或 Web 模板缺失时，从提示进入「环境管理」即可检查。
- **专注画布**　收起制作助手或创意简报，给预览留出空间。事件流可切换简洁和详细视图。「高级与扩展」集中放置环境、Skills、MCP 和提示词设置。
- **排查试玩失败**　试玩清单有误时，提示会指出具体步骤。加载、渲染和操作检查会标明尚未执行。只读审查角色检查已有产物，构建和正式试玩由可写角色与宿主完成。

### 在 Mac 上安装

下载 [Arcove-1.0.0-arm64.dmg](https://github.com/yuezehan49-dot/arcove/releases/download/v1.0.0/Arcove-1.0.0-arm64.dmg) 和[同名校验文件](https://github.com/yuezehan49-dot/arcove/releases/download/v1.0.0/Arcove-1.0.0-arm64.dmg.sha256)，放在同一目录。此版适用于 Apple 芯片 Mac，约 449 MiB。

```sh
shasum -a 256 -c Arcove-1.0.0-arm64.dmg.sha256
```

显示 `OK` 后打开 DMG，将 Arcove 拖入「应用程序」。升级前请退出旧版。此包使用临时签名，未经 Apple 公证。模型和媒体服务需自行配置，模型访问权限由账号决定。

**发布验证**　470 项自动化测试通过。23 个 GPT 模型在两条链路上共通过 46 次本地模拟。已从安装包内的 Godot 导出基础项目和 3D 场景并验证预览文件。模拟测试未调用真实供应商。

### English

Arcove 1.0 includes Godot 4.6 and its Web export templates. Start a 3D project without installing an editor. Explicit Three.js and WebGL requests use Web. Existing projects keep their engine. **专注画布** hides the assistant, and **高级与扩展** groups advanced settings. Playtest errors identify the failing configuration step and distinguish checks that have yet to run.

On Apple silicon, save the DMG and checksum together and run the command above. Look for `OK`, quit the previous version, open the image and drag Arcove into Applications. This build is ad hoc signed and has not been notarized by Apple. Bring your own model account or API settings. All 470 automated tests and 46 local model simulations passed. The packaged editor exported both a starter project and a 3D scene. The simulations do not establish live provider access.

**SHA-256**　`64d9878be9be0c31fd28fadf1f2bd1908f26a4eb3d99b0056e3791658e6a398d`

| 工作台 · Workspace | 设置 · Settings |
| --- | --- |
| ![工作台和创意简报](src/renderer/assets/review/after-workbench.png) | ![常用配置和高级设置入口](src/renderer/assets/review/after-settings.png) |

## v0.2.0

2026-12-30 · [GitHub Release](https://github.com/yuezehan49-dot/arcove/releases/tag/v0.2.0) · [对应源码 / Source](https://github.com/yuezehan49-dot/arcove/tree/v0.2.0)

### 模型目录与项目选模 · Model catalog and per-project settings

- 在首页、工作台和设置中搜索内置模型、查看服务返回的模型或手填模型 ID。内置目录含 8 个系列的 84 项，其中 GPT 有 23 项。账户或供应商返回的额外条目会改变显示总数。目录收录不代表账户已获授权。
- 选择模型和推理强度后，项目会自动保存，下一轮发送时生效。重置即可跟随默认值。切换制作内核将清除项目选模并开始新会话。
- 通过本机代理使用 Codex 或直接使用自研 API 内核时，支持的 GPT 模型会传递所选的低、中、高档位。发布验证通过 443 项自动化测试和 138 个本地模拟组合。真实供应商权限和计费未在这些模拟中验证。

Search 84 built-in entries across eight families, browse the provider list or enter a custom model ID. Your model and reasoning effort are saved per project for the next turn. Reset to follow the default. Changing the runtime clears the override and starts a new session. Local tests covered 23 GPT IDs at three effort levels on both routes. Provider access depends on your account.

### Mac 安装包 · Apple silicon

[下载 DMG · 243 MiB](https://github.com/yuezehan49-dot/arcove/releases/download/v0.2.0/Arcove-0.2.0-arm64.dmg) · [下载校验文件 / Checksum](https://github.com/yuezehan49-dot/arcove/releases/download/v0.2.0/Arcove-0.2.0-arm64.dmg.sha256)

将两个文件放在同一目录，执行下方命令，结果应为 `Arcove-0.2.0-arm64.dmg: OK`。打开 DMG，将 Arcove 拖入「应用程序」。此版本使用临时签名，未经 Apple 公证。

Save both files together and run the check below. Confirm that it prints `OK` before opening the DMG and dragging Arcove into Applications. This build is ad hoc signed and has not been notarized by Apple.

```sh
shasum -a 256 -c Arcove-0.2.0-arm64.dmg.sha256
```

SHA-256　`21b66027373a6ad7ca935648c5bcf2405f4576c12c365637decf08cdd9c56fa6`

## v0.1.0

2026-12-26 · [GitHub Release](https://github.com/yuezehan49-dot/arcove/releases/tag/v0.1.0)

首个 Apple 芯片 Mac 预览版，支持 Web 和 Godot 4 项目、素材制作及试玩。

First Apple silicon preview with Web and Godot 4 projects, asset creation and playtesting.

`Arcove-0.1.0-arm64.dmg` · SHA-256　`c551d36edae74b75227c94a885f892e379f62d33417f0d53b4683df354eedd5a`
