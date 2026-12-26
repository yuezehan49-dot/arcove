<div align="center">
  <p><a href="README.md">简体中文</a> · <strong>English</strong></p>
  <img src="src/renderer/assets/arcove/mark.svg" width="76" height="76" alt="Arcove">
  <h1>Arcove 弧岛</h1>
  <p>Turn a game idea into a playable Web or Godot 4 project you can inspect and edit.</p>
  <p><code>macOS</code> · <code>Electron</code> · <code>React</code> · <code>TypeScript</code> · <code>Vite</code></p>
  <p><strong><a href="https://github.com/yuezehan49-dot/arcove/releases/download/v0.1.0/Arcove-0.1.0-arm64.dmg">Download v0.1.0 for Mac · Apple Silicon</a></strong> · <a href="https://github.com/yuezehan49-dot/arcove/releases/tag/v0.1.0">Release notes and SHA-256</a></p>
  <p><a href="#run-from-source">Run from source</a> · <a href="#choose-a-runtime">Choose a runtime</a> · <a href="#make-your-first-game">Make your first game</a> · <a href="#build-and-test">Build and test</a> · <a href="#credits-and-license">Credits and license</a></p>
</div>

![Arcove building Signal Garden, with the project brief and assistant on the left and eight production stages above the studio](src/renderer/assets/review/after-workbench.png)

**Developer preview for macOS.** Project files stay on your machine. Inspect code changes, retry failed assets, and review playtest results before asking for a specific change. Arcove sends model and media requests to your configured services, which may charge for usage. The app interface is in Simplified Chinese.

## Install on Mac

1. Sign in to a GitHub account with repository access and download `Arcove-0.1.0-arm64.dmg`. This build supports Apple Silicon Macs only.
2. Open the DMG, drag **Arcove** to **Applications**, eject the disk image, and open Arcove from Applications.
3. Open **设置** (Settings) in the upper right to [choose a runtime](#choose-a-runtime) and set up image generation. The installer contains no account credentials or API keys.

This preview uses an ad hoc signature. It has no Developer ID signature or Apple notarization, so macOS may block the first launch. Verify the download source and SHA-256 on the release page and see [Apple’s guidance on opening apps safely](https://support.apple.com/en-us/102445).

## Run from source

To develop from source, install Git, Node.js 22, and npm 10 or newer on macOS.

```bash
git clone https://github.com/yuezehan49-dot/arcove.git
cd arcove
npm ci
npm run dev
```

Look for **今天想做什么游戏？** on the home screen. Open **设置** (Settings) in the top right. Under **项目默认值** (Project defaults), check where new projects will be saved. The default folder is named `Arcove Games`.

![Arcove home screen with a game prompt, attachment controls, model picker and recent projects](src/renderer/assets/review/after-home.png)

## Choose a runtime

| Runtime | Model setup | Image generation |
| --- | --- | --- |
| Codex App Server | Sign in under **Codex 账户**, or enable a compatible provider through the local Codex proxy | Codex ImageGen or an external image service |
| **自研 API 内核** (direct API) | Use an OpenAI Chat Completions compatible provider with streaming and tool calls. No Codex login is required. | Enable an external image service under **媒体 API** |

To use your own model, open **设置 → LLM Provider → 新增供应商**. Enter the provider name, model ID, base URL, and API key. Select **启用供应商** and click **保存供应商**. Only one provider can be active at a time. Arcove stores keys locally using Electron `safeStorage`.

Open **设置 → Agent 内核**, select a runtime, and click **保存设置** (Save). Changing the default from the home screen affects new projects. Switching within a project preserves its files and starts a new session. If the home screen says **配置图像服务**, configure image generation in **媒体 API**. Reference images do not satisfy the generated image requirement.

## Make your first game

Try **Signal Garden**, the example in the screenshots. When you see **工作室已就绪** (Studio ready), paste this prompt and click the arrow in the lower right of the input area.

> Build a single-screen, top-down game. Move a signal collector with the arrow keys. Collect five energy nodes while avoiding moving obstacles. A collision ends the round. Collect all five to win. Show a counter and let me press R to restart immediately.

1. **Follow production.** The eight stages run from **需求拆解** (brief) to **完成交付** (delivery). Review the command and target project before approving any request.
2. **Check the result.** In **预览** (Preview), test movement, collisions, winning, and restarting. Open **素材** (Assets) to inspect failures and select **重新生成** to retry. Open **文件** (Files) to review the code.
3. **Iterate.** Ask the assistant to keep the first two nodes stationary and speed up obstacles only after the third pickup. Play again to check the timing. If verification fails, inspect the failed steps in **体验评测** (Playtest report).

Under **设置 → 弧岛伙伴**, choose a character and a studio independently or configure a crew. The studio animation shows work in progress. The game preview becomes available after a successful build.

![The companion settings screen with five selectable characters](src/renderer/assets/review/after-settings.png)

## Build and test

| Command | Result |
| --- | --- |
| `npm run verify` | Run type checks, tests, and a production build |
| `npm run smoke:ui` | Open an isolated test window and capture `.noobi-smoke/workbench.png` |
| `npm run package:mac` | Build a local DMG under `release/` |

Godot projects require Godot 4 and matching Web export templates. Check them under **设置 → 环境管理**. The current Godot delivery target is a Web export.

**Integration coverage.** Both the Codex proxy streaming turn and the direct runtime's `fs_write` call passed against a local mock. Live provider behavior remains unverified. To run the live checks, securely supply `NOOBI_SMOKE_BASE_URL`, `NOOBI_SMOKE_MODEL`, and `NOOBI_SMOKE_API_KEY` in the terminal environment. Keep secrets out of Git and shell history.

```bash
npm run smoke:provider-proxy
npx tsx scripts/api-agent-smoke.ts
```

The first command expects Codex to return `OK`. The second checks that the temporary workspace contains `smoke.txt` with the text `API_AGENT_OK`.

## Credits and license

Arcove builds on [Innate-Labs/Noobi.ai](https://github.com/Innate-Labs/Noobi.ai). It adds provider configuration, a direct API runtime, the Arcove interface, and vector companions. Some internal identifiers, configuration keys, and directories retain the upstream name for compatibility.

The [upstream license notice](https://github.com/Innate-Labs/Noobi.ai#license) states that an open-source license has yet to be published. This repository grants no additional rights to use or distribute upstream code or assets. Third-party dependencies retain their own licenses.
