# Arcove 弧岛 · 全端去痕审计与协议迁移报告（任务包 D3-B）

- **产品品牌**：**Arcove 弧岛**
- **验收目标**：应用内一切用户可见面（界面文本、事件流、项目文件树、生成工作区模板、试玩报告、错误提示与系统弹窗）对 `/noobi/i` **0 命中**，且由防复发门禁单测 `src/main/debrandGuard.test.ts` 持续守护。

---

## 1. 审计汇总

| 审计维度 | 清扫前命中点 | 清扫后用户可见命中 | 验证手段 |
| :--- | ---: | ---: | :--- |
| 事件流与动态工具协议（`MEDIA_DYNAMIC_TOOLS` / `ApiAgentRuntime` / `eventMapper`） | 26 | **0** | `debrandGuard.test.ts` + `mediaToolBroker.test.ts` + `eventMapper.test.ts` |
| 生成工作区模板（Web & Godot 全量落盘路径与正文、`workspaceTemplate.ts`） | 82 | **0** | `debrandGuard.test.ts`（双引擎真实落盘全文件递归扫描） |
| 项目内隐藏目录与图标/试玩路径（`.noobi/` → `.arcove/`） | 19 | **0** | `projectInfrastructure.test.ts` + `projectIcon.test.ts` + `gameplayExperienceEvaluator.test.ts` |
| Harness 五类角色提示词契约（Planner / Implementer / Reviewer / Repair / Re-review） | 34 | **0** | `debrandGuard.test.ts` + `gameHarness.test.ts` |
| 宿主错误提示、设置说明、系统弹窗、3D 材质名、预览查询串 | 11 | **0** | `debrandGuard.test.ts` + 各模块单元测试 |
| **合计** | **172** | **0** | 全量 `npm run typecheck` + `npm test` 通过 |

---

## 2. 阶段二协议名与物理路径迁移对照表

### 2.1 动态工具协议名切换（一次性彻底切换）

| 旧协议名 | 新协议名 | 事件流中文展示映射（`toolDisplayLabels.ts` / `eventMapper.ts`） |
| :--- | :--- | :--- |
| `noobi_asset_list` | `arcove_asset_list` | 查询项目素材 |
| `noobi_asset_plan` | `arcove_asset_plan` | 规划素材工单 |
| `noobi_asset_register` | `arcove_asset_register` | 登记项目素材 |
| `noobi_audio_synthesize` | `arcove_audio_synthesize` | 合成程序音效 |
| `noobi_image_generate` | `arcove_image_generate` | 生成图片 |
| `noobi_audio_generate` | `arcove_audio_generate` | 生成音频 |
| `noobi_model3d_generate` | `arcove_model3d_generate` | 生成 3D 模型 |

> 同时将 `GAME_HARNESS_TOOLSET_VERSION` 由 `8` 递增至 `9`，确保存量项目续跑时自动创建挂载 `arcove_*` 工具契约的新耐久线程，不复用绑定旧工具名的会话。

### 2.2 工作区物理目录与标识迁移（写一律 `.arcove`，读兼容 `.noobi` 回落）

