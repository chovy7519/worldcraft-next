/**
 * Public Barrel Export for WorldCraft Next Conversational "文字造城" LLM & Patch Engine.
 */
export {
  BARBICAN_SHAPE_LABELS,
  buildSpatialSummary,
  CARDINAL_GATE_LABELS,
  CITY_LAYOUT_MODE_LABELS,
  COAST_SIDE_LABELS,
  COURTYARD_MODE_LABELS,
  EXPRESSWAY_STYLE_LABELS,
  GRID_ARCHETYPE_LABELS,
  LANDMARK_KIND_LABELS,
  LLM_TOOLS,
  QUICK_PROMPTS,
  RIVER_BRANCH_MODE_LABELS,
  SYSTEM_PROMPT,
  type OpenAiToolDefinition,
  type SelectedContext,
} from './prompts';

export {
  applyTransactionalPatch,
  formatPatchOpSummary,
  parseOfflineIntent,
  type OfflineIntentResult,
  type PatchConflictSummary,
  type TransactionalPatchResult,
} from './patches';

export {
  DEFAULT_LLM_MODEL,
  DEFAULT_PROXY_URL,
  executeCityChatTurn,
  type ChatTurnMessage,
  type CityChatRequest,
  type CityChatResult,
  type LlmConfig,
} from './client';
