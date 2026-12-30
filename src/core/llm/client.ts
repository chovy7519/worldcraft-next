/**
 * Conversational City LLM Client with Strict Zod Validation, 1x Automatic Self-Repair,
 * Transactional Lock Protection, and Honest Offline Fallback.
 */
import type { CityScene } from '../schema/scene';
import {
  PatchBatchSchema,
  WorldSpecSchema,
  type PatchOp,
  type WorldSpec,
} from '../schema/worldSpec';
import {
  applyTransactionalPatch,
  parseOfflineIntent,
  type PatchConflictSummary,
} from './patches';
import {
  LLM_TOOLS,
  SYSTEM_PROMPT,
  buildSpatialSummary,
  type SelectedContext,
} from './prompts';

export const DEFAULT_PROXY_URL = '/api/llm';
export const DEFAULT_LLM_MODEL = 'gpt-4o-mini';
const MAX_HISTORY_MESSAGES = 12;

export interface LlmConfig {
  mode: 'offline' | 'proxy' | 'direct';
  proxyUrl?: string;
  endpoint?: string;
  apiKey?: string;
  model?: string;
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface CityChatRequest {
  prompt: string;
  spec: WorldSpec;
  scene: CityScene;
  history: ChatTurnMessage[];
  selection?: SelectedContext | null;
  config: LlmConfig;
}

export interface CityChatResult {
  ok: boolean;
  modeUsed: 'llm-proxy' | 'llm-direct' | 'offline-fallback';
  summary: string;
  nextSpec: WorldSpec;
  appliedOps: PatchOp[];
  conflicts: Array<{ code: string; message: string; entityId?: string }>;
  rawReasoning?: string;
  warning?: string;
}

interface OpenAiToolCall {
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_call_id?: string;
  tool_calls?: OpenAiToolCall[];
}

interface OpenAiChatResponse {
  choices?: Array<{
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAiToolCall[];
    };
  }>;
  error?: { message?: string } | string;
}

type ToolEvalOutcome =
  | { kind: 'result'; result: CityChatResult }
  | {
      kind: 'retryable_schema_error';
      errorMessage: string;
      rawReasoning?: string;
      assistantMessage: OpenAiChatMessage;
      toolCallId?: string;
    };

function runOfflineFallback(
  req: CityChatRequest,
  warning?: string,
): CityChatResult {
  const intent = parseOfflineIntent(req.prompt, req.spec, req.selection);

  if (intent.mode === 'replace_spec' && intent.nextSpec) {
    const validated = WorldSpecSchema.safeParse(intent.nextSpec);
    if (!validated.success) {
      return {
        ok: false,
        modeUsed: 'offline-fallback',
        summary: '离线生成的城市规范未通过 Schema 校验，已保持原城市不变。',
        nextSpec: req.spec,
        appliedOps: [],
        conflicts: validated.error.issues.map((i) => ({
          code: 'SCHEMA_INVALID',
          message: `${i.path.join('.')}: ${i.message}`,
        })),
        ...(warning ? { warning } : {}),
      };
    }
    return {
      ok: true,
      modeUsed: 'offline-fallback',
      summary: intent.summary,
      nextSpec: validated.data,
      appliedOps: [],
      conflicts: [],
      ...(warning ? { warning } : {}),
    };
  }

  if (intent.ops.length === 0) {
    return {
      ok: false,
      modeUsed: 'offline-fallback',
      summary: intent.summary,
      nextSpec: req.spec,
      appliedOps: [],
      conflicts: [],
      ...(warning ? { warning } : {}),
    };
  }

  const patched = applyTransactionalPatch(req.spec, intent.ops);
  if (!patched.ok) {
    const reason = patched.conflicts.map((c) => c.message).join('；');
    return {
      ok: false,
      modeUsed: 'offline-fallback',
      summary: `变更已原子回滚：${reason}`,
      nextSpec: req.spec,
      appliedOps: [],
      conflicts: patched.conflicts,
      ...(warning ? { warning } : {}),
    };
  }

  return {
    ok: true,
    modeUsed: 'offline-fallback',
    summary: patched.diffSummary.length > 0 ? patched.diffSummary.join('；') : intent.summary,
    nextSpec: patched.spec,
    appliedOps: patched.appliedOps,
    conflicts: [],
    ...(warning ? { warning } : {}),
  };
}

function formatZodIssues(issues: ReadonlyArray<{ path: Array<string | number>; message: string }>): string {
  return issues
    .slice(0, 8)
    .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
    .join('; ');
}

