import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  rm,
} from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

import type { MediaGenerationService } from './mediaGenerationService.js';
import type { ProjectIcon, ProjectRecord } from '../shared/contracts.js';

export const PROJECT_ICON_RELATIVE_PATH = '.arcove/icon.png';
export const LEGACY_PROJECT_ICON_RELATIVE_PATH = '.noobi/icon.png';
export const PROJECT_ICON_GRID_SIZE = 96;
export const MAX_PROJECT_ICON_BYTES = 8 * 1024 * 1024;

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MIN_PROJECT_ICON_BYTES = 64;
const READ_ONLY_NOFOLLOW = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * Deterministic PRNG so a project's procedural icon is stable across restarts.
 */
function seededRandom(seed: string): () => number {
  const digest = createHash('sha256').update(seed).digest();
  let state = digest.readUInt32LE(0) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hslToRgb(hue: number, saturation: number, lightness: number): Rgb {
  const h = ((hue % 360) + 360) % 360 / 360;
  const s = Math.min(1, Math.max(0, saturation));
  const l = Math.min(1, Math.max(0, lightness));
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (offset: number): number => {
    let t = h + offset;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return {
    r: Math.round(channel(1 / 3) * 255),
    g: Math.round(channel(0) * 255),
    b: Math.round(channel(-1 / 3) * 255),
  };
}

/** Seeded, ringed planets stay legible in both the compact rail and the gallery. */
export function renderProceduralIconPixels(seed: string): {
  width: number;
  height: number;
  rgba: Uint8Array;
} {
  const size = PROJECT_ICON_GRID_SIZE;
  const rng = seededRandom(`arcove-icon:${seed}`);
  const hue = 194 + rng() * 94;
  const radius = 0.235 + rng() * 0.06;
  const flattening = 0.08 + rng() * 0.06;
  const ring = hslToRgb(hue - 82, 0.89, 0.82);
  const rgba = new Uint8Array(size * size * 4);
  for (let row = 0; row < size; row += 1) {
    const y = (row + 0.5) / size - 0.5;
    const sky = hslToRgb(hue, 0.58, 0.29 + (0.5 - y) * 0.3);
    for (let col = 0; col < size; col += 1) {
      const x = (col + 0.5) / size - 0.5;
      const distance = Math.hypot(x, y);
      const orbit = Math.hypot(x / 0.42, y / flattening);
      const inFront = y > 0 || distance > radius;
      let color = sky;
      if (distance <= radius) {
        color = hslToRgb(hue - 26, 0.92, 0.80 - y * 0.43 - distance * 0.18);
      }
      if ((inFront && Math.abs(orbit - 1) < 0.14)
        || Math.abs(Math.abs(x) - 0.32) + Math.abs(y + 0.29) * 0.75 < 0.035) {
        color = ring;
      }
      const offset = (row * size + col) * 4;
      rgba.set([color.r, color.g, color.b, 255], offset);
    }
  }
  return { width: size, height: size, rgba };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc = CRC_TABLE[(crc ^ byte) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

/**
 * Minimal truecolor RGBA PNG encoder (8-bit, filter 0) so the host can ship
 * icons without pulling an image library into the packaged app.
 */
export function encodePngRgba(width: number, height: number, rgba: Uint8Array): Buffer {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new Error('PNG dimensions must be positive integers');
  }
  if (rgba.length !== width * height * 4) {
    throw new Error('RGBA buffer size does not match the PNG dimensions');
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let row = 0; row < height; row += 1) {
    raw[row * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + row * stride, stride).copy(
      raw,
      row * (stride + 1) + 1,
    );
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildAiIconPrompt(project: ProjectRecord): string {
  const idea = project.idea.replace(/\s+/gu, ' ').trim().slice(0, 400);
  return [
    `Illustrated game icon for a game titled "${project.name}".`,
    idea ? `Game concept: ${idea}.` : '',
    'Style: smooth geometric illustration, single centered motif, rounded silhouette,',
    'indigo backdrop, mint accent, limited palette, high contrast, no text, no letters, no border, no watermark.',
    'Square 1:1 composition that stays legible at 44px.',
  ].filter(Boolean).join(' ');
}

export function isValidProjectIconPng(bytes: Buffer): boolean {
  return bytes.length >= MIN_PROJECT_ICON_BYTES
    && bytes.length <= MAX_PROJECT_ICON_BYTES
    && bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE);
}

async function verifiedIconDirectory(
  project: Pick<ProjectRecord, 'root'>,
  create: boolean,
  directoryName: '.arcove' | '.noobi' = '.arcove',
): Promise<{ directory: string; absolute: string } | null> {
  const root = await realpath(project.root);
  const directory = join(root, directoryName);
  if (create) {
    try {
      await mkdir(directory, { mode: 0o700 });
    } catch (error) {
      if (!isNodeError(error, 'EEXIST')) throw error;
    }
  }
  let info;
  try {
    info = await lstat(directory);
  } catch (error) {
    if (!create && isNodeError(error, 'ENOENT')) return null;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new Error('Project icon directory must be a real directory');
  }
  if (await realpath(directory) !== directory) {
    throw new Error('Project icon directory escapes the project workspace');
  }
  return { directory, absolute: join(directory, 'icon.png') };
}

export async function writeProjectIcon(
  project: ProjectRecord,
  bytes: Buffer,
  source: ProjectIcon['source'],
): Promise<ProjectIcon> {
  if (!isValidProjectIconPng(bytes)) throw new Error('Project icon must be a valid PNG under 8 MB');
  const paths = await verifiedIconDirectory(project, true);
  if (!paths) throw new Error('Project icon directory is unavailable');
  const temporary = join(paths.directory, `.icon-${process.pid}-${randomUUID()}.tmp`);
  let handle: Awaited<ReturnType<typeof open>> | null = null;
  try {
    handle = await open(
      temporary,
      constants.O_CREAT
        | constants.O_EXCL
        | constants.O_WRONLY
        | (constants.O_NOFOLLOW ?? 0),
      0o600,
    );
    await handle.writeFile(bytes);
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, paths.absolute);
    const written = await lstat(paths.absolute);
    if (written.isSymbolicLink() || !written.isFile()) {
      throw new Error('Project icon target is not a regular file');
    }
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
  }
  return {
    path: PROJECT_ICON_RELATIVE_PATH,
    source,
    updatedAt: new Date().toISOString(),
  };
}

export async function readProjectIconBytes(
  project: Pick<ProjectRecord, 'root'>,
): Promise<Buffer | null> {
  const primary = await readVerifiedIconFromDirectory(project, '.arcove');
  if (primary) return primary;
  return readVerifiedIconFromDirectory(project, '.noobi');
}

async function readVerifiedIconFromDirectory(
  project: Pick<ProjectRecord, 'root'>,
  directoryName: '.arcove' | '.noobi',
): Promise<Buffer | null> {
  try {
    const paths = await verifiedIconDirectory(project, false, directoryName);
    if (!paths) return null;
    const info = await lstat(paths.absolute);
    if (
      info.isSymbolicLink()
      || !info.isFile()
      || info.size < MIN_PROJECT_ICON_BYTES
      || info.size > MAX_PROJECT_ICON_BYTES
    ) {
      return null;
    }
    const handle = await open(paths.absolute, READ_ONLY_NOFOLLOW);
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || opened.size !== info.size) return null;
      const bytes = await handle.readFile();
      return isValidProjectIconPng(bytes) ? bytes : null;
    } finally {
      await handle.close().catch(() => undefined);
    }
  } catch {
    return null;
  }
}

/**
 * Every project gets a deterministic procedural orbit icon at creation time,
 * so the rail and dashboard never depend on a paid provider round-trip.
 */
export async function generateProceduralProjectIcon(project: ProjectRecord): Promise<ProjectIcon> {
  const { width, height, rgba } = renderProceduralIconPixels(`${project.id}:${project.name}`);
  return writeProjectIcon(project, encodePngRgba(width, height, rgba), 'procedural');
}

/**
 * When an image provider is configured, the procedural placeholder is upgraded
 * to an illustrated game icon once the game has been generated. Returns null when
 * no provider is available or generation fails; callers keep the placeholder.
 */
export async function generateAiProjectIcon(
  project: ProjectRecord,
  media: Pick<MediaGenerationService, 'generate'>,
): Promise<ProjectIcon | null> {
  const result = await media.generate({
    project: { id: project.id, root: project.root },
    kind: 'image',
    name: 'project-icon',
    prompt: buildAiIconPrompt(project),
  });
  if (result.outcome !== 'asset') return null;
  if (
    result.asset.kind !== 'image'
    || result.asset.mimeType !== 'image/png'
    || !Number.isSafeInteger(result.asset.size)
    || result.asset.size < MIN_PROJECT_ICON_BYTES
    || result.asset.size > MAX_PROJECT_ICON_BYTES
  ) {
    return null;
  }
  const bytes = await readFile(join(project.root, result.asset.relativePath));
  if (!isValidProjectIconPng(bytes)) return null;
  return writeProjectIcon(project, bytes, 'ai');
}

function isNodeError(value: unknown, code: string): boolean {
  return value instanceof Error && 'code' in value && value.code === code;
}