| 旧路径 / 标识 | 新路径 / 标识 | 存量旧项目兼容策略 |
| :--- | :--- | :--- |
| `.noobi/project.json` | `.arcove/project.json` | `projectStore` / `workspaceTemplate` 优先读 `.arcove/project.json`，`ENOENT` 时回落读 `.noobi/project.json`；同步策略时新写入 `.arcove/project.json` |
| `.noobi/playtest.json` | `.arcove/playtest.json` | `gameplayExperienceEvaluator` 优先读 `.arcove/playtest.json`，`ENOENT` 时回落读 `.noobi/playtest.json` |
| `.noobi/icon.png` | `.arcove/icon.png` | `projectIcon` 新生成一律写入 `.arcove/icon.png`；读取时若不存在则安全回落读取 `.noobi/icon.png` |
| `.codex/skills/noobi-game-builder/SKILL.md` | `.codex/skills/arcove-game-builder/SKILL.md` | `synchronizeWorkspaceHostPolicy` 支持从旧路径读取并原子迁移写入新路径；文件树自动隐藏/合并旧路径 |
| `resources/noobi-runtime-icon.svg` | `resources/arcove-runtime-icon.svg` | Godot 新项目生成星环行星矢量图标（靛蓝 `#554BE2` + 薄荷绿 `#56E7BF`），替换原像素鸭嘴兽 SVG |
| `noobi-browser-neutral` / `noobi-godot-4-neutral` | `arcove-browser-neutral` / `arcove-godot-4-neutral` | 新项目元数据统一写入 `arcove-*-neutral` |
| `<!-- NOOBI:HOST-RUNTIME-POLICY:START/END -->` | `<!-- ARCOVE:HOST-RUNTIME-POLICY:START/END -->` | 同步时自动剥离旧 `NOOBI:` 与新 `ARCOVE:` 托管块并统一写入 `ARCOVE:` 托管块 |

---

## 3. 用户可见面逐项清扫清单（位置 · 原文 · 改后）

| 位置 | 原文（摘要） | 改后（摘要） |
| :--- | :--- | :--- |
| `src/main/eventMapper.ts`（`dynamicToolCall` / `mcpToolCall`） | `素材工具 noobi_image_generate` / `工具 fs_read` | `素材工具 · 生成图片` / `工具 · 读取文件`（全部映射为中文展示名） |
| `src/renderer/components/EventStream.tsx` + `src/renderer/toolDisplayLabels.ts` | 直接渲染 `event.title` 原始工具协议名 | 经 `formatEventTitleForDisplay` 映射为中文展示名（兼容历史持久化日志） |
| `src/renderer/components/Inspector.tsx:544` | `src="${payload.previewUrl}?noobi=${previewRevision}"` | `src="${payload.previewUrl}?arcove=${previewRevision}"` |
| `src/main/projectStore.ts`（`listProjectFiles` / `readProjectFile`） | 文件树直接暴露旧项目 `.noobi` 与 `noobi-game-builder` | 文件树统一别名合并展示为 `.arcove` 与 `arcove-game-builder`，点击读取自动回落 |
| `src/main/projectStore.ts:284,990-1007` | `这个文件夹已经绑定到另一个 NooBi 游戏。` / `不是 NooBi 游戏文件夹：缺少 .noobi/project.json` | `这个文件夹已经绑定到另一个 Arcove 游戏。` / `不是 Arcove 游戏文件夹：缺少 .arcove/project.json` |
| `src/main/main.ts:2031,2053,2357` | `调用 noobi_audio_generate` / `保持 .noobi/playtest.json` / `NooBi 会核对项目身份` | `调用 arcove_audio_generate` / `保持 .arcove/playtest.json` / `Arcove 弧岛会核对项目身份` |
| `src/main/godotEnvironmentService.ts:316` | `检测到 Godot ${version}；Noobi.ai 当前需要 Godot 4.x。` | `检测到 Godot ${version}；Arcove 弧岛当前需要 Godot 4.x。` |
| `src/main/imageGenerationSkillPolicy.ts:47` | `ImageGen 是 Noobi.ai 的宿主必需 Skill，不能停用` | `ImageGen 是 Arcove 弧岛的宿主必需 Skill，不能停用` |
| `src/main/promptTemplateStore.ts:47` | `追加到需求拆解与生产规划阶段，不会替换 Noobi 的安全和素材契约。` | `追加到需求拆解与生产规划阶段，不会替换 Arcove 弧岛的安全和素材契约。` |
| `src/main/gameplayExperienceEvaluator.ts:374-395` | `缺少 .noobi/playtest.json 自动试玩配置` 等 3 处错误文案 | `缺少 .arcove/playtest.json 自动试玩配置` 等 3 处错误文案 |
| `src/main/mediaToolBroker.ts:80-275,433,955` | 工具描述含 `Noobi.ai`、`provider: 'noobi-procedural-audio'`、回退指令含 `noobi_*` | 全部改为 `Arcove`、`provider: 'arcove-procedural-audio'`、`arcove_*` |
| `src/main/proceduralModel3d.ts:146,184` | 生成 `.glb` 内材质名 `NoobiMaterial1..N` | `ArcoveMaterial1..N` |
| `src/main/previewServer.ts:429-436` | Godot 预览注入 `<script id="noobi-godot-branding-guard">` | `<script id="arcove-godot-branding-guard">`（保留旧 ID 幂等识别） |
| `src/main/workspaceTemplate.ts`（`index.html`） | `Noobi.ai 中性项目脚手架 · Agent 将根据你的需求替换此画面` | `Arcove 弧岛 · 中性项目脚手架 · Agent 将根据你的需求替换此画面` |
| `src/main/workspaceTemplate.ts`（`src/main.js` / `scripts/main.gd`） | `NOOBI_HOST_GENERATED_NEUTRAL_STARTER`、`NOOBI.AI · NEUTRAL ... STARTER`、`dataset.noobiStarter` | `ARCOVE_HOST_GENERATED_NEUTRAL_STARTER`、`ARCOVE · NEUTRAL ... STARTER`、`dataset.arcoveStarter` |
| `src/main/workspaceTemplate.ts`（`AGENTS.md` / `SKILL.md` / `GAME_DESIGN.md` / `README.md` / `project.godot`） | `Noobi.ai` 自称、`noobi_*` 工具名、`.noobi/*` 路径 | 全面重写为 `Arcove` 口吻、`arcove_*` 工具名、`.arcove/*` 路径 |
| `src/main/gameHarness.ts` & `src/main/projectIconAgent.ts` | 角色提示词自称 `Noobi.ai` / `Noobi`、`noobi_*`、`.noobi/*` | 机械替换为 `Arcove`、`arcove_*`、`.arcove/*` |

