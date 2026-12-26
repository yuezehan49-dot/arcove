/**
 * First-class agent tools for ApiAgentRuntime: workspace-confined filesystem
 * tools, an argv-only shell, and adapters that forward the six Noobi media
 * tools to the host's MediaToolBroker via an injected executor.
 * Every tool resolves to a bounded string for the model — tool failures are
 * returned as `Error: …` strings instead of thrown exceptions.
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import type {
  DynamicToolFunctionSpec,
  DynamicToolSpec,
  JsonValue,
} from '../agentRuntime.js';
import { MEDIA_DYNAMIC_TOOLS } from '../mediaToolBroker.js';

export type SandboxMode = 'read-only' | 'workspace-write' | 'danger-full-access';

export interface MediaToolContext {
  threadId: string;
  turnId: string;
  cwd: string;
}

/** Host seam: Main wires this to MediaToolBroker's dynamic-tool handler. */
export type MediaToolExecutor = (
  tool: string,
  args: Record<string, JsonValue>,
  context: MediaToolContext,
) => Promise<string>;

export interface ToolExecutionContext {
  /** Thread working directory; also the confinement root for the skeleton. */
  cwd: string;
  sandbox: SandboxMode;
  threadId: string;
  turnId: string;
  mediaExecutor?: MediaToolExecutor;
  /** M4 approval seam; consulted for shell commands when provided. */
  approveShell?: (command: string[]) => Promise<boolean>;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: JsonValue;
  execute(argsJson: string, context: ToolExecutionContext): Promise<string>;
}

export const TOOL_OUTPUT_LIMIT_BYTES = 32 * 1024;
const TRUNCATION_MARKER = '\n…[output truncated]';
const MAX_LIST_ENTRIES = 200;
const SHELL_TIMEOUT_MS = 60_000;
const SHELL_MAX_BUFFER_BYTES = 1024 * 1024;

