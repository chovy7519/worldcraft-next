/**
 * WorldCraft Next — Viewport-First 2.5D Conversational City Studio Root Application (V3).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { CityViewport, type CityViewportHandle } from './render/CityViewport';
import { useStudioStore } from './state/store';
import { TopBar } from './ui/TopBar';
import { ChatDrawer } from './ui/ChatDrawer';
import { SelectionInspector } from './ui/SelectionInspector';
import { CameraPresetBar } from './ui/CameraPresetBar';

function formatByteSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function App() {
  const spec = useStudioStore((s) => s.spec);
  const scene = useStudioStore((s) => s.scene);
  const renderQuality = useStudioStore((s) => s.renderQuality);
  const selection = useStudioStore((s) => s.selection);
  const activeCameraId = useStudioStore((s) => s.activeCameraId);
  const cameraFlyNonce = useStudioStore((s) => s.cameraFlyNonce);
  const toast = useStudioStore((s) => s.toast);

  const setSelection = useStudioStore((s) => s.setSelection);
  const selectCameraPreset = useStudioStore((s) => s.selectCameraPreset);
  const setIsExportingGlb = useStudioStore((s) => s.setIsExportingGlb);
  const showToast = useStudioStore((s) => s.showToast);
  const clearToast = useStudioStore((s) => s.clearToast);
  const undo = useStudioStore((s) => s.undo);
  const redo = useStudioStore((s) => s.redo);
  const requestChatFocus = useStudioStore((s) => s.requestChatFocus);

  const viewportRef = useRef<CityViewportHandle>(null);
  const [drawerCollapsed, setDrawerCollapsed] = useState(false);

  // Auto-dismiss transient toasts after 4.2s
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => {
      clearToast();
    }, 4200);
    return () => window.clearTimeout(timer);
  }, [toast, clearToast]);

  // Global Undo / Redo keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  const handleExportGlb = useCallback(async () => {
    if (!viewportRef.current) return;
    setIsExportingGlb(true);
    try {
      const baseName = `${spec.name || 'worldcraft-city'}-${spec.seed}.glb`;
      const result = await viewportRef.current.exportGlb(baseName);
      showToast(
        `已导出 ${result.filename}（${formatByteSize(result.bytes)} · ${result.meshes} 个网格对象）`,
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      showToast(`GLB 导出失败：${msg}`, 'error');
    } finally {
      setIsExportingGlb(false);
    }
  }, [spec.name, spec.seed, setIsExportingGlb, showToast]);

  const handleResetCamera = useCallback(() => {
    selectCameraPreset('overview');
  }, [selectCameraPreset]);

  const handleFocusChatForRegion = useCallback(() => {
    setDrawerCollapsed(false);
    requestChatFocus('把这个区域改成');
  }, [requestChatFocus]);

  return (
    <div className={`studio-shell ${drawerCollapsed ? 'is-drawer-collapsed' : ''}`}>
      <main className="viewport-stage">
        <CityViewport
          ref={viewportRef}
          scene={scene}
          atmosphere={spec.atmosphere}
          renderQuality={renderQuality}
          selection={selection}
          activeCameraId={activeCameraId}
          cameraFlyNonce={cameraFlyNonce}
          onSelect={setSelection}
        />

        <TopBar
          onExportGlb={handleExportGlb}
          onResetCamera={handleResetCamera}
        />

        <SelectionInspector onFocusChatForRegion={handleFocusChatForRegion} />

        {/* Subtle Viewport Interaction Hint */}
        {!selection && (
          <div className="viewport-hint-pill">
            左键拖拽旋转 · 右键平移 · 滚轮缩放 · 点击建筑检视
          </div>
        )}

        {/* Floating Bottom-Right 1-Click Inspection Camera Presets */}
        <CameraPresetBar />

        {/* Toast Notification */}
        {toast && (
          <div className={`studio-toast tone-${toast.tone}`} role="status">
            <span>{toast.message}</span>
          </div>
        )}
      </main>

      <ChatDrawer
        isCollapsed={drawerCollapsed}
        onToggleCollapse={() => setDrawerCollapsed((v) => !v)}
      />
    </div>
  );
}

export default App;
