/**
 * Zustand State Store for WorldCraft Next Conversational 3D City Studio.
 *
 * Manages WorldSpec, compiled CityScene, Undo/Redo history stacks, multi-turn chat log,
 * 3D entity selection, persisted LLM configuration, lock toggles, JSON import/export, and toasts.
 */
import { create } from 'zustand';
import {
  DEFAULT_WORLD_SPEC,
  WORLD_PRESETS,
  WorldSpecSchema,
  type Atmosphere,
  type LockTargetKind,
  type PatchOp,
  type WorldPresetId,
  type WorldSpec,
} from '../core/schema/worldSpec';
import type { CityScene, SceneCameraPreset } from '../core/schema/scene';
import { compileCity } from '../core/pcg/compile';
import {
  DEFAULT_LLM_MODEL,
  DEFAULT_PROXY_URL,
  applyTransactionalPatch,
  executeCityChatTurn,
  formatPatchOpSummary,
  type ChatTurnMessage,
  type CityChatResult,
  type LlmConfig,
  type SelectedContext,
} from '../core/llm';

const LLM_CONFIG_STORAGE_KEY = 'worldcraft_next_llm_config_v2';
const MAX_HISTORY_DEPTH = 40;

export type ToastTone = 'info' | 'success' | 'warning' | 'error';
export type RenderQuality = 'cinematic' | 'standard';

