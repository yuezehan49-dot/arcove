/**
 * Reproduce the writer/reviewer distinction without an account, model call or user project.
 * Run from the repository root with: npx --no-install tsx scripts/harness-sandbox-diagnostic.ts
 */
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { locateCodexBinary, readCodexVersion } from '../src/main/codexLocator.js';
import { JsonRpcPeer } from '../src/main/jsonRpcPeer.js';
import { verifyWebProductionBuild } from '../src/main/webProductionBuild.js';
import { createWorkspaceTemplate } from '../src/main/workspaceTemplate.js';

const binary = await locateCodexBinary();
const home = await mkdtemp(join(tmpdir(), 'arcove-diagnostic-home-'));
const path = [resolve('node_modules/.bin'), process.env.PATH].join(delimiter);
const server = spawn(binary, ['app-server', '--listen', 'stdio://', '--strict-config'], {
  env: { CODEX_HOME: home, HOME: home, PATH: path, TMPDIR: tmpdir() },
  stdio: ['pipe', 'pipe', 'ignore'],
});
const peer = new JsonRpcPeer(server.stdout, server.stdin);
peer.start();
try {
  console.log(`${readCodexVersion(binary)} node=${process.version} os=${process.platform} arch=${process.arch}`);
  await peer.request('initialize', {
    clientInfo: { name: 'arcove_sandbox_check', version: '1' }, capabilities: { experimentalApi: true },
  });
  peer.notify('initialized');
  for (const [location, parent] of [['temporary', tmpdir()], ['workspace', process.cwd()]]) {
    const root = await realpath(await mkdtemp(join(parent, '.arcove-build-probe-')));
    try {
      await createWorkspaceTemplate(root, {
        id: 'sandbox-check', name: 'Build check', idea: 'Check rebuild permissions.',
        createdAt: new Date().toISOString(), model: null, targetFrameRate: 60,
      });
      // The same pristine template and local Vite executable for all four steps.
      for (const type of ['workspaceWrite', 'workspaceWrite', 'readOnly', 'workspaceWrite']) {
        const result = await peer.request<{ exitCode: number; stderr: string; stdout: string }>('command/exec', {
          command: ['npm', 'run', 'build'], cwd: root, timeoutMs: 20_000, env: { PATH: path },
          sandboxPolicy: type === 'readOnly'
            ? { type, networkAccess: false }
            : { type, networkAccess: false, writableRoots: [], excludeSlashTmp: false, excludeTmpdirEnvVar: false },
        });
        const logs = result.stderr + result.stdout;
        const denial = /EPERM|EACCES/.exec(logs)?.[0];
        const assets = logs.includes('dist/assets');
        const build = await verifyWebProductionBuild(root);
        console.log(`${location} ${type} exit=${result.exitCode} error=${denial ?? 'none'} dist/assets=${assets} output=${build.reason}`);
        if (type === 'readOnly') {
          if (result.exitCode === 0 || !denial || !assets) throw new Error('Expected a read-only denial at dist/assets.');
        } else if (result.exitCode !== 0 || !build.ok) {
          throw new Error('A sandboxed writer failed to produce a valid build.');
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
} finally {
  peer.endOutput();
  peer.close();
  server.kill();
  await rm(home, { recursive: true, force: true });
}
