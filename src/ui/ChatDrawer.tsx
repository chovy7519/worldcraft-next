/**
 * Conversational "文字造城" Sidebar Drawer.
 *
 * Features multi-turn chat bubbles, applied PatchOp diff pills, lock conflict rollback alerts,
 * active mode badge (LLM 代理 / 直连 LLM / 离线引擎), clickable Chinese QUICK_PROMPTS,
 * selection context grounding chip, and collapsible LLM API settings panel.
 */
import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronRight,
  Cpu,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MapPin,
  MessageSquareText,
  Send,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import { QUICK_PROMPTS, type CityChatResult, type LlmConfig } from '../core/llm';
import { useStudioStore } from '../state/store';

export interface ChatDrawerProps {
  isCollapsed: boolean;
  onToggleCollapse: () => void;
}

const MODE_LABELS: Record<LlmConfig['mode'], string> = {
  proxy: 'LLM 代理',
  direct: '直连 LLM',
  offline: '离线引擎',
};

const USED_MODE_LABELS: Record<CityChatResult['modeUsed'], string> = {
  'llm-proxy': 'LLM 代理',
  'llm-direct': '直连 LLM',
  'offline-fallback': '离线引擎',
};

export function ChatDrawer({ isCollapsed, onToggleCollapse }: ChatDrawerProps) {
  const messages = useStudioStore((s) => s.messages);
  const selection = useStudioStore((s) => s.selection);
  const llmConfig = useStudioStore((s) => s.llmConfig);
  const isBusy = useStudioStore((s) => s.isBusy);
  const showSettings = useStudioStore((s) => s.showSettings);
  const chatFocusNonce = useStudioStore((s) => s.chatFocusNonce);
  const chatDraftPrefill = useStudioStore((s) => s.chatDraftPrefill);

  const sendChatPrompt = useStudioStore((s) => s.sendChatPrompt);
  const setLlmConfig = useStudioStore((s) => s.setLlmConfig);
  const setShowSettings = useStudioStore((s) => s.setShowSettings);
  const setSelection = useStudioStore((s) => s.setSelection);
  const consumeChatDraftPrefill = useStudioStore((s) => s.consumeChatDraftPrefill);

  const [draft, setDraft] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);

  const inputRef = useRef<HTMLTextAreaElement>(null);
  const feedEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isBusy]);

  useEffect(() => {
    if (chatFocusNonce > 0) {
      if (chatDraftPrefill) {
        setDraft(chatDraftPrefill);
        consumeChatDraftPrefill();
      }
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }
  }, [chatFocusNonce, chatDraftPrefill, consumeChatDraftPrefill]);

  const handleSend = () => {
    const text = draft.trim();
    if (!text || isBusy) return;
    setDraft('');
    void sendChatPrompt(text);
  };

  if (isCollapsed) {
    return (
      <button
        type="button"
        className="drawer-reopen-fab"
        onClick={onToggleCollapse}
        title="展开对话造城助手"
      >
        <MessageSquareText size={16} />
        <span>对话造城</span>
      </button>
    );
  }

  return (
    <aside className="chat-drawer" aria-label="对话造城面板">
      {/* Header */}
      <div className="drawer-header">
        <div className="drawer-title-row">
          <Sparkles size={15} className="accent-gold" />
          <span className="drawer-title">对话造城工作台</span>
          <span className={`mode-badge mode-${llmConfig.mode}`}>
            <Cpu size={11} />
            <span>{MODE_LABELS[llmConfig.mode]}</span>
          </span>
        </div>

        <div className="drawer-header-actions">
          <button
            type="button"
            className={`hud-icon-btn ${showSettings ? 'is-active' : ''}`}
            onClick={() => setShowSettings(!showSettings)}
            title="模型与 API 设置"
            aria-label="模型设置"
          >
            <Settings2 size={14} />
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={onToggleCollapse}
            title="收起对话栏（全屏浏览 3D 城市）"
            aria-label="收起对话栏"
          >
            <ChevronRight size={15} />
          </button>
        </div>
      </div>

      {/* Collapsible LLM Settings Panel */}
      {showSettings && (
        <div className="settings-panel">
          <div className="settings-section-label">推理引擎模式</div>
          <div className="settings-mode-row">
            {(['proxy', 'direct', 'offline'] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`settings-mode-btn ${llmConfig.mode === m ? 'is-active' : ''}`}
                onClick={() => setLlmConfig({ mode: m })}
              >
                {MODE_LABELS[m]}
              </button>
            ))}
          </div>

          {llmConfig.mode === 'proxy' && (
            <div className="settings-field">
              <label htmlFor="proxy-url-input">本地代理地址 (默认同源 /api/llm)</label>
              <input
                id="proxy-url-input"
                type="text"
                value={llmConfig.proxyUrl ?? '/api/llm'}
                onChange={(e) => setLlmConfig({ proxyUrl: e.target.value })}
                placeholder="/api/llm"
              />
              <p className="settings-hint">
                未启动本地代理 (`npm run proxy`) 时会自动无缝降级为内置中文离线规则引擎。
              </p>
            </div>
          )}

          {llmConfig.mode === 'direct' && (
            <>
              <div className="settings-field">
                <label htmlFor="direct-endpoint-input">OpenAI 兼容 Chat Completions URL</label>
                <input
                  id="direct-endpoint-input"
                  type="url"
                  value={llmConfig.endpoint ?? ''}
                  onChange={(e) => setLlmConfig({ endpoint: e.target.value })}
                  placeholder="https://api.openai.com/v1/chat/completions"
                />
              </div>
              <div className="settings-field">
                <label htmlFor="direct-key-input">API Key (仅存本地浏览器)</label>
                <div className="password-input-wrap">
                  <input
                    id="direct-key-input"
                    type={showApiKey ? 'text' : 'password'}
                    value={llmConfig.apiKey ?? ''}
                    onChange={(e) => setLlmConfig({ apiKey: e.target.value })}
                    placeholder="sk-..."
                  />
                  <button
                    type="button"
                    className="eye-toggle"
                    onClick={() => setShowApiKey(!showApiKey)}
                    aria-label="切换密钥可见性"
                  >
                    {showApiKey ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </div>
              <div className="settings-field">
                <label htmlFor="direct-model-input">模型名称</label>
                <input
                  id="direct-model-input"
                  type="text"
                  value={llmConfig.model ?? 'gpt-4o-mini'}
                  onChange={(e) => setLlmConfig({ model: e.target.value })}
                  placeholder="gpt-4o-mini / deepseek-chat / qwen-plus"
                />
              </div>
            </>
          )}

          {llmConfig.mode === 'offline' && (
            <p className="settings-hint">
              当前处于纯离线确定性规则引擎模式：零网络依赖，毫秒级响应中文分区风格、层高、河道桥梁、地标、昼夜及锁定指令。
            </p>
          )}
        </div>
      )}

      {/* Multi-Turn Message Feed */}
      <div className="chat-feed">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`chat-bubble ${msg.role === 'user' ? 'is-user' : 'is-assistant'} ${
              msg.ok === false ? 'is-error-state' : ''
            }`}
          >
            <div className="bubble-meta">
              <span className="bubble-role">
                {msg.role === 'user' ? '规划指令' : '城市架构师'}
              </span>
              {msg.modeUsed && (
                <span className={`bubble-mode-tag tag-${msg.modeUsed}`}>
                  {USED_MODE_LABELS[msg.modeUsed]}
                </span>
              )}
            </div>

            <div className="bubble-text">{msg.content}</div>

            {/* Applied PatchOp Diff Pills */}
            {msg.diffSummaries && msg.diffSummaries.length > 0 && (
              <div className="patch-diff-list">
                {msg.diffSummaries.map((diff, idx) => (
                  <div key={idx} className="patch-diff-tag">
                    <span className="diff-plus">+</span>
                    <span>{diff}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Lock / Constraint Conflicts Alert */}
            {msg.conflicts && msg.conflicts.length > 0 && (
              <div className="conflict-box">
                <div className="conflict-title">
                  <Lock size={12} />
                  <span>变更冲突 · 已原子回滚</span>
                </div>
                {msg.conflicts.map((c, idx) => (
                  <div key={idx} className="conflict-item">
                    <code>{c.code}</code> {c.message}
                  </div>
                ))}
              </div>
            )}

            {/* Honest Fallback Warning */}
            {msg.warning && (
              <div className="fallback-warning">
                <AlertCircle size={12} />
                <span>{msg.warning}</span>
              </div>
            )}
          </div>
        ))}

        {isBusy && (
          <div className="chat-bubble is-assistant is-loading">
            <Loader2 size={14} className="spin" />
            <span>正在解析规划语义并重编 2.5D 城市几何...</span>
          </div>
        )}
        <div ref={feedEndRef} />
      </div>

      {/* Quick Prompt Chips */}
      <div className="quick-prompts-bar">
        <div className="quick-prompts-label">快捷造城指令</div>
        <div className="quick-prompts-chips">
          {QUICK_PROMPTS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="prompt-chip"
              disabled={isBusy}
              onClick={() => void sendChatPrompt(item.prompt)}
              title={item.prompt}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {/* Composer */}
      <div className="chat-composer">
        {selection && (
          <div className="composer-selection-chip">
            <MapPin size={12} />
            <span>
              已聚焦：<b>{selection.label ?? selection.id}</b>（对话默认作用于此区域）
            </span>
            <button
              type="button"
              className="chip-clear-btn"
              onClick={() => setSelection(null)}
              aria-label="清除选中上下文"
            >
              <X size={11} />
            </button>
          </div>
        )}

        <div className="composer-input-row">
          <textarea
            ref={inputRef}
            className="composer-textarea"
            rows={2}
            value={draft}
            disabled={isBusy}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSend();
              }
            }}
            placeholder="描述你想如何改造城市… 例：「东岸改成低层坡屋顶老城，加宽河流并切换黄昏」"
          />
          <button
            type="button"
            className="send-btn"
            onClick={handleSend}
            disabled={isBusy || !draft.trim()}
            title="发送指令 (Enter)"
            aria-label="发送"
          >
            {isBusy ? <Loader2 size={15} className="spin" /> : <Send size={15} />}
          </button>
        </div>
      </div>
    </aside>
  );
}
