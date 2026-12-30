import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';
import type { AgentRuntimeNotification } from '../src/main/agentRuntime.js';
import { AssetStore } from '../src/main/assetStore.js';
import type { GameHarnessRunOptions, HostImageGenerationRequirement } from '../src/main/gameHarness.js';
import { readGameplayPlaytestManifest } from '../src/main/gameplayExperienceEvaluator.js';
import { ImageGenerationAttestationStore } from '../src/main/imageGenerationAttestation.js';
import { verifyWebProductionBuild } from '../src/main/webProductionBuild.js';

export const smokePrompt = [
  'Perform one bounded CLI integration check. Make a small playable game in the starter canvas.',
  'One player steers a circle to one glowing cyan pickup. Use Enter to start, arrows to move, Space to collect with visible near/miss and success feedback, Escape to pause/resume, R to restart.',
  'Generate exactly one original pickup via the attached imagegen skill. No configured media API or dynamic asset tools are exposed in this CLI check.',
  'The host ingests the completed image and writes public/assets/asset-pack.json automatically. Read the registered path there. Use that exact image visibly in the game. Do not copy, rename, transform, or duplicate it.',
  'Implementer only: use printf %s NOOBI_GAME_HARNESS_OK > harness-smoke.txt (exactly 21 bytes, no newline), update .arcove/playtest.json, run npm run build after all changes and verify the built asset. Vite is already installed.',
  'For the journey preserve the starter schema. Keep the first step id="launch-ready" with action="launch". Never use launch, success or post-action-settle as step IDs. Use the current UTC timestamp.',
  'Every start, move, primary and restart needs a screen-change observation with baselineStepId equal to the immediately preceding step ID, including repeated actions. Include a miss, pause/resume, successful collection and restart. Verify the route with a bounded deterministic check.',
  'Use canvas-not-blank and screen-change for canvas drawings. The host reads text-visible from visible HTML text nodes only, never pixels or canvas fillText. Replace the starter hint with a visible HTML status line that tracks actual play. For miss, pause, win and restart, check its exact text with text-visible alongside the screen changes. Reviewer: compare each text-visible expectation with the production DOM update.',
  'Planner and Reviewer are read-only. Do not run builds, installs, or other writes. Inspect dist/index.html, the built bundle and its image, the controls and the playtest journey.',
  'This CLI run ends at pre-host review. There is no Electron capture step. Mark absent host playtest artifacts pending, never passed. Do not request repair solely for missing future captures. Report any actual defects.',
].join('\n');

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
}

/** Keep private evidence outside the workspace. Never treat manifest claims as proof. */
export class SmokeChecks {
  private readonly assets = new AssetStore();
  private readonly ledger: ImageGenerationAttestationStore;
  private readonly projectId = 'harness-smoke';
  private readonly pending: Promise<void>[] = [];
  private ingestionError?: Error;
  private missingPath = false;

  constructor(
    private readonly root: string,
    private readonly home: string,
    evidenceDirectory: string,
    private readonly log: (line: string) => void,
  ) {
    this.ledger = new ImageGenerationAttestationStore(join(evidenceDirectory, 'image-generation-attestations.json'));
  }

  async init() {
    await this.ledger.init();
  }

  completed(notification: AgentRuntimeNotification, writerId: string | null) {
    const params = record(notification.params);
    if (!writerId || notification.method !== 'item/completed' || params?.threadId !== writerId) return;
    const item = record(params.item);
    if (item?.type !== 'imageGeneration' || item.status !== 'completed') return;
    const path = typeof item.savedPath === 'string' ? item.savedPath : '';
    this.log(`item/completed type=imageGeneration status=completed savedPath=${path ? 'present' : 'absent'}`);
    if (!path) {
      this.missingPath = true;
      return;
    }
    // An event handler cannot await this. Handle rejection immediately and surface it at the barrier.
    this.pending.push(this.ingest(path).catch((error: Error) => { this.ingestionError = error; }));
  }