---

## 4. 内部保留允许清单（永不渲染给用户，逐条说明理由）

| 类别 | 具体位置 / 字面量 | 保留理由与不渲染证明 |
| :--- | :--- | :--- |
| Electron IPC 通道与 Preload 桥 | `noobi:*` 通道名、`window.noobi`（`preload.cts` / `main.ts` / `App.tsx`） | 任务书 §1 明确允许保留；仅用于主进程与渲染进程内部 IPC 通信，永不进入 DOM 文本。 |
| 应用本地数据目录与存档键 | `app.setPath('userData', join(..., 'Noobi.ai'))`、`noobiPackOverrideId` 等存储字段 | 保持与 D2 验收决定一致，避免升级后丢失用户已保存的加密 API Key、项目列表与偏好配置。 |
| 存量项目只读回落路径常量 | `projectStore.ts`、`workspaceTemplate.ts`、`gameplayExperienceEvaluator.ts`、`projectIcon.ts`、`webProductionBuild.ts` 中的 `.noobi` 只读回落分支 | 仅用于兼容打开和续跑历史存量项目，新写入一律走 `.arcove`，且文件树展示层已重写为 `.arcove`。 |
| 渲染层内部样式选择器与状态枚举键 | `className="noobi-*"`、`data-noobi-*`、`--noobi-pivot-x/y`、DOM `id`（`project-noobi-crew-editor`、`noobi-character-step-title`）、枚举值 `'noobi'`（设置页分栏键，界面渲染标题为「弧岛伙伴」）、`'mini-noobi'`（彩蛋枚举键，界面渲染文案为「彩蛋：迷你小弧来帮忙了」）、`'noobi_api'`（Codex 内部 provider 槽位 ID） | 均为内部 CSS/DOM 钩子或代码枚举判别值，受 `debrandGuard.test.ts` 白名单精确约束，界面无任何可见文本输出。 |
| 开发者环境变量名 | `NOOBI_CODEX_BIN`、`NOOBI_GODOT_BIN`、`NOOBI_LLM_PROXY_TOKEN`、`NOOBI_SMOKE_*` | 仅用于命令行开发调试与进程内代理鉴权，不向终端用户界面展示。 |
