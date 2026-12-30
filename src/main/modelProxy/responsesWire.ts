/**
 * Wire shapes for the pragmatic translation subset between the OpenAI
 * Responses API (what Codex 0.148.0 speaks) and OpenAI-compatible Chat
 * Completions (what DeepSeek/Qwen/Kimi/GLM speak).
 *
 * These shapes follow the publicly documented OpenAI wire formats with a few
 * pragmatic extensions; see `responsesCompatProxy.ts` for the translation
 * decisions and hedges.
 */

export type ResponsesInputItem =
  | {
      type?: 'message';
      role: 'user' | 'assistant' | 'system' | 'developer';
      content: string | Array<{ type?: string; text?: string }>;
    }
  | {
      type: 'function_call';
      call_id: string;
      name: string;
      /** JSON-encoded arguments string. */
      arguments: string;
    }
  | {
      type: 'function_call_output';
      call_id: string;
      output: string;
    }
  | { type: string; [key: string]: unknown };

export interface ResponsesFunctionTool {
  type?: 'function';
  name?: string;
  description?: string;
  parameters?: Record<string, unknown>;
  function?: {
    name?: string;
    description?: string;
    parameters?: Record<string, unknown>;
  };
}

export interface ResponsesRequest {
  model?: string;
  reasoning?: { effort?: string } | null;
  instructions?: string;
  input?: string | ResponsesInputItem[];
  tools?: ResponsesFunctionTool[];
  tool_choice?: unknown;
  temperature?: number;
  top_p?: number;
  max_output_tokens?: number;
  stream?: boolean;
  [key: string]: unknown;
}

export interface ResponsesOutputText {
  type: 'output_text';
  text: string;
  annotations: unknown[];
}

export interface ResponsesMessageItem {
  type: 'message';
  id: string;
  status: 'in_progress' | 'completed';
  role: 'assistant';
  content: ResponsesOutputText[];
}

export interface ResponsesFunctionCallItem {
  type: 'function_call';
  id: string;
  status: 'in_progress' | 'completed';
  call_id: string;
  name: string;
  arguments: string;
}

export type ResponsesOutputItem = ResponsesMessageItem | ResponsesFunctionCallItem;

export interface ResponsesUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
}

export interface ResponsesObject {
  id: string;
  object: 'response';
  status: 'in_progress' | 'completed' | 'incomplete' | 'failed';
  model: string;
  output: ResponsesOutputItem[];
  usage?: ResponsesUsage;
  error?: { code?: string; message?: string } | null;
}

export type ResponsesStreamEvent =
  | { type: 'response.created'; response: ResponsesObject }
  | { type: 'response.output_item.added'; output_index: number; item: ResponsesOutputItem }
  | {
      type: 'response.output_text.delta';
      item_id: string;
      output_index: number;
      content_index: number;
      delta: string;
    }
  | {
      type: 'response.function_call_arguments.delta';
      item_id: string;
      output_index: number;
      delta: string;
    }
  | { type: 'response.output_item.done'; output_index: number; item: ResponsesOutputItem }
  | { type: 'response.completed'; response: ResponsesObject };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export interface ChatCompletionRequest {
  model: string;
  reasoning_effort?: string;
  messages: ChatMessage[];
  stream: true;
  temperature?: number;
  top_p?: number;
  max_tokens?: number;
  tools?: Array<{ type: 'function'; function: { name: string; description?: string; parameters?: Record<string, unknown> } }>;
  tool_choice?: unknown;
  [key: string]: unknown;
}

export interface ChatCompletionChunk {
  id?: string;
  model?: string;
  choices?: Array<{
    index?: number;
    delta?: {
      content?: string | null;
      role?: string;
      tool_calls?: Array<{
        index: number;
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  } | null;
}