export interface ToastNotice {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface StudioChatMessage extends ChatTurnMessage {
  id: string;
  timestamp: number;
  ok?: boolean;
  modeUsed?: CityChatResult['modeUsed'];
  appliedOps?: PatchOp[];
  diffSummaries?: string[];
  conflicts?: CityChatResult['conflicts'];
  warning?: string;
}

function loadPersistedLlmConfig(): LlmConfig {
  // Default to deterministic built-in offline engine for zero console errors out-of-the-box;
  // users can switch to Local Proxy (`npm run proxy`) or Direct OpenAI in 1 click inside ChatDrawer.
  const defaults: LlmConfig = {
    mode: 'offline',
    proxyUrl: DEFAULT_PROXY_URL,
    endpoint: '',
    apiKey: '',
    model: DEFAULT_LLM_MODEL,
  };
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return defaults;
  }
  try {
    const raw = window.localStorage.getItem(LLM_CONFIG_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<LlmConfig>;
    const mode =
      parsed.mode === 'offline' || parsed.mode === 'proxy' || parsed.mode === 'direct'
        ? parsed.mode
        : 'offline';
    return {
      mode,
      proxyUrl: typeof parsed.proxyUrl === 'string' && parsed.proxyUrl ? parsed.proxyUrl : DEFAULT_PROXY_URL,
      endpoint: typeof parsed.endpoint === 'string' ? parsed.endpoint : '',
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
      model: typeof parsed.model === 'string' && parsed.model ? parsed.model : DEFAULT_LLM_MODEL,
    };
  } catch {
    return defaults;
  }
}

function savePersistedLlmConfig(config: LlmConfig): void {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return;
  try {
    window.localStorage.setItem(LLM_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore private-mode storage restrictions
  }
}

let msgSeq = 1;
let toastSeq = 1;

function nextMsgId(): string {
  return `msg_${Date.now()}_${msgSeq++}`;
}

function makeWelcomeMessage(spec: WorldSpec): StudioChatMessage {
  return {
    id: nextMsgId(),
    role: 'assistant',
    timestamp: Date.now(),
    ok: true,
    content: `已载入「${spec.name}」2.5D 城市模型（${spec.districts.length} 个分区）。你可以直接用中文描述修改分区风格、河道桥梁、昼夜光影，或点击 3D 建筑选中区域后再下达局部改造指令。`,
  };
}

function buildDiffSummaries(specBefore: WorldSpec, ops: ReadonlyArray<PatchOp>): string[] {
  const districtNames = new Map(specBefore.districts.map((d) => [d.id, d.name]));
  const landmarkNames = new Map(specBefore.landmarks.map((l) => [l.id, l.name]));
  return ops.map((op) => formatPatchOpSummary(op, districtNames, landmarkNames));
}

export interface StudioStore {
  spec: WorldSpec;
  scene: CityScene;
  activePresetId: WorldPresetId | 'custom';
  history: WorldSpec[];
  future: WorldSpec[];
  messages: StudioChatMessage[];
  selection: SelectedContext | null;
  activeCameraId: SceneCameraPreset['id'];
  cameraFlyNonce: number;
  llmConfig: LlmConfig;
  renderQuality: RenderQuality;
  isBusy: boolean;
  isExportingGlb: boolean;
  toast: ToastNotice | null;
  showSettings: boolean;
  chatFocusNonce: number;
  chatDraftPrefill: string | null;

  sendChatPrompt: (text: string) => Promise<void>;
  selectPreset: (id: WorldPresetId) => void;
  rerollSeed: () => void;
  setAtmosphere: (atm: Atmosphere) => void;
  setRenderQuality: (quality: RenderQuality) => void;
  renameWorld: (name: string) => void;
  toggleLock: (kind: LockTargetKind, id: string, reason?: string) => void;
  undo: () => void;
  redo: () => void;
  importSpecJson: (json: string) => { ok: boolean; error?: string };
  setSelection: (sel: SelectedContext | null) => void;
  selectCameraPreset: (id: SceneCameraPreset['id']) => void;
  setLlmConfig: (cfg: Partial<LlmConfig>) => void;
  setShowSettings: (show: boolean) => void;
  setIsExportingGlb: (exporting: boolean) => void;
  showToast: (message: string, tone?: ToastTone) => void;
  clearToast: () => void;
  requestChatFocus: (prefill?: string) => void;
  consumeChatDraftPrefill: () => void;
}

const initialSpec = DEFAULT_WORLD_SPEC;
const initialScene = compileCity(initialSpec);

function commitSpecUpdate(
  state: StudioStore,
  nextSpec: WorldSpec,
  presetTag?: WorldPresetId | 'custom',
): Pick<StudioStore, 'spec' | 'scene' | 'history' | 'future' | 'activePresetId'> {
  const nextScene = compileCity(nextSpec, {
    previousScene: state.scene,
    previousSpec: state.spec,
  });
  const history = [...state.history, state.spec].slice(-MAX_HISTORY_DEPTH);
  return {
    spec: nextSpec,
    scene: nextScene,
    history,
    future: [],
    activePresetId: presetTag ?? state.activePresetId,
  };
}

export const useStudioStore = create<StudioStore>((set, get) => ({
  spec: initialSpec,
  scene: initialScene,
  activePresetId: 'modern_coastal_city',
  history: [],
  future: [],
  messages: [makeWelcomeMessage(initialSpec)],
  selection: null,
  activeCameraId: 'overview',
  cameraFlyNonce: 0,
  llmConfig: loadPersistedLlmConfig(),
  renderQuality: 'cinematic',
  isBusy: false,
  isExportingGlb: false,
  toast: null,
  showSettings: false,
  chatFocusNonce: 0,
  chatDraftPrefill: null,

  async sendChatPrompt(text: string) {
    const prompt = text.trim();
    if (!prompt || get().isBusy) return;

    const userMsg: StudioChatMessage = {
      id: nextMsgId(),
      role: 'user',
      content: prompt,
      timestamp: Date.now(),
    };

    const stateBefore = get();
    const historyForLlm: ChatTurnMessage[] = stateBefore.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    set({
      isBusy: true,
      messages: [...stateBefore.messages, userMsg],
    });

    try {
      const result = await executeCityChatTurn({
        prompt,
        spec: stateBefore.spec,
        scene: stateBefore.scene,
        history: historyForLlm,
        selection: stateBefore.selection,
        config: stateBefore.llmConfig,
      });

      const current = get();
      const diffSummaries =
        result.appliedOps.length > 0
          ? buildDiffSummaries(stateBefore.spec, result.appliedOps)
          : [];

      const assistantMsg: StudioChatMessage = {
        id: nextMsgId(),
        role: 'assistant',
        content: result.summary,
        timestamp: Date.now(),
        ok: result.ok,
        modeUsed: result.modeUsed,
        appliedOps: result.appliedOps,
        diffSummaries,
        conflicts: result.conflicts,
        warning: result.warning,
      };

      if (result.ok) {
        const committed = commitSpecUpdate(current, result.nextSpec, 'custom');
        set({
          ...committed,
          isBusy: false,
          messages: [...current.messages, assistantMsg],
          toast: {
            id: toastSeq++,
            message: result.warning
              ? `${result.summary}（已降级离线引擎）`
              : `城市已更新 · 编译 ${committed.scene.metrics.totalMs.toFixed(0)}ms`,
            tone: result.warning ? 'warning' : 'success',
          },
        });
      } else {
        set({
          isBusy: false,
          messages: [...current.messages, assistantMsg],
          toast: {
            id: toastSeq++,
            message:
              result.conflicts.length > 0
                ? '命中实体锁或约束冲突，操作已原子回滚'
                : result.summary,
            tone: 'warning',
          },
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const current = get();
      set({
        isBusy: false,
        messages: [
          ...current.messages,
          {
            id: nextMsgId(),
            role: 'assistant',
            content: `执行对话指令时发生异常：${msg}`,
            timestamp: Date.now(),
            ok: false,
          },
        ],
        toast: {
          id: toastSeq++,
          message: `对话执行失败：${msg}`,
          tone: 'error',
        },
      });
    }
  },

  selectPreset(id: WorldPresetId) {
    const presetSpec = WORLD_PRESETS[id];
    if (!presetSpec) return;
    const state = get();
    const committed = commitSpecUpdate(state, structuredClone(presetSpec), id);
    set({
      ...committed,
      selection: null,
      activeCameraId: 'overview',
      cameraFlyNonce: state.cameraFlyNonce + 1,
      toast: {
        id: toastSeq++,
        message: `已切换预设「${presetSpec.name}」（${committed.scene.metrics.counts.buildings} 栋建筑）`,
        tone: 'info',
      },
    });
  },

  rerollSeed() {
    const state = get();
    const nextSeed = ((state.spec.seed * 1664525 + 1013904223) >>> 0) % 899_999 + 100_000;
    const patched = applyTransactionalPatch(state.spec, [{ op: 'set_seed', seed: nextSeed }]);
    if (!patched.ok) return;
    const committed = commitSpecUpdate(state, patched.spec);
    set({
      ...committed,
      selection: null,
      toast: {
        id: toastSeq++,
        message: `已重骰城市种子 #${nextSeed}`,
        tone: 'info',
      },
    });
  },

  setAtmosphere(atm: Atmosphere) {
    const state = get();
    if (state.spec.atmosphere === atm) return;
    const patched = applyTransactionalPatch(state.spec, [{ op: 'set_atmosphere', atmosphere: atm }]);
    if (!patched.ok) return;
    const committed = commitSpecUpdate(state, patched.spec);
    set(committed);
  },

  setRenderQuality(quality: RenderQuality) {
    set({
      renderQuality: quality,
      toast: {
        id: toastSeq++,
        message:
          quality === 'cinematic'
            ? '已切换影视级画质（实时平面水面反射 + GTAO 环境光遮蔽 + 辉光）'
            : '已切换标准流畅画质（PBR 水面与软阴影）',
        tone: 'info',
      },
    });
  },

  renameWorld(name: string) {
    const trimmed = name.trim();
    const state = get();
    if (!trimmed || trimmed === state.spec.name) return;
    const patched = applyTransactionalPatch(state.spec, [{ op: 'rename_world', name: trimmed }]);
    if (!patched.ok) return;
    const committed = commitSpecUpdate(state, patched.spec, 'custom');
    set(committed);
  },

  toggleLock(kind: LockTargetKind, id: string, reason?: string) {
    const state = get();
    const existing = state.spec.locks.find((l) => l.entityId === id);
    const op: PatchOp = existing
      ? { op: 'unlock_entity', entityId: id }
      : {
          op: 'lock_entity',
          lock: {
            entityId: id,
            kind,
            scope: 'all',
            reason: reason ?? '用户在 3D 工作台手动锁定',
          },
        };

    const patched = applyTransactionalPatch(state.spec, [op]);
    if (!patched.ok) {
      set({
        toast: {
          id: toastSeq++,
          message: patched.conflicts.map((c) => c.message).join('；'),
          tone: 'error',
        },
      });
      return;
    }

    const committed = commitSpecUpdate(state, patched.spec);
    set({
      ...committed,
      toast: {
        id: toastSeq++,
        message: existing ? `已解锁 ${id}` : `已锁定 ${id}（受事务回滚保护）`,
        tone: existing ? 'info' : 'success',
      },
    });
  },

  undo() {
    const state = get();
    if (state.history.length === 0) return;
    const previous = state.history[state.history.length - 1];
    const nextScene = compileCity(previous, {
      previousScene: state.scene,
      previousSpec: state.spec,
    });
    set({
      spec: previous,
      scene: nextScene,
      history: state.history.slice(0, -1),
      future: [state.spec, ...state.future].slice(0, MAX_HISTORY_DEPTH),
      selection: null,
      toast: {
        id: toastSeq++,
        message: '已撤销上一步变更',
        tone: 'info',
      },
    });
  },

  redo() {
    const state = get();
    if (state.future.length === 0) return;
    const next = state.future[0];
    const nextScene = compileCity(next, {
      previousScene: state.scene,
      previousSpec: state.spec,
    });
    set({
      spec: next,
      scene: nextScene,
      history: [...state.history, state.spec].slice(-MAX_HISTORY_DEPTH),
      future: state.future.slice(1),
      selection: null,
      toast: {
        id: toastSeq++,
        message: '已重做变更',
        tone: 'info',
      },
    });
  },

  importSpecJson(json: string) {
    try {
      const raw = JSON.parse(json) as unknown;
      const parsed = WorldSpecSchema.safeParse(raw);
      if (!parsed.success) {
        const error = parsed.error.issues
          .slice(0, 3)
          .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
          .join('; ');
        set({
          toast: { id: toastSeq++, message: `JSON 校验失败：${error}`, tone: 'error' },
        });
        return { ok: false, error };
      }
      const state = get();
      const committed = commitSpecUpdate(state, parsed.data, 'custom');
      set({
        ...committed,
        selection: null,
        toast: {
          id: toastSeq++,
          message: `已导入城市规范「${parsed.data.name}」`,
          tone: 'success',
        },
      });
      return { ok: true };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      set({
        toast: { id: toastSeq++, message: `JSON 解析失败：${error}`, tone: 'error' },
      });
      return { ok: false, error };
    }
  },

  setSelection(sel: SelectedContext | null) {
    set({ selection: sel });
  },

  selectCameraPreset(id: SceneCameraPreset['id']) {
    set((s) => ({
      activeCameraId: id,
      cameraFlyNonce: s.cameraFlyNonce + 1,
    }));
  },

  setLlmConfig(cfg: Partial<LlmConfig>) {
    const next = { ...get().llmConfig, ...cfg };
    savePersistedLlmConfig(next);
    set({ llmConfig: next });
  },

  setShowSettings(show: boolean) {
    set({ showSettings: show });
  },

  setIsExportingGlb(exporting: boolean) {
    set({ isExportingGlb: exporting });
  },

  showToast(message: string, tone: ToastTone = 'info') {
    set({ toast: { id: toastSeq++, message, tone } });
  },

  clearToast() {
    set({ toast: null });
  },

  requestChatFocus(prefill?: string) {
    set((s) => ({
      chatFocusNonce: s.chatFocusNonce + 1,
      chatDraftPrefill: prefill ?? s.chatDraftPrefill,
    }));
  },

  consumeChatDraftPrefill() {
    set({ chatDraftPrefill: null });
  },
}));
