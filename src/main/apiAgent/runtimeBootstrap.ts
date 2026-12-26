/**
 * Factory assembling a configured `ChatLlmClient` + `ApiAgentRuntime` instance
 * from validated host provider settings and adapters.
 *
 * Runtime selection (`codex` vs `api`) intentionally lives in `main.ts`, not here.
 */
import { join } from 'node:path';
import {
  ApiAgentRuntime,
  type ApprovalRequestInfo,
} from './apiAgentRuntime.js';
import {
  ChatLlmClient,
  type ChatLlmClientOptions,
} from './llmClient.js';
import type { MediaToolExecutor } from './tools.js';

export const AGENT_THREADS_DIRNAME = 'agent-threads';

const MAX_BASE_URL_LENGTH = 2_048;
const MAX_MODEL_NAME_LENGTH = 200;

export interface ApiAgentProviderConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface BuildApiAgentRuntimeOptions {
  /** Thread JSONL persistence directory; host convention: `<userData>/agent-threads`. */
  storageDir: string;
  provider: ApiAgentProviderConfig;
  mediaExecutor?: MediaToolExecutor;
  onApprovalRequest?: (request: ApprovalRequestInfo) => Promise<'accept' | 'decline'>;
  /** Optional model override; defaults to `provider.model`. */
  defaultModel?: string;
  /** Optional `ChatLlmClient` overrides (timeout, retries, or `fetchImpl` for tests). */
  clientOptions?: Omit<ChatLlmClientOptions, 'apiKey' | 'baseUrl' | 'defaultModel'>;
  /** Optional tool-loop iteration limit forwarded to `ApiAgentRuntime`. */
  maxTurnIterations?: number;
  /**
   * When false (default), remote endpoints must use `https:` and plain `http:`
   * is restricted to local loopback (`localhost` / `127.0.0.1` / `::1`).
   */
  allowInsecureHttp?: boolean;
}

/** Resolves the conventional `<userData>/agent-threads` persistence directory. */
export function resolveAgentThreadsDir(userDataDir: string): string {
  const trimmed = typeof userDataDir === 'string' ? userDataDir.trim() : '';
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('userDataDir must be a valid non-empty directory path');
  }
  return join(trimmed, AGENT_THREADS_DIRNAME);
}

/**
 * Validates provider/storage configuration and returns a ready `ApiAgentRuntime`.
 * Credentials are never echoed in validation error messages.
 */
export function buildApiAgentRuntime(options: BuildApiAgentRuntimeOptions): ApiAgentRuntime {
  if (!options || typeof options !== 'object') {
    throw new Error('buildApiAgentRuntime requires an options object');
  }
  const storageDir = validateStorageDir(options.storageDir);
  if (!options.provider || typeof options.provider !== 'object') {
    throw new Error('buildApiAgentRuntime requires a provider configuration');
  }
  const baseUrl = validateProviderBaseUrl(
    options.provider.baseUrl,
    options.allowInsecureHttp === true,
  );
  const apiKey = validateApiKey(options.provider.apiKey);
  const providerModel = validateModelName(options.provider.model, 'provider.model');
  const defaultModel = options.defaultModel !== undefined
    ? validateModelName(options.defaultModel, 'defaultModel')
    : providerModel;

  const client = new ChatLlmClient({
    ...options.clientOptions,
    apiKey,
    baseUrl,
    defaultModel,
  });

  return new ApiAgentRuntime({
    storageDir,
    client,
    defaultModel,
    ...(options.mediaExecutor ? { mediaExecutor: options.mediaExecutor } : {}),
    ...(options.onApprovalRequest ? { onApprovalRequest: options.onApprovalRequest } : {}),
    ...(options.maxTurnIterations !== undefined
      ? { maxTurnIterations: options.maxTurnIterations }
      : {}),
  });
}

function validateStorageDir(value: unknown): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.includes('\0')) {
    throw new Error('storageDir must be a non-empty directory path');
  }
  return trimmed;
}

function validateApiKey(value: unknown): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || /[\0\r\n]/u.test(trimmed)) {
    throw new Error('provider.apiKey must be a non-empty single-line string');
  }
  return trimmed;
}

function validateModelName(value: unknown, field: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (
    !trimmed
    || trimmed.length > MAX_MODEL_NAME_LENGTH
    || /[\u0000-\u001f\u007f]/u.test(trimmed)
  ) {
    throw new Error(`${field} must be a non-empty model identifier (max ${MAX_MODEL_NAME_LENGTH} chars)`);
  }
  return trimmed;
}

function validateProviderBaseUrl(value: unknown, allowInsecureHttp: boolean): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (!trimmed || trimmed.length > MAX_BASE_URL_LENGTH) {
    throw new Error('provider.baseUrl must be a valid HTTP(S) URL');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('provider.baseUrl must be a valid HTTP(S) URL');
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new Error('provider.baseUrl must not embed credentials or URL fragments');
  }
  const isLoopback = parsed.hostname === 'localhost'
    || parsed.hostname === '127.0.0.1'
    || parsed.hostname === '[::1]'
    || parsed.hostname === '::1';
  if (parsed.protocol === 'https:') {
    return trimmed.replace(/\/+$/u, '');
  }
  if (parsed.protocol === 'http:' && (isLoopback || allowInsecureHttp)) {
    return trimmed.replace(/\/+$/u, '');
  }
  throw new Error('Remote provider.baseUrl must use HTTPS; plain HTTP is allowed only for loopback addresses');
}
