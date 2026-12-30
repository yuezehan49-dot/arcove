<div align="center">
  <p><a href="README.md">简体中文</a> · <strong>English</strong></p>
  <img src="src/renderer/assets/arcove/mark.svg" width="76" height="76" alt="Arcove">
  <h1>Arcove 弧岛</h1>
  <p>Turn a game idea into a local Web or Godot 4 project you can play, inspect and edit.</p>
  <p><code>macOS</code> · <code>Godot 4.6</code> · <code>Electron</code> · <code>React 19</code> · <code>TypeScript</code> · <code>Vite</code></p>
  <p><strong><a href="https://github.com/yuezehan49-dot/arcove/releases/download/v1.0.0/Arcove-1.0.0-arm64.dmg">Download v1.0.0 · Apple Silicon</a></strong> · <a href="https://github.com/yuezehan49-dot/arcove/releases/download/v1.0.0/Arcove-1.0.0-arm64.dmg.sha256">Checksum</a> · <a href="RELEASE_NOTES.md">Release notes</a></p>
  <p><a href="#installation">Install</a> · <a href="#making-3d-games-with-godot">3D games</a> · <a href="#models-and-image-services">Models</a> · <a href="#make-your-first-game">First game</a> · <a href="#workbench-and-settings">Workbench</a> · <a href="#build-and-test">Build and test</a> · <a href="#credits-and-license">License</a></p>
</div>

![Arcove workbench with a project brief and assistant to the left of the eight production stages and preview](src/renderer/assets/review/after-workbench.png)