// Defense-in-depth on top of execFile (argv-only, shell:false): reject the
// characters that would be dangerous if a shell ever got involved. Parentheses
// and quotes are allowed because they are inert in argv and common in code
// arguments such as `node -e '…'`.
const SHELL_METACHARACTER_PATTERN = /[;|&$`<>\n\r\0]/u;

export function buildToolRegistry(): ToolDefinition[] {
  return [
    fsReadTool(),
    fsWriteTool(),
    fsListTool(),
    fsPatchTool(),
    shellTool(),
    ...flattenMediaToolSpecs(MEDIA_DYNAMIC_TOOLS).map((spec) => mediaTool(spec)),
  ];
}

function flattenMediaToolSpecs(specs: readonly DynamicToolSpec[]): DynamicToolFunctionSpec[] {
  return specs.flatMap((spec) => (spec.type === 'function' ? [spec] : spec.tools));
}

export function truncateToolOutput(text: string): string {
  const buffer = Buffer.from(text, 'utf8');
  if (buffer.byteLength <= TOOL_OUTPUT_LIMIT_BYTES) return text;
  const sliced = buffer.subarray(0, TOOL_OUTPUT_LIMIT_BYTES).toString('utf8');
  return `${sliced}${TRUNCATION_MARKER}`;
}

/**
 * Resolves a project-relative path inside root. Rejects absolute paths, NUL,
 * `..` escapes and symlink components that leave the workspace.
 */
export async function resolveInsideRoot(root: string, relativePath: string): Promise<string> {
  if (!relativePath || relativePath.includes('\0') || isAbsolute(relativePath)) {
    throw new Error('Path must be workspace-relative');
  }
  const canonicalRoot = await realpath(resolve(root));
  const candidate = resolve(canonicalRoot, relativePath);
  assertContained(canonicalRoot, candidate);
  await assertNoSymlinkEscape(canonicalRoot, relativePath);
  return candidate;
}

function assertContained(root: string, candidate: string): void {
  const value = relative(root, candidate);
  if (value === '' || (!value.startsWith(`..${sep}`) && value !== '..' && !isAbsolute(value))) return;
  throw new Error('Path escapes the workspace');
}

async function assertNoSymlinkEscape(root: string, relativePath: string): Promise<void> {
  const segments = relativePath.split(/[/\\]/u).filter((segment) => segment && segment !== '.');
  let current = root;
  for (const segment of segments) {
    current = resolve(current, segment);
    let canonical: string;
    try {
      canonical = await realpath(current);
    } catch (error) {
      // A missing leaf is fine for writes; anything else must fail closed.
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') continue;
      throw new Error(`Path is not safely resolvable: ${segment}`);
    }
    assertContained(root, canonical);
  }
}

function denialFor(sandbox: SandboxMode, tool: string): string | null {
  if (sandbox === 'read-only') {
    return `Error: sandbox 'read-only' denies ${tool}; this thread may only inspect the workspace`;
  }
  return null;
}

function parseArguments(argsJson: string): Record<string, JsonValue> | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(argsJson || '{}');
  } catch {
    return 'Error: tool arguments must be valid JSON';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return 'Error: tool arguments must be a JSON object';
  }
  return parsed as Record<string, JsonValue>;
}

function readStringField(args: Record<string, JsonValue>, field: string): string | { error: string } {
  const value = args[field];
  if (typeof value !== 'string' || !value) return { error: `Missing required string argument: ${field}` };
  return value;
}

function fsReadTool(): ToolDefinition {
  return {
    name: 'fs_read',
    description: 'Read a UTF-8 text file inside the game workspace. Returns bounded content.',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Workspace-relative file path' } },
      required: ['path'],
      additionalProperties: false,
    },
    async execute(argsJson, context) {
      const args = parseArguments(argsJson);
      if (typeof args === 'string') return args;
      const path = readStringField(args, 'path');
      if (typeof path !== 'string') return `Error: ${path.error}`;
      try {
        const target = await resolveInsideRoot(context.cwd, path);
        const content = await readFile(target, 'utf8');
        return truncateToolOutput(content);
      } catch (error) {
        return `Error: ${asError(error).message}`;
      }
    },
  };
}

function fsWriteTool(): ToolDefinition {
  return {
    name: 'fs_write',
    description: 'Create or overwrite a UTF-8 text file inside the game workspace.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        content: { type: 'string', description: 'Full file content' },
      },
      required: ['path', 'content'],
      additionalProperties: false,
    },
    async execute(argsJson, context) {
      const denial = denialFor(context.sandbox, 'fs_write');
      if (denial) return denial;
      const args = parseArguments(argsJson);
      if (typeof args === 'string') return args;
      const path = readStringField(args, 'path');
      const content = args.content;
      if (typeof path !== 'string') return `Error: ${path.error}`;
      if (typeof content !== 'string') return 'Error: Missing required string argument: content';
      try {
        const target = await resolveInsideRoot(context.cwd, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
        return `Wrote ${Buffer.byteLength(content, 'utf8')} bytes to ${path}`;
      } catch (error) {
        return `Error: ${asError(error).message}`;
      }
    },
  };
}

function fsListTool(): ToolDefinition {
  return {
    name: 'fs_list',
    description: 'List entries in a workspace directory (defaults to the workspace root).',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: 'Workspace-relative directory path' } },
      additionalProperties: false,
    },
    async execute(argsJson, context) {
      const args = parseArguments(argsJson);
      if (typeof args === 'string') return args;
      const rawPath = args.path;
      const path = rawPath === undefined ? '' : rawPath;
      if (typeof path !== 'string') return 'Error: Argument path must be a string';
      try {
        const target = path === '' || path === '.'
          ? context.cwd
          : await resolveInsideRoot(context.cwd, path);
        const entries = await readdir(target, { withFileTypes: true });
        const lines = entries
          .slice(0, MAX_LIST_ENTRIES)
          .map((entry) => `${entry.isDirectory() ? 'd' : 'f'} ${entry.name}`);
        if (entries.length > MAX_LIST_ENTRIES) {
          lines.push(`… ${entries.length - MAX_LIST_ENTRIES} more entries`);
        }
        return truncateToolOutput(lines.join('\n') || '(empty directory)');
      } catch (error) {
        return `Error: ${asError(error).message}`;
      }
    },
  };
}

function fsPatchTool(): ToolDefinition {
  return {
    name: 'fs_patch',
    description: 'Exact-match find/replace edit inside one workspace file. The find text must occur exactly once.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Workspace-relative file path' },
        find: { type: 'string', description: 'Exact text to replace (must occur once)' },
        replace: { type: 'string', description: 'Replacement text' },
      },
      required: ['path', 'find', 'replace'],
      additionalProperties: false,
    },
    async execute(argsJson, context) {
      const denial = denialFor(context.sandbox, 'fs_patch');
      if (denial) return denial;
      const args = parseArguments(argsJson);
      if (typeof args === 'string') return args;
      const path = readStringField(args, 'path');
      const find = args.find;
      const replace = args.replace;
      if (typeof path !== 'string') return `Error: ${path.error}`;
      if (typeof find !== 'string' || !find) return 'Error: Missing required string argument: find';
      if (typeof replace !== 'string') return 'Error: Missing required string argument: replace';
      try {
        const target = await resolveInsideRoot(context.cwd, path);
        const content = await readFile(target, 'utf8');
        const occurrences = content.split(find).length - 1;
        if (occurrences === 0) return 'Error: find text not present in file';
        if (occurrences > 1) return `Error: find text occurs ${occurrences} times; it must occur exactly once`;
        await writeFile(target, content.replace(find, replace), 'utf8');
        return `Patched ${path}`;
      } catch (error) {
        return `Error: ${asError(error).message}`;
      }
    },
  };
}

function shellTool(): ToolDefinition {
  return {
    name: 'shell',
    description:
      'Run a command as an argv array (no shell interpretation). '
      + 'Example: {"command":["npm","test"]}. Metacharacters in arguments are rejected.',
    inputSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'array',
          items: { type: 'string' },
          description: 'Program and arguments, e.g. ["npm","run","build"]',
          minItems: 1,
          maxItems: 64,
        },
        timeoutMs: { type: 'integer', minimum: 1_000, maximum: 300_000 },
      },
      required: ['command'],
      additionalProperties: false,
    },
    async execute(argsJson, context) {
      const denial = denialFor(context.sandbox, 'shell');
      if (denial) return denial;
      const args = parseArguments(argsJson);
      if (typeof args === 'string') return args;
      const command = args.command;
      if (!Array.isArray(command) || command.length === 0) {
        return 'Error: command must be a non-empty argv array';
      }
      const argv = command.map((entry) => entry);
      if (argv.some((entry) => typeof entry !== 'string')) {
        return 'Error: every command argument must be a string';
      }
      const typedArgv = argv as string[];
      for (const entry of typedArgv) {
        if (SHELL_METACHARACTER_PATTERN.test(entry)) {
          return `Error: command argument contains shell metacharacters, which are not allowed: ${JSON.stringify(entry)}`;
        }
      }
      if (context.approveShell) {
        const approved = await context.approveShell(typedArgv).catch(() => false);
        if (!approved) return 'Error: shell command was declined';
      }
      const timeoutMs = typeof args.timeoutMs === 'number'
        ? Math.min(300_000, Math.max(1_000, Math.trunc(args.timeoutMs)))
        : SHELL_TIMEOUT_MS;
      return runArgvCommand(typedArgv, context.cwd, timeoutMs);
    },
  };
}

function runArgvCommand(argv: string[], cwd: string, timeoutMs: number): Promise<string> {
  return new Promise((resolvePromise) => {
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: timeoutMs,
      killSignal: 'SIGKILL',
    });
    let output = '';
    const append = (chunk: Buffer | string): void => {
      output += typeof chunk === 'string' ? chunk : chunk.toString('utf8');
      if (Buffer.byteLength(output, 'utf8') > SHELL_MAX_BUFFER_BYTES * 2) {
        child.kill('SIGKILL');
      }
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    child.on('error', (error) => {
      resolvePromise(truncateToolOutput(`Error: ${asError(error).message}\n${output}`));
    });
    child.on('close', (code, signal) => {
      const header = signal
        ? `Command terminated by ${signal}`
        : code === 0
          ? 'Command exited with code 0'
          : `Error: command exited with code ${code}`;
      resolvePromise(truncateToolOutput(`${header}\n${output}`));
    });
  });
}

function mediaTool(spec: DynamicToolFunctionSpec): ToolDefinition {
  return {
    name: spec.name,
    description: spec.description,
    inputSchema: spec.inputSchema,
    async execute(argsJson, context) {
      const args = parseArguments(argsJson);
      if (typeof args === 'string') return args;
      if (!context.mediaExecutor) {
        return `Error: media tool ${spec.name} is not configured in this runtime`;
      }
      try {
        const result = await context.mediaExecutor(spec.name, args, {
          threadId: context.threadId,
          turnId: context.turnId,
          cwd: context.cwd,
        });
        return truncateToolOutput(result);
      } catch (error) {
        return `Error: ${asError(error).message}`;
      }
    },
  };
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
