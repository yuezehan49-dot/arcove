// Run after build:main. The packaging machine supplies the signed Mac editor
// and matching templates. No downloads, user preferences or projects are bundled.
import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { GodotEnvironmentService } from '../dist/main/godotEnvironmentService.js';

if (process.platform !== 'darwin') throw new Error('请在 Mac 上准备内置 Godot。');
const target = resolve('build/godot-runtime');
const work = await mkdtemp(join(tmpdir(), 'arcove-bundle-'));
const stage = await mkdtemp(resolve('build/.godot-stage-'));
try {
  const environment = new GodotEnvironmentService({ storageFile: join(work, 'godot.json') });
  const { tool, exportTemplates: templates } = await environment.init();
  if (tool.state !== 'ready' || !tool.binaryPath?.endsWith('.app/Contents/MacOS/Godot')) {
    throw new Error('打包需要标准版 Godot 4.app。可用 NOOBI_GODOT_BIN 指向应用。');
  }
  if (!templates.targets.web || !templates.expectedVersion || !templates.versionPath) {
    throw new Error(templates.issues.join(' ') || '缺少匹配的 Web 导出模板。');
  }
  const app = resolve(tool.binaryPath, '../../..');
  const copy = join(stage, 'Godot.app');
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  execFileSync('/usr/bin/ditto', [app, copy]);
  execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', copy]);
  const destination = join(stage, 'export_templates', templates.expectedVersion);
  await mkdir(destination, { recursive: true });
  for (const name of ['web_nothreads_debug.zip', 'web_nothreads_release.zip']) {
    const archive = join(templates.versionPath, name);
    execFileSync('/usr/bin/unzip', ['-tq', archive]);
    await copyFile(archive, join(destination, name));
  }

  // Extract the engine's own notices so the license files match this exact editor.
  const cwd = await realpath(work);
  await writeFile(join(cwd, 'notices.gd'), `extends SceneTree

func _init():
	var output := FileAccess.open("Godot-LICENSE.txt", FileAccess.WRITE)
	output.store_string(Engine.get_license_text())
	output.close()
	output = FileAccess.open("Godot-NOTICES.json", FileAccess.WRITE)
	output.store_string(JSON.stringify({
		"authors": Engine.get_author_info(),
		"components": Engine.get_copyright_info(),
		"licenses": Engine.get_license_info()
	}, "  "))
	output.close()
	quit()
`);
  execFileSync(tool.binaryPath, ['--headless', '--script', 'notices.gd'], {
    cwd, env: { HOME: cwd, PATH: '/usr/bin:/bin' }, timeout: 30_000,
  });
  for (const file of ['Godot-LICENSE.txt', 'Godot-NOTICES.json']) {
    await copyFile(join(cwd, file), join(stage, file));
  }
  // mkdtemp creates a private directory. Other local users must be able to
  // launch the bundled engine after a shared /Applications installation.
  await chmod(stage, 0o755);
  await rm(target, { recursive: true, force: true });
  await rename(stage, target);
  console.log(`Bundled Godot ${tool.version} with ${templates.expectedVersion} Web templates.`);
} finally {
  await rm(stage, { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
}