function evaluateLlmResponse(
  response: OpenAiChatResponse,
  spec: WorldSpec,
  modeUsed: 'llm-proxy' | 'llm-direct',
): ToolEvalOutcome {
  const msg = response.choices?.[0]?.message;
  const rawReasoning =
    typeof msg?.content === 'string' && msg.content.trim() ? msg.content.trim() : undefined;

  const toolCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];
  const toolCall = toolCalls[0];

  const assistantMessage: OpenAiChatMessage = {
    role: 'assistant',
    content: typeof msg?.content === 'string' ? msg.content : '',
    ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
  };

  if (!toolCall || !toolCall.function?.name) {
    return {
      kind: 'retryable_schema_error',
      errorMessage: '响应中缺少必需的工具调用（必须调用 patch_world_spec 或 generate_world_spec）',
      rawReasoning,
      assistantMessage,
    };
  }

  const toolName = toolCall.function.name;
  const toolCallId = toolCall.id ?? 'call_retry_1';
  const rawArgs = toolCall.function.arguments ?? '';

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawArgs);
  } catch (err) {
    return {
      kind: 'retryable_schema_error',
      errorMessage: `工具 ${toolName} 的 JSON 参数解析失败: ${err instanceof Error ? err.message : String(err)}`,
      rawReasoning,
      assistantMessage,
      toolCallId,
    };
  }

  if (toolName === 'patch_world_spec') {
    const batch = PatchBatchSchema.safeParse(parsedJson);
    if (!batch.success) {
      return {
        kind: 'retryable_schema_error',
        errorMessage: `PatchBatchSchema 校验失败: ${formatZodIssues(batch.error.issues)}`,
        rawReasoning,
        assistantMessage,
        toolCallId,
      };
    }

    const applied = applyTransactionalPatch(spec, batch.data.ops);
    if (!applied.ok) {
      // Schema invariants discovered after merging (e.g. maxFloors < minFloors) are retryable;
      // Lock conflicts / missing entities must be surfaced directly and rolled back!
      const onlySchemaInvalid =
        applied.conflicts.length > 0 &&
        applied.conflicts.every((c) => c.code === 'SCHEMA_INVALID');
      if (onlySchemaInvalid) {
        return {
          kind: 'retryable_schema_error',
          errorMessage: `合并后的 WorldSpec 校验失败: ${applied.conflicts.map((c) => c.message).join('; ')}`,
          rawReasoning,
          assistantMessage,
          toolCallId,
        };
      }

      const reason = applied.conflicts.map((c) => c.message).join('；');
      return {
        kind: 'result',
        result: {
          ok: false,
          modeUsed,
          summary: `操作已原子回滚：${reason}`,
          nextSpec: spec,
          appliedOps: [],
          conflicts: applied.conflicts,
          ...(rawReasoning ? { rawReasoning } : {}),
        },
      };
    }

    const summary =
      batch.data.summary?.trim() ||
      (applied.diffSummary.length > 0 ? applied.diffSummary.join('；') : '已完成城市语义更新');

    return {
      kind: 'result',
      result: {
        ok: true,
        modeUsed,
        summary,
        nextSpec: applied.spec,
        appliedOps: applied.appliedOps,
        conflicts: [],
        ...(rawReasoning ? { rawReasoning } : {}),
      },
    };
  }

  if (toolName === 'generate_world_spec') {
    const obj = parsedJson && typeof parsedJson === 'object' ? (parsedJson as Record<string, unknown>) : {};
    const candidateSpec = 'spec' in obj && obj.spec && typeof obj.spec === 'object' ? obj.spec : parsedJson;
    const llmSummary = typeof obj.summary === 'string' && obj.summary.trim() ? obj.summary.trim() : '';

    const validated = WorldSpecSchema.safeParse(candidateSpec);
    if (!validated.success) {
      return {
        kind: 'retryable_schema_error',
        errorMessage: `WorldSpecSchema 校验失败: ${formatZodIssues(validated.error.issues)}`,
        rawReasoning,
        assistantMessage,
        toolCallId,
      };
    }

    return {
      kind: 'result',
      result: {
        ok: true,
        modeUsed,
        summary: llmSummary || `已生成新城市「${validated.data.name}」（${validated.data.districts.length} 个分区）`,
        nextSpec: validated.data,
        appliedOps: [],
        conflicts: [],
        ...(rawReasoning ? { rawReasoning } : {}),
      },
    };
  }

  return {
    kind: 'retryable_schema_error',
    errorMessage: `不支持的工具名 "${toolName}"，仅允许 patch_world_spec 或 generate_world_spec`,
    rawReasoning,
    assistantMessage,
    toolCallId,
  };
}

async function postChatCompletion(
  url: string,
  headers: Record<string, string>,
  model: string,
  messages: OpenAiChatMessage[],
): Promise<OpenAiChatResponse> {
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.1,
      messages,
      tools: LLM_TOOLS,
      tool_choice: 'required',
    }),
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: string | { message?: string } };
      if (typeof errBody?.error === 'string') detail = `${detail}: ${errBody.error}`;
      else if (typeof errBody?.error?.message === 'string') {
        detail = `${detail}: ${errBody.error.message}`;
      }
    } catch {
      // Ignore unparseable error bodies
    }
    throw new Error(detail);
  }

  return (await res.json()) as OpenAiChatResponse;
}

