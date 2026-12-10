import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useThemeStore from '@store/useThemeStore';
import useExtensionStore from '@store/useExtensionStore';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions from '@store/usePluginContributions';
import usePluginPanelStore, {
  PANEL_DEFAULT_WIDTH,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
} from '@store/usePluginPanelStore';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import { sendToPlugin } from '@utils/pluginBus';
import { registerPanelView } from '@utils/pluginPanelBus';
import { buildPluginViewDocument } from '@utils/pluginViewFrame';
import { publicPluginConfiguration } from '../../../../shared/plugin-api.mjs';
import { sha256 } from '../../../../shared/plugin-package.mjs';
import './plugin-panel.scss';

const clamp = (value) => Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.round(value)));

function PanelFrame({ panel }) {
  const frameRef = useRef(null);
  const readyRef = useRef(false);

  const theme = useThemeStore((state) => state.theme);
  const entry = useExtensionStore((state) =>
    state.installed.find((item) => item.package.id === panel.pluginId),
  );
  const config = useMemo(
    () => (entry ? publicPluginConfiguration(entry.package, entry.settings) : {}),
    [entry],
  );
  const activeTabId = useEditorStore((state) => state.activeTabId);
  const activeTab = useEditorStore((state) => state.tabs.find((tab) => tab.id === state.activeTabId) || null);
  const content = useEditorBufferContent(activeTabId, activeTab?.content || '', 150);

  const latestRef = useRef({ activeTab, content, theme, config });
  latestRef.current = { activeTab, content, theme, config };

  const srcDoc = useMemo(
    () => buildPluginViewDocument(panel.html, theme),
    // Rebuild the iframe document only when the registered template changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [panel.html, panel.id, panel.pluginId],
  );

  useEffect(() => {
    readyRef.current = false;
    const unregister = registerPanelView({
      pluginId: panel.pluginId,
      panelId: panel.id,
      postMessage: (payload) => {
        if (!readyRef.current) return;
        frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-message', payload }, '*');
      },
    });
    const onMessage = async (event) => {
      const win = frameRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      if (event.data?.type === 'mokidown:view-ready') {
        readyRef.current = true;
        const snapshot = latestRef.current;
        const tab = snapshot.activeTab;
        const document = tab
          ? {
              id: tab.id,
              path: tab.path || null,
              name: tab.name,
              content: snapshot.content,
              checksum: await sha256(snapshot.content),
            }
          : null;
        if (frameRef.current?.contentWindow !== win) return;
        win.postMessage(
          { type: 'mokidown:view-init', document, theme: snapshot.theme, config: snapshot.config },
          '*',
        );
        return;
      }
      if (event.data?.type === 'mokidown:view-message') {
        sendToPlugin(panel.pluginId, {
          type: 'event',
          name: 'panelMessage',
          payload: { panelId: panel.id, payload: event.data.payload },
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      readyRef.current = false;
      unregister();
      window.removeEventListener('message', onMessage);
    };
  }, [panel.id, panel.pluginId]);

  useEffect(() => {
    if (!readyRef.current) return undefined;
    let cancelled = false;
    void (async () => {
      const tab = activeTab;
      const checksum = tab ? await sha256(content) : '';
      if (cancelled || !readyRef.current) return;
      frameRef.current?.contentWindow?.postMessage(
        {
          type: 'mokidown:view-document',
          document: tab
            ? { id: tab.id, path: tab.path || null, name: tab.name, content, checksum }
            : null,
        },
        '*',
      );
    })();
    return () => { cancelled = true; };
  }, [activeTab, content]);

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-theme', theme }, '*');
  }, [theme]);

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-config', config }, '*');
  }, [config]);

  return (
    <iframe
      ref={frameRef}
      className="plugin-panel__frame"
      title={panel.title || panel.id}
      sandbox="allow-scripts"
      srcDoc={srcDoc}
    />
  );
}

/**
 * Host-rendered right sidebar for plugin panels (`ui.panels`). Each panel is a
 * sandboxed HTML view; the host only owns the chrome (tabs, resize, close).
 */
export default function PluginPanelHost() {
  const { t } = useTranslation();
  const panels = usePluginContributions((state) => state.panels);
  const open = usePluginPanelStore((state) => state.open);
  const width = usePluginPanelStore((state) => state.width);
  const selectedKey = usePluginPanelStore((state) => state.selectedKey);
  const setOpen = usePluginPanelStore((state) => state.setOpen);
  const setWidth = usePluginPanelStore((state) => state.setWidth);
  const select = usePluginPanelStore((state) => state.select);
  const [dragWidth, setDragWidth] = useState(null);

  const active = panels.find((panel) => `${panel.pluginId}:${panel.id}` === selectedKey) || panels[0] || null;
  if (!open || !active) return null;

  const handleResizeStart = (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    // 面板内容是跨进程的沙箱 iframe：把监听挂在 window 上时，指针一旦
    // 进入 iframe 就收不到 move/up，拖拽会卡在半路。用 pointer capture
    // 把后续事件固定到 resizer 上。
    const target = event.currentTarget;
    const startX = event.clientX;
    const startWidth = width;
    let lastX = startX;
    target.setPointerCapture?.(event.pointerId);
    const move = (moveEvent) => {
      lastX = moveEvent.clientX;
      setDragWidth(clamp(startWidth + startX - moveEvent.clientX));
    };
    const finish = (endEvent) => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', finish);
      target.removeEventListener('pointercancel', finish);
      if (target.hasPointerCapture?.(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
      }
      // pointercancel 的坐标不可靠，沿用最后一次 move 的位置。
      const endX = endEvent.type === 'pointercancel' ? lastX : endEvent.clientX;
      setWidth(clamp(startWidth + startX - endX));
      setDragWidth(null);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', finish);
    target.addEventListener('pointercancel', finish);
  };

  return (
    <aside
      className={`plugin-panel${dragWidth === null ? '' : ' is-resizing'}`}
      style={{ width: dragWidth ?? width }}
      aria-label={active.title || active.id}
    >
      <div
        className="plugin-panel__resizer"
        role="separator"
        aria-orientation="vertical"
        onPointerDown={handleResizeStart}
        onDoubleClick={() => setWidth(PANEL_DEFAULT_WIDTH)}
      />
      <header className="plugin-panel__bar">
        {panels.length > 1 ? (
          <div className="plugin-panel__tabs">
            {panels.map((panel) => (
              <button
                key={`${panel.pluginId}:${panel.id}`}
                type="button"
                className={`plugin-panel__tab${
                  panel.pluginId === active.pluginId && panel.id === active.id ? ' is-active' : ''
                }`}
                onClick={() => select(`${panel.pluginId}:${panel.id}`)}
              >
                {panel.title}
              </button>
            ))}
          </div>
        ) : (
          <span className="plugin-panel__title">{active.title}</span>
        )}
        <button
          className="plugin-panel__close"
          type="button"
          aria-label={t('pluginPanel.close')}
          onClick={() => setOpen(false)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
        </button>
      </header>
      <PanelFrame key={`${active.pluginId}:${active.id}`} panel={active} />
    </aside>
  );
}