  private async ingest(path: string) {
    if (!isAbsolute(path)) throw new Error('Expected an absolute ImageGen output path.');
    const [home, sourcePath] = await Promise.all([realpath(this.home), realpath(path)]);
    const fromHome = relative(home, sourcePath);
    if (!fromHome.startsWith('generated_images' + sep)) throw new Error('Unmanaged ImageGen output.');
    const asset = await this.assets.ingestGeneratedImage({
      projectId: this.projectId, root: this.root, sourcePath, provider: 'codex-imagegen',
    });
    await this.ledger.record({
      projectId: this.projectId, relativePath: asset.relativePath, sha256: asset.sha256,
    });
    this.log(`image ingested path=${asset.relativePath} sha256=${asset.sha256}`);
  }

  async settle() {
    await Promise.all(this.pending);
    if (this.ingestionError) throw this.ingestionError;
  }

  private async verify() {
    await this.settle();
    const assets = await this.assets.list(this.projectId, this.root);
    const input = { projectId: this.projectId, root: this.root, assets };
    const generatedImagesRoot = join(this.home, 'generated_images');
    if (this.missingPath && (await lstat(generatedImagesRoot).catch(() => null))?.isDirectory()) {
      // savedPath is optional on 0.148.0. The same managed basename AND bytes are mandatory.
      await this.ledger.bootstrapFromManagedOutputs({ ...input, generatedImagesRoot });
    }
    return this.ledger.verify(input);
  }

  async requirement(): Promise<HostImageGenerationRequirement> {
    const verification = await this.verify();
    if (verification.ok) return { state: 'trusted-and-referenced', relativePath: verification.asset.relativePath };
    if (verification.reason === 'missing-production-reference') {
      return { state: 'trusted-reference-required', relativePaths: verification.candidatePaths };
    }
    return { state: 'fresh-generation-required' };
  }

  // The desktop callback initiates a second review of Electron captures. CLI ends before that step.
  async verifyDelivery() {
    const image = await this.verify();
    if (!image.ok) throw new Error(`ImageGen gate failed: ${image.reason}`);
    const build = await verifyWebProductionBuild(this.root);
    if (!build.ok) throw new Error(`Build gate failed: ${build.reason} (${build.detail})`);
    const file = image.asset.relativePath.slice('public/'.length);
    const bytes = await readFile(join(this.root, 'dist', file));
    if (createHash('sha256').update(bytes).digest('hex') !== image.asset.sha256) {
      throw new Error('Built image differs from the host-attested image.');
    }
    const artifact = await readFile(join(this.root, 'harness-smoke.txt'), 'utf8');
    if (artifact !== 'NOOBI_GAME_HARNESS_OK') throw new Error('harness-smoke.txt must match exactly (21 bytes).');
    const manifest = await readGameplayPlaytestManifest(this.root);
    if (manifest.engine !== 'web' || manifest.entrypoint.path !== 'dist/index.html') {
      throw new Error('Expected a Web playtest of dist/index.html.');
    }
    return `attestation=passed reference=${image.referencedBy} build=${build.reason} built-image=matched journey=${manifest.journey.length} host-playtest=pending (CLI pre-host)`;
  }

  // GameHarness interprets a successful validateHostDelivery as a freshly captured
  // Electron report. Supply a blocking finding only on failure, never that false success.
  async preflight(options: Pick<GameHarnessRunOptions, 'promptAdditions' | 'validateHostDelivery'>) {
    const requirement = await this.requirement();
    try {
      const evidence = await this.verifyDelivery();
      options.promptAdditions = { reviewer: 'CLI preflight: ' + evidence };
      delete options.validateHostDelivery;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'invalid delivery';
      const finding = 'CLI preflight failed. Fix before delivery: '
        + message.replaceAll(this.root, '.').replaceAll(this.home, '<managed-home>').slice(0, 500);
      options.promptAdditions = { reviewer: finding, repair: finding };
      options.validateHostDelivery = async () => ({ ok: false, findings: [finding] });
    }
    this.log(`review-image=${requirement.state} preflight=${options.validateHostDelivery ? 'repair' : 'ready'}`);
    return requirement;
  }
}