/**
 * Executes a single conversational city-building turn in `proxy`, `direct`, or `offline` mode.
 *
 * - Sends compact spatial context + up to 12 recent turns + tool schemas (`generate_world_spec`, `patch_world_spec`).
 * - Strictly validates outputs via Zod with 1 automatic self-repair retry on schema errors.
 * - Enforces entity locks atomically via `applyTransactionalPatch`.
 * - Falls back cleanly to `parseOfflineIntent` (`modeUsed: 'offline-fallback'`) with an honest `warning`
 *   whenever the proxy/upstream API is unreachable or missing credentials.
 */
export async function executeCityChatTurn(req: CityChatRequest): Promise<CityChatResult> {
  const prompt = req.prompt.trim();
  const requestedMode: 'llm-proxy' | 'llm-direct' | 'offline-fallback' =
    req.config.mode === 'offline'
      ? 'offline-fallback'
      : req.config.mode === 'direct'
        ? 'llm-direct'
        : 'llm-proxy';

  if (!prompt) {
    return {
      ok: false,
      modeUsed: requestedMode,
      summary: '请输入城市生成或修改指令。',
      nextSpec: req.spec,
      appliedOps: [],
      conflicts: [],
    };
  }

  if (req.config.mode === 'offline') {
    return runOfflineFallback(req);
  }

  let url: string;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const model = req.config.model?.trim() || DEFAULT_LLM_MODEL;

  if (req.config.mode === 'direct') {
    const endpoint = req.config.endpoint?.trim();
    const apiKey = req.config.apiKey?.trim();
    if (!endpoint || !apiKey) {
      return runOfflineFallback(
        req,
        '直连模式未配置 Endpoint 或 API Key，已自动降级为离线规则引擎。',
      );
    }
    url = endpoint;
    headers.Authorization = `Bearer ${apiKey}`;
  } else {
    url = req.config.proxyUrl?.trim() || DEFAULT_PROXY_URL;
  }

  const modeUsed: 'llm-proxy' | 'llm-direct' =
    req.config.mode === 'direct' ? 'llm-direct' : 'llm-proxy';

  const spatialSummary = buildSpatialSummary(req.spec, req.scene, req.selection);
  const recentHistory: OpenAiChatMessage[] = req.history
    .filter((m) => m.content.trim().length > 0)
    .slice(-MAX_HISTORY_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content }));

  const messages: OpenAiChatMessage[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...recentHistory,
    {
      role: 'user',
      content: `${spatialSummary}\n\n[用户指令]\n${prompt}`,
    },
  ];

  // Attempt 1
  let firstResponse: OpenAiChatResponse;
  try {
    firstResponse = await postChatCompletion(url, headers, model, messages);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return runOfflineFallback(
      req,
      `LLM 服务不可用（${reason}），已自动降级为离线规则引擎。`,
    );
  }

  const firstEval = evaluateLlmResponse(firstResponse, req.spec, modeUsed);
  if (firstEval.kind === 'result') {
    return firstEval.result;
  }

  // Attempt 2: 1 automatic Zod self-repair retry feeding validation error back to LLM
  const repairMessages: OpenAiChatMessage[] = [...messages, firstEval.assistantMessage];
  if (firstEval.toolCallId) {
    repairMessages.push({
      role: 'tool',
      tool_call_id: firstEval.toolCallId,
      content: JSON.stringify({
        error: 'SCHEMA_VALIDATION_FAILED',
        message: firstEval.errorMessage,
        instruction:
          '请根据上述 Zod 校验错误修正工具参数（注意枚举值、数值范围与 maxFloors >= minFloors），重新调用工具。',
      }),
    });
  } else {
    repairMessages.push({
      role: 'user',
      content: `上一次回复未通过结构化校验（${firstEval.errorMessage}）。请务必调用 patch_world_spec 或 generate_world_spec 工具并返回合法参数。`,
    });
  }

  let retryResponse: OpenAiChatResponse;
  try {
    retryResponse = await postChatCompletion(url, headers, model, repairMessages);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return runOfflineFallback(
      req,
      `LLM 自修复重试请求失败（${reason}），已自动降级为离线规则引擎。`,
    );
  }

  const retryEval = evaluateLlmResponse(retryResponse, req.spec, modeUsed);
  if (retryEval.kind === 'result') {
    return retryEval.result;
  }

  const conflicts: PatchConflictSummary[] = [
    {
      code: 'SCHEMA_INVALID',
      message: retryEval.errorMessage,
    },
  ];
  return {
    ok: false,
    modeUsed,
    summary: `LLM 输出经自动修复后仍未通过 Schema 校验，已保持当前城市不变：${retryEval.errorMessage}`,
    nextSpec: req.spec,
    appliedOps: [],
    conflicts,
    ...(retryEval.rawReasoning ? { rawReasoning: retryEval.rawReasoning } : {}),
  };
}