**[Arcove 1.0](https://github.com/yuezehan49-dot/arcove/releases/tag/v1.0.0)** bundles Godot 4.6 and Web export templates on Apple silicon. Describe a 3D game to select Godot automatically, choose a model per project and use **专注画布** to give the preview more room.

Project files, assets and playtest records stay on your Mac. Arcove sends relevant content to the model and media services you select. Your providers may charge for those requests.

## Installation

### Install on Mac

1. Download the DMG and its checksum above into the same folder. This build is about 449 MiB and requires Apple Silicon.
2. Run the following command in that folder. Expect `Arcove-1.0.0-arm64.dmg: OK`. The [release notes](RELEASE_NOTES.md) also list the SHA-256 digest.
3. Open the DMG, drag **Arcove** into **Applications**, eject the image and launch Arcove from Applications.

```sh
shasum -a 256 -c Arcove-1.0.0-arm64.dmg.sha256
```

This release is ad hoc signed and has not been notarized by Apple. If macOS shows a warning, verify the source and checksum first, then consult [Apple’s guide to opening apps](https://support.apple.com/en-us/102445).

### Run from source

Use Git, Node.js 22 and npm 10 or newer. If you already have the source, start at `npm ci`. To reproduce the released code, run `git switch --detach v1.0.0` before installing dependencies.

```sh
git clone https://github.com/yuezehan49-dot/arcove.git
cd arcove
npm ci
npm run dev
```

Look for **今天想做什么游戏？** on the home screen. Projects default to `~/Arcove Games`. Change the path in **设置 → 项目默认值** (Settings → Project defaults).

### Making 3D games with Godot

The 1.0 Mac installer includes Godot 4.6 and the matching Web templates. No separate download is required. Start a project with “Make a 3D maze game” to select Godot locally. The preview uses `build/web/index.html`. Explicit Three.js or WebGL requests select Web. Existing projects keep their engine.

Check the engine source and Web templates in **设置 → 高级与扩展 → 环境管理** (Settings → Advanced → Environment). If you previously selected another editor, choose **恢复自动查找** to restore automatic detection. Game generation still requires a working model account or API configuration.

## Models and image services

The installer ships without account credentials or API keys. Choose a runtime under **设置 → Agent 内核** and configure the matching services.

| Runtime and connection | Model setup | Image generation |
| --- | --- | --- |
| Codex App Server with ChatGPT | Sign in under **Codex 账户** and leave external model providers disabled | Use Codex ImageGen if available to your account, or enable an image provider under **媒体 API** |
| Codex App Server with a provider | Enable a compatible provider in **LLM Provider** to use the local proxy | Enable an image provider under **媒体 API** |
| **自研 API 内核** (direct API) | Configure a Chat Completions provider with streaming and tool calls in **LLM Provider**. No Codex sign-in is required | Enable an image provider under **媒体 API** |

For provider mode, enter a name, Base URL and API key, choose the model, check **启用供应商** and click **保存供应商**. **获取供应商模型** fetches the provider’s list. **测试连通** tests the listing endpoint only. Generation access and tool support depend on the selected model and your account.

![Search the catalog, browse the provider list or type a custom model ID](src/renderer/assets/review/after-model-catalog.png)

**Models are saved per project.** Click the model below the workbench input, search for a model or type an ID, then select a supported reasoning level. Changes save automatically and apply to the next message. Reset to follow the defaults. Wait for a running task to finish before switching. Changing runtimes starts a new session and clears the project override.

The [built-in catalog](docs/model-catalog.md) has 84 entries across eight families, including 23 GPT IDs. The picker merges these with models from your account or provider, so the visible count varies. Ultra is a reasoning level, subject to runtime support.

## Make your first game

![Home screen with the prompt editor, model picker and inspiration buttons](src/renderer/assets/review/after-home.png)

When **工作室已就绪** appears, enter the following prompt and click Send or press `⌘ + Enter`. You can also attach references such as images, documents, audio or GLB models. The project still requires an image generated through a supported service.

> Build a single-screen top-down game. Move a signal collector with the arrow keys to collect five energy nodes while dodging moving obstacles. Hitting an obstacle loses the round. Collecting all five wins. Show progress and let me press R to restart.

1. **Follow production.** The eight stages run from **需求拆解** (Brief) to **完成交付** (Delivery). Check commands and target directories before approving requests.
2. **Playtest.** In **预览**, check movement, pickup counts, collisions, victory and `R` to restart. Inspect failed asset jobs under **素材** and project code in **文件**.
3. **Refine the game.** Ask for a change such as “Keep the first two nodes still. Speed up obstacles only after I collect the third.” Check the timing in the rebuilt game.

## Workbench and settings

Click **专注画布** to hide the assistant and **展开助手** to bring it back. Toggle **创意简报** to show the project brief. **简洁** folds long messages, while **详细** also shows event method names.

![Common settings, advanced controls, studio companions and scenes](src/renderer/assets/review/after-settings.png)

**设置** lists seven common sections. Expand **高级与扩展** for the environment, Skills, MCP Servers and prompts. **弧岛伙伴** lets you choose a solo studio or team stage. Collapsing the team settings preserves your selection.

## Build and test

| Command | Result |
| --- | --- |
| `npm run typecheck` / `npm test` | Check renderer and main process types, then run the Vitest suite |
| `npm run verify` | Run type checks, tests and a production build. The build clears `dist/` and `.noobi-smoke/` first |
| `npm run smoke:models` | Exercise project selection, persistence, reload and chat for 23 GPT IDs on both runtimes using a local mock |
| `NOOBI_SMOKE_KEEP=1 npm run smoke:harness` | Use a real Codex account with image generation and print the retained project path. The CLI checks image provenance, build output and the playtest manifest. Desktop gameplay still needs separate verification |
| `npm run package:mac` | Create a Mac DMG with embedded Godot under `release/` |
| `npm run smoke:godot -- --bundled build/godot-runtime --3d` | Check local engine selection, 3D scene export and preview files without calling a model |

The build machine needs a signed standard Godot 4.app and matching single-threaded Web debug and release templates. Set `NOOBI_GODOT_BIN` to select a specific application. Run `npm run build:main && npm run bundle:godot` to stage the resources for development before running the 3D check. The app includes the [Godot license](https://godotengine.org/license/) and third-party notices in `Contents/Resources/godot-runtime/`.

For live provider checks, supply `NOOBI_SMOKE_BASE_URL`, `NOOBI_SMOKE_MODEL` and `NOOBI_SMOKE_API_KEY` in the local environment, then run `npm run smoke:provider-proxy` and `npx tsx scripts/api-agent-smoke.ts`. Keep credentials out of Git, shell history and screenshots.

[Model catalog](docs/model-catalog.md) · [Design guide](docs/ui-style-guide.md) · [Architecture](docs/ARCHITECTURE.md) · [Compatibility notes](docs/debrand-audit.md)

## Credits and license

Arcove builds on [Innate-Labs/Noobi.ai](https://github.com/Innate-Labs/Noobi.ai). Thanks to the original authors and contributors. Some internal identifiers and fallback paths remain for compatibility with existing projects.

See the [upstream license notice](https://github.com/Innate-Labs/Noobi.ai#license). This repository grants no additional rights to use or distribute upstream code or assets. Third-party dependencies retain their respective licenses.
