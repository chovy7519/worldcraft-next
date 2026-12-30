/**
 * Floating Architectural Studio TopBar HUD.
 *
 * Brand + editable city title, preset dropdown, seed reroll, Day/Golden/Night pills,
 * Undo/Redo, prominent One-Click GLB Export button, JSON Export/Import, and scene telemetry pill.
 */
import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Compass,
  Dices,
  Download,
  FileJson,
  Loader2,
  Moon,
  Redo2,
  Sparkles,
  Sun,
  Sunrise,
  Undo2,
  Upload,
} from 'lucide-react';
import {
  ATMOSPHERE_LABELS,
  WORLD_PRESET_LIST,
  type Atmosphere,
  type WorldPresetId,
} from '../core/schema/worldSpec';
import { useStudioStore } from '../state/store';

export interface TopBarProps {
  onExportGlb: () => void;
  onResetCamera: () => void;
}

const ATMOSPHERES: Array<{ id: Atmosphere; label: string; icon: typeof Sun }> = [
  { id: 'day', label: '正午', icon: Sun },
  { id: 'golden', label: '黄昏', icon: Sunrise },
  { id: 'night', label: '夜景', icon: Moon },
];

export function TopBar({ onExportGlb, onResetCamera }: TopBarProps) {
  const spec = useStudioStore((s) => s.spec);
  const scene = useStudioStore((s) => s.scene);
  const activePresetId = useStudioStore((s) => s.activePresetId);
  const renderQuality = useStudioStore((s) => s.renderQuality);
  const canUndo = useStudioStore((s) => s.history.length > 0);
  const canRedo = useStudioStore((s) => s.future.length > 0);
  const isExportingGlb = useStudioStore((s) => s.isExportingGlb);

  const selectPreset = useStudioStore((s) => s.selectPreset);
  const rerollSeed = useStudioStore((s) => s.rerollSeed);
  const setAtmosphere = useStudioStore((s) => s.setAtmosphere);
  const setRenderQuality = useStudioStore((s) => s.setRenderQuality);
  const renameWorld = useStudioStore((s) => s.renameWorld);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const importSpecJson = useStudioStore((s) => s.importSpecJson);
  const showToast = useStudioStore((s) => s.showToast);

  const [titleDraft, setTitleDraft] = useState(spec.name);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTitleDraft(spec.name);
  }, [spec.name]);

  const commitTitle = () => {
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(spec.name);
      return;
    }
    if (trimmed !== spec.name) {
      renameWorld(trimmed);
    }
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(spec, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${spec.name || 'worldcraft-city'}-${spec.seed}.worldspec.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 3000);
    showToast(`已导出 WorldSpec JSON（种子 #${spec.seed}）`, 'success');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    importSpecJson(text);
  };

  const counts = scene.metrics.counts;
  const validation = scene.validation;
  const validationTooltip =
    validation.issues.length > 0
      ? validation.issues
          .slice(0, 6)
          .map((i) => `[${i.severity.toUpperCase()}] ${i.code}: ${i.message}`)
          .join('\n')
      : '全部几何、道路、地块与高程校验通过';

  return (
    <header className="topbar">
      {/* Left: Brand + Editable City Name + Preset + Seed */}
      <div className="topbar-group">
        <div className="brand-badge" title="WorldCraft Next 2.5D 对话式造城工作台">
          <Box size={16} strokeWidth={2.2} />
          <span className="brand-wordmark">WorldCraft</span>
        </div>

        <input
          className="city-title-input"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              commitTitle();
              e.currentTarget.blur();
            }
          }}
          aria-label="城市名称"
          title={titleDraft ? `${titleDraft}（点击修改城市名称）` : '点击修改城市名称'}
          maxLength={40}
        />

        <select
          className="preset-select"
          value={activePresetId}
          onChange={(e) => {
            const val = e.target.value;
            if (val !== 'custom') {
              selectPreset(val as WorldPresetId);
            }
          }}
          aria-label="城市预设"
          title="切换内置城市预设"
        >
          {WORLD_PRESET_LIST.map(({ id, spec: preset }) => (
            <option key={id} value={id}>
              {preset.name}
            </option>
          ))}
          {activePresetId === 'custom' && <option value="custom">自定义迭代</option>}
        </select>

        <button
          type="button"
          className="hud-btn"
          onClick={rerollSeed}
          title={`当前随机种子 #${spec.seed}，点击重骰同规划新变化`}
        >
          <Dices size={14} />
          <span className="mono-num">#{spec.seed}</span>
        </button>
      </div>

      {/* Center: Atmosphere Pills + Undo/Redo + Camera Reset */}
      <div className="topbar-group">
        <div className="atm-segmented" role="group" aria-label="氛围光照">
          {ATMOSPHERES.map(({ id, label, icon: Icon }) => {
            const active = spec.atmosphere === id;
            return (
              <button
                key={id}
                type="button"
                className={`atm-pill ${active ? 'is-active' : ''}`}
                onClick={() => setAtmosphere(id)}
                title={ATMOSPHERE_LABELS[id]}
              >
                <Icon size={13} />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        <div className="atm-segmented" role="group" aria-label="画质模式">
          <button
            type="button"
            className={`atm-pill ${renderQuality === 'cinematic' ? 'is-active' : ''}`}
            onClick={() => setRenderQuality('cinematic')}
            title="影视级画质：实时平面水面反射 + GTAO 环境光遮蔽 + 泛光 + PBR 法线/AO"
          >
            <Sparkles size={12} />
            <span>影视</span>
          </button>
          <button
            type="button"
            className={`atm-pill ${renderQuality === 'standard' ? 'is-active' : ''}`}
            onClick={() => setRenderQuality('standard')}
            title="标准流畅模式：PBR 材质 + 软阴影（关闭平面反射与 GTAO 后处理）"
          >
            <span>标准</span>
          </button>
        </div>

        <div className="icon-btn-pair">
          <button
            type="button"
            className="hud-icon-btn"
            onClick={undo}
            disabled={!canUndo}
            title="撤销 (Ctrl+Z)"
            aria-label="撤销"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={redo}
            disabled={!canRedo}
            title="重做 (Ctrl+Shift+Z)"
            aria-label="重做"
          >
            <Redo2 size={14} />
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={onResetCamera}
            title="重置 3D 观察视角"
            aria-label="重置视角"
          >
            <Compass size={14} />
          </button>
        </div>
      </div>

      {/* Right: Telemetry + JSON I/O + Primary One-Click GLB Export */}
      <div className="topbar-group">
        <div
          className="telemetry-pill"
          title={`编译耗时 ${Math.round(scene.metrics.totalMs)}ms\n${validationTooltip}`}
        >
          <span className="tele-item">
            <b>{counts.roadEdges}</b>路
          </span>
          <span className="tele-item">
            <b>{counts.blocks}</b>区
          </span>
          <span className="tele-item">
            <b>{counts.buildings}</b>栋
          </span>
          <span
            className={`tele-status ${validation.ok ? 'is-ok' : 'is-warn'}`}
          >
            {validation.ok ? (
              <>
                <CheckCircle2 size={12} />
                <span>PASS</span>
              </>
            ) : (
              <>
                <AlertTriangle size={12} />
                <span>
                  {validation.errorCount > 0
                    ? `${validation.errorCount}E`
                    : `${validation.warningCount}W`}
                </span>
              </>
            )}
          </span>
        </div>

        <div className="icon-btn-pair">
          <button
            type="button"
            className="hud-icon-btn"
            onClick={handleExportJson}
            title="导出 WorldSpec JSON"
            aria-label="导出 JSON"
          >
            <FileJson size={14} />
          </button>
          <button
            type="button"
            className="hud-icon-btn"
            onClick={() => fileInputRef.current?.click()}
            title="导入 WorldSpec JSON"
            aria-label="导入 JSON"
          >
            <Upload size={14} />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleImportFile}
            style={{ display: 'none' }}
          />
        </div>

        <button
          type="button"
          className="glb-export-btn"
          onClick={onExportGlb}
          disabled={isExportingGlb}
          title="将当前完整 3D 城市（地形、河流、桥梁、建筑、街景）一键导出为标准 .glb 模型"
        >
          {isExportingGlb ? (
            <Loader2 size={15} className="spin" />
          ) : (
            <Download size={15} />
          )}
          <span>{isExportingGlb ? '正在打包 GLB...' : '一键导出 GLB'}</span>
        </button>
      </div>
    </header>
  );
}
