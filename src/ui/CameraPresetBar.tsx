/**
 * Floating Bottom-Right 1-Click Inspection Camera Preset Bar (V3).
 *
 * Keeps TopBar strictly 1 unclipped row at 1440x900 while giving instant fly-to access
 * to every `SceneCameraPreset` (`鸟瞰` / `路口近景` / `古建飞檐` / `海滨低空`).
 */
import { Camera } from 'lucide-react';
import type { SceneCameraPreset } from '../core/schema/scene';
import { useStudioStore } from '../state/store';

const DEFAULT_SHORT_CAMERA_LABELS: Record<SceneCameraPreset['id'], string> = {
  overview: '鸟瞰',
  intersection_closeup: '路口近景',
  ancient_eaves: '古建飞檐',
  waterfront_low: '滨水低空',
};

const CHICAGO_SHORT_CAMERA_LABELS: Record<SceneCameraPreset['id'], string> = {
  overview: '全景',
  intersection_closeup: '卢普高架',
  ancient_eaves: '格兰特喷泉',
  waterfront_low: '芝加哥河',
};

export function CameraPresetBar() {
  const presets = useStudioStore((s) => s.scene.cameraPresets);
  const isChicagoLoop = useStudioStore(
    (s) => s.spec.geography.cityLayoutMode === 'chicago_loop',
  );
  const activeCameraId = useStudioStore((s) => s.activeCameraId);
  const selectCameraPreset = useStudioStore((s) => s.selectCameraPreset);

  if (!presets || presets.length === 0) return null;

  const shortLabels = isChicagoLoop
    ? CHICAGO_SHORT_CAMERA_LABELS
    : DEFAULT_SHORT_CAMERA_LABELS;

  return (
    <nav className="camera-preset-bar" aria-label="快捷视角切换">
      <span className="camera-bar-icon" title="快捷机位视角">
        <Camera size={12} />
      </span>
      <div className="camera-preset-pills">
        {presets.map((preset) => {
          const active = activeCameraId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-camera-id={preset.id}
              className={`camera-preset-pill ${active ? 'is-active' : ''}`}
              onClick={() => selectCameraPreset(preset.id)}
              title={preset.label}
              aria-pressed={active}
            >
              {shortLabels[preset.id] ?? preset.label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
