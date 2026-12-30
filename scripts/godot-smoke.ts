import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { GameEngineAdvisor } from '../src/main/gameEngineAdvisor.js';
import { GodotEnvironmentService } from '../src/main/godotEnvironmentService.js';
import { PreviewServer } from '../src/main/previewServer.js';
import { ProjectStore } from '../src/main/projectStore.js';

const index = process.argv.indexOf('--bundled');
if (index >= 0 && !process.argv[index + 1]) throw new Error('Expected --bundled <godot-runtime directory>');
const bundledDirectory = index >= 0 ? resolve(process.argv[index + 1]) : undefined;
const test3d = process.argv.includes('--3d');
const root = await realpath(await mkdtemp(join(tmpdir(), 'arcove-godot-smoke-')));

try {
  const environment = new GodotEnvironmentService({
    storageFile: join(root, 'godot-environment.json'),
    bundledDirectory,
    ...(bundledDirectory ? { environment: { PATH: '' }, homeDirectory: root, templateRoots: [] } : {}),
  });
  const status = await environment.init();
  if (bundledDirectory && status.tool.source !== 'bundled') throw new Error('The embedded editor was not selected.');
  if (!status.canCreateProjects || !status.tool.binaryPath) {
    throw new Error(status.tool.message);
  }
  if (!status.canExportProjects || !status.exportTemplates.targets.web) {
    throw new Error(status.exportTemplates.issues.join(' ') || 'Godot Web export templates are missing.');
  }

  const store = new ProjectStore({
    storageFile: join(root, 'projects.json'),
    defaultWorkspace: join(root, 'games'),
  });
  const idea = test3d ? '做一款3D游戏' : '使用 Godot 验证模板和导出流程';
  const unexpected = async (): Promise<never> => { throw new Error('Unexpected model request'); };
  const decision = await new GameEngineAdvisor({
    startThread: unexpected, runTurn: unexpected, unsubscribeThread: unexpected,
  }).decide({
    cwd: root, idea, attachments: [],
    godot: {
      canCreateProjects: status.canCreateProjects, canExportWeb: status.canExportProjects, version: status.tool.version,
    },
  });
  if (decision.engine !== 'godot') throw new Error('Explicit Godot / 3D routing failed.');
  const project = await store.create({
    name: 'Arcove Godot Smoke',
    idea,
    parentDirectory: join(root, 'games'),
    model: null,
    engine: decision.engine,
    targetFrameRate: 60,
  });

  if (test3d) {
    await writeFile(join(project.root, 'scenes/main.tscn'), `[gd_scene load_steps=2 format=3]

[sub_resource type="BoxMesh" id="BoxMesh_test"]

[node name="World" type="Node3D"]

[node name="Camera" type="Camera3D" parent="."]
position = Vector3(0, 0, 3)
current = true

[node name="Sun" type="DirectionalLight3D" parent="."]
rotation = Vector3(-0.5, 0.4, 0)

[node name="Cube" type="MeshInstance3D" parent="."]
rotation = Vector3(0.25, 0.45, 0)
mesh = SubResource("BoxMesh_test")
`);
  }
  const imported = await environment.execute({
    kind: 'import',
    projectPath: project.root,
  });
  requirePass('import', imported);

  const validated = await environment.execute({
    kind: 'validate',
    projectPath: project.root,
  });
  requirePass('validate', validated);

  const outputPath = join(project.root, 'build', 'web', 'index.html');
  await mkdir(dirname(outputPath), { recursive: true });
  const exported = await environment.execute({
    kind: 'export',
    projectPath: project.root,
    preset: 'Web',
    outputPath,
  });
  requirePass('export', exported);
  const exportedHtml = await readFile(outputPath, 'utf8');
  if (!exportedHtml.includes('show-image--false') || exportedHtml.includes('show-image--true')) {
    throw new Error('Godot Web export still exposes the default engine boot splash.');
  }
  if (exportedHtml.includes('-gd-engine-icon') || exportedHtml.includes('apple-touch-icon')) {
    throw new Error('Godot Web export still exposes the default engine icon.');
  }

  const preview = new PreviewServer();
  try {
    const previewUrl = await preview.start(project.id, project.root, {
      directory: 'build/web',
      sourceFallback: false,
    });
    const buildBaseUrl = new URL(previewUrl);
    await requireHttp('preview HTML', buildBaseUrl);
    await requireHttp('preview JS', new URL('index.js', buildBaseUrl));
    await requireHttp('preview WASM', new URL('index.wasm', buildBaseUrl), 'application/wasm');
    await requireHttp('preview PCK', new URL('index.pck', buildBaseUrl), 'application/octet-stream');
  } finally {
    await preview.stopAll();
  }

  process.stdout.write(
    [
      'Arcove Godot smoke passed',
      'engine=' + status.tool.version,
      'source=' + status.tool.source,
      'scene=' + (test3d ? '3D' : 'starter'),
      'project=' + project.engine,
      'artifacts=' + exported.artifacts.length,
      'engine-branding=hidden',
      'preview=pass',
    ].join('; ') + '\n',
  );
} finally {
  await rm(root, { recursive: true, force: true });
}

async function requireHttp(label: string, url: URL, contentType?: string): Promise<void> {
  const response = await fetch(url, { method: 'HEAD' });
  if (!response.ok) {
    throw new Error(`${label} failed with HTTP ${response.status}`);
  }
  if (contentType && !response.headers.get('content-type')?.startsWith(contentType)) {
    throw new Error(`${label} returned ${response.headers.get('content-type') ?? 'no content type'}`);
  }
  const contentLength = Number(response.headers.get('content-length'));
  if (!Number.isFinite(contentLength) || contentLength <= 0) {
    throw new Error(`${label} returned an empty artifact`);
  }
}

function requirePass(
  label: string,
  result: Awaited<ReturnType<GodotEnvironmentService['execute']>>,
): void {
  if (result.ok) return;
  const output = (result.stderr + '\n' + result.stdout).trim().slice(0, 2_000);
  throw new Error('Godot ' + label + ' failed: ' + output);
}
