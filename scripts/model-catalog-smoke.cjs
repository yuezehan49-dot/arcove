/**
 * Offline desktop acceptance: real preload, project store, Codex + proxy and API runtime.
 * The server only returns a planning reply. Stop before implementation or media generation.
 */
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { createServer } = require('node:http');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { pathToFileURL } = require('node:url');

const root = resolve(__dirname, '..');
const load = (file) => import(pathToFileURL(join(root, 'dist', file)).href);

if (!process.versions.electron) {
  const profile = fs.mkdtempSync(join(tmpdir(), 'arcove-catalog-'));
  try {
    const env = { ...process.env, HOME: profile, CODEX_HOME: join(profile, 'codex-home') };
    for (const name of Object.keys(env)) {
      if (/^(NOOBI_|OPENAI_|ELECTRON_RUN_AS_NODE|CODEX_API_KEY)/.test(name)) delete env[name];
    }
    for (const name of ['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY']) {
      env[name] = env[name.toLowerCase()] = 'http://127.0.0.1:1';
    }
    env.NO_PROXY = env.no_proxy = 'localhost,127.0.0.1,::1';
    const child = spawnSync(require('electron'), [__filename, profile], { env, stdio: 'inherit', timeout: 360_000 });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, 'Desktop smoke failed');
    assert(fs.existsSync(join(profile, 'passed')), 'Missing desktop smoke completion marker');
  } finally {
    fs.rmSync(profile, { recursive: true, force: true });
  }
} else {
  const { app, BrowserWindow, dialog } = require('electron');
  const profile = process.argv[2];
  app.disableHardwareAcceleration();
  app.setPath('userData', profile);
  app.setPath('sessionData', profile);
  app.commandLine.appendSwitch('use-mock-keychain');
  if (process.platform === 'darwin') {
    app.setActivationPolicy('prohibited');
    app.dock?.hide();
    // The script entry point has no application icon or visible window.
    if (app.dock) app.dock.setIcon = () => {};
  }
  BrowserWindow.prototype.show = BrowserWindow.prototype.showInactive = () => {};
  dialog.showErrorBox = () => { console.error('Desktop startup failed'); app.exit(1); };
  const timer = setTimeout(() => { console.error('Catalog smoke timeout'); app.exit(1); }, 330_000);
  const key = randomUUID();
  const requests = [];
  let current;
  const server = createServer(async (req, res) => {
    if (!current || req.headers.authorization !== 'Bearer ' + key) return res.writeHead(401).end();
    if (req.method === 'GET' && req.url === '/v1/models') {
      return res.end(JSON.stringify({ data: current.ids.map((id) => ({ id })) }));
    }
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return res.writeHead(404).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    const { model, reasoning_effort, messages } = JSON.parse(body);
    requests.push({ model, effort: reasoning_effort, containsPrompt: JSON.stringify(messages).includes(current.prompt) });
    // Bound the follow-up even if the CLI has not registered the interruption yet.
    const reply = requests.length === 1 ? current.reply : 'OK';
    if (requests.length > 1) await delay(900);
    if (res.destroyed) return;
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    for (const delta of [{ role: 'assistant' }, { content: reply }, {}]) {
      res.write('data: ' + JSON.stringify({
        id: 'chatcmpl-local', object: 'chat.completion.chunk', model,
        choices: [{ index: 0, delta, finish_reason: Object.keys(delta).length ? null : 'stop' }],
      }) + '\n\n');
    }
    res.end('data: [DONE]\n\n');
  });

  async function testCatalog(win, ids, project) {
    const view = win.webContents;
    const js = (expr) => view.executeJavaScript(expr, true);
    const element = (selector) => 'document.querySelector(' + JSON.stringify(selector) + ')';
    const trigger = element('.composer-controls .home-model-trigger');
    const menu = element('.home-model-menu');
    const prompt = element('.composer textarea');
    const search = element('[aria-label="搜索模型"]');
    const options = '[...document.querySelectorAll(".home-model-menu [role=option]")]';
    const until = async (expr) => {
      const end = Date.now() + 15_000;
      while (!await js('Boolean(' + expr + ')')) {
        if (Date.now() > end) throw new Error('Timeout waiting for ' + expr);
        await delay(35);
      }
    };
    const click = async (expr) => {
      await until(`(${expr}) && !(${expr}).disabled`);
      await js(`(${expr}).click()`);
      await delay(35);
    };
    const fill = async (expr, value) => {
      await until(expr);
      await js(`(() => {
        const n = ${expr};
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(n), 'value').set.call(n, ${JSON.stringify(value)});
        n.dispatchEvent(new Event('input', { bubbles: true }));
      })()`);
      await delay(35);
    };
    const enter = async () => {
      await click(element('.project-item'));
      await until(`${trigger} && !${trigger}.disabled && !${prompt}.disabled`);
    };
    await until(element('.home-model-trigger'));
    const gateway = 'http://127.0.0.1:' + server.address().port;
    const provider = { name: 'Local', model: 'mock-default', baseUrl: gateway + '/v1', apiKey: key, enabled: true };
    const image = { capability: 'image', provider: 'custom-image', model: 'unused', endpoint: gateway + '/image', apiKey: randomUUID(), enabled: true };
    await js(`window.noobi.saveMediaProvider(${JSON.stringify(image)})`);
    const providerId = await js(`window.noobi.saveLlmProvider(${JSON.stringify(provider)}).then(s => s.providers[0].id)`);
    const storage = join(profile, 'projects.json');
    const saved = () => JSON.parse(fs.readFileSync(storage, 'utf8')).projects.find(p => p.id === project.id);
    await enter();
    for (const engine of ['codex', 'api']) {
      if (engine === 'api') {
        await js(`window.noobi.saveProjectAgentRuntime(${JSON.stringify(project.id)}, "api")`);
        assert.equal(saved().modelEffort, null);
        assert.equal(saved().model, null);
      }
      for (const [index, id] of ids.entries()) {
        const effort = ['high', 'low', 'medium'][index % 3];
        current = { ids, prompt: 'Check-' + randomUUID(), reply: 'Reply-' + randomUUID() };
        requests.length = 0;
        await click(trigger);
        await click(`[...${menu}.querySelectorAll('button')].find(b => b.textContent.includes('获取供应商模型'))`);
        await until(`${menu}.innerText.includes('供应商 ${ids.length}')`);
        await fill(search, id);
        await click(`${options}.find(b => b.querySelector("small")?.textContent === ${JSON.stringify(id)})`);
        await until(`!${menu} && ${trigger}.title === ${JSON.stringify(id)}`);
        await click(trigger);
        await click(element('.home-model-row:nth-child(2)'));
        await click(`${options}.find(b => b.querySelector("small")?.textContent === "${effort.toUpperCase()}")`);
        await until(`!${menu} && !${trigger}.disabled`);
        const record = saved();
        assert.equal(record.model, id);
        assert.equal(record.modelProviderId, providerId);
        assert.equal(record.modelEffort, effort);
        assert.equal(record.agentRuntime, engine);

        // Recreate the renderer, including all React state, before sending.
        const ready = new Promise(resolve => view.once('did-finish-load', resolve));
        view.reload();
        await ready;
        await enter();
        assert.equal(await js(trigger + '.title'), id);
        assert.equal(await js(trigger + '.querySelector("em").textContent'), { high: '高', low: '低', medium: '中' }[effort]);
        await fill(prompt, current.prompt);
        await click(element('.composer-action.is-send'));
        await until(`document.querySelector(".event-stream").innerText.includes("${current.reply}")`);
        // Let the next turn start so the stop request has a concrete turn ID.
        for (let i = 0; i < 80 && requests.length < 2; i++) await delay(30);
        assert.deepEqual(requests[0], { model: id, effort, containsPrompt: true });
        assert(requests.every(r => r.model === id && r.effort === effort));
        assert(await js(trigger + '.disabled'));
        await js(`window.noobi.stopProject(${JSON.stringify(project.id)})`);
        await until(`!${trigger}.disabled`);
        assert.equal(saved().modelEffort, effort);
        console.log('PASS', engine, id, effort, 'saved reloaded sent replied');
      }
      await click(trigger);
      await click(element('[aria-label="重置为默认设置"]'));
      await until(`!${trigger}.disabled && ${trigger}.title === "mock-default"`);
      assert.equal(saved().model, null);
      assert.equal(saved().modelEffort, null);
    }
    assert(!win.isVisible());
    assert(!fs.readFileSync(storage, 'utf8').includes(key));
    assert(!fs.readFileSync(join(profile, 'llm-provider.json'), 'utf8').includes(key));
    fs.writeFileSync(join(profile, 'passed'), 'ok');
    console.log('PASS', ids.length, 'models × 2 runtimes / local only');
  }

  function fail(error) {
    console.error('Catalog smoke failed:', String(error).replaceAll(key, '[redacted]').slice(0, 400));
    app.exit(1);
  }
  (async () => {
    const { MODEL_CATALOG } = await load('shared/modelCatalog.js');
    const ids = MODEL_CATALOG.filter(x => x.series === 'GPT').map(x => x.id);
    assert(ids.length >= 23 && new Set(ids).size === ids.length);
    const { ProjectStore } = await load('main/projectStore.js');
    const workspace = join(profile, 'projects');
    const store = new ProjectStore(join(profile, 'projects.json'), workspace);
    const project = await store.create({ name: 'Orbit', idea: 'Local model test', parentDirectory: workspace, agentRuntime: 'codex' });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    app.once('browser-window-created', (_, win) => {
      win.webContents.setBackgroundThrottling(false);
      win.webContents.once('did-finish-load', () => {
        testCatalog(win, ids, project).then(() => {
          clearTimeout(timer);
          server.close();
          app.quit();
        }, fail);
      });
    });
    await load('main/main.js');
  })().catch(fail);
}
