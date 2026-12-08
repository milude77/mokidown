import { useCallback, useEffect, useMemo, useRef } from 'react';
import useThemeStore from '@store/useThemeStore';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import usePreviewFrame from '@hooks/usePreviewFrame';
import { sendToPlugin } from '@utils/pluginBus';
import { registerCustomEditorView } from '@utils/pluginCustomEditorBus';
import { buildPluginViewDocument } from '@utils/pluginViewFrame';
import { publicPluginConfiguration } from '../../../shared/plugin-api.mjs';
import { sha256 } from '../../../shared/plugin-package.mjs';
import ScrollEdgeShadows from './ScrollEdgeShadows';
import PluginUiBlocks from './PluginUiBlocks';
import './plugin-custom-editor.scss';

function NativeUiCustomEditor({ tab, customEditor, className = '', onReady, previewBoundsRef }) {
  const rootRef = useRef(null);
  const viewModel = usePluginContributions(
    (state) => state.customEditorModels[`${customEditor.pluginId}:${customEditor.id}:${tab.id}`] || null,
  );
  const content = useEditorBufferContent(tab.id, tab.content || '', 100);
  const { wallpaperProps } = usePreviewFrame(useRef(null), { transparent: true });

  useEffect(() => {
    onReady?.();
  }, [onReady, tab.id]);

  useEffect(() => {
    sendToPlugin(customEditor.pluginId, {
      type: 'event',
      name: 'customEditorMessage',
      payload: {
        viewId: customEditor.id,
        documentId: tab.id,
        payload: { type: 'viewReady', documentId: tab.id, content },
      },
    });
  }, [content, customEditor.id, customEditor.pluginId, tab.id]);

  const handleAction = useCallback(
    (action) => {
      sendToPlugin(customEditor.pluginId, {
        type: 'event',
        name: 'customEditorMessage',
        payload: {
          viewId: customEditor.id,
          documentId: tab.id,
          payload: action,
        },
      });
    },
    [customEditor.id, customEditor.pluginId, tab.id],
  );

  return (
    <section
      ref={rootRef}
      className={`plugin-custom-editor preview-wallpaper editor-scroll-frame ${className}`}
      aria-label={customEditor.title || tab.name}
      {...wallpaperProps}
    >
      <PluginUiBlocks
        viewModel={viewModel}
        documentPath={tab.path}
        onAction={handleAction}
        previewBoundsRef={previewBoundsRef || rootRef}
      />
      <ScrollEdgeShadows selector=".plugin-ui-view" />
    </section>
  );
}

function HtmlFrameCustomEditor({ tab, customEditor, className = '', onReady }) {
  const frameRef = useRef(null);
  const readyRef = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const theme = useThemeStore((state) => state.theme);
  const entry = useExtensionStore((state) =>
    state.installed.find((item) => item.package.id === customEditor.pluginId),
  );
  const config = useMemo(
    () => (entry ? publicPluginConfiguration(entry.package, entry.settings) : {}),
    [entry],
  );
  const content = useEditorBufferContent(tab.id, tab.content || '', 100);
  const latestRef = useRef({ tab, content, theme, config });
  latestRef.current = { tab, content, theme, config };

  const { syncFrameTheme, wallpaperProps } = usePreviewFrame(frameRef, { transparent: true });
  const srcDoc = useMemo(
    () => buildPluginViewDocument(customEditor.html, theme),
    // Rebuild iframe document only when the registered HTML template changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customEditor.html, customEditor.id, customEditor.pluginId],
  );

  useEffect(() => {
    readyRef.current = false;
    const unregister = registerCustomEditorView({
      pluginId: customEditor.pluginId,
      viewId: customEditor.id,
      documentId: tab.id,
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
        const checksum = await sha256(snapshot.content);
        if (frameRef.current?.contentWindow !== win) return;
        win.postMessage(
          {
            type: 'mokidown:view-init',
            document: {
              id: snapshot.tab.id,
              path: snapshot.tab.path || null,
              name: snapshot.tab.name,
              content: snapshot.content,
              checksum,
            },
            theme: snapshot.theme,
            config: snapshot.config,
          },
          '*',
        );
        syncFrameTheme();
        onReadyRef.current?.();
        return;
      }
      if (event.data?.type === 'mokidown:view-message') {
        sendToPlugin(customEditor.pluginId, {
          type: 'event',
          name: 'customEditorMessage',
          payload: {
            viewId: customEditor.id,
            documentId: tab.id,
            payload: event.data.payload,
          },
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      readyRef.current = false;
      unregister();
      window.removeEventListener('message', onMessage);
    };
  }, [customEditor.id, customEditor.pluginId, syncFrameTheme, tab.id]);

  useEffect(() => {
    if (!readyRef.current) return;
    let cancelled = false;
    void sha256(content).then((checksum) => {
      if (cancelled || !readyRef.current) return;
      frameRef.current?.contentWindow?.postMessage(
        {
          type: 'mokidown:view-document',
          document: {
            id: tab.id,
            path: tab.path || null,
            name: tab.name,
            content,
            checksum,
          },
        },
        '*',
      );
    });
    return () => { cancelled = true; };
  }, [content, tab.id, tab.name, tab.path]);

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-theme', theme }, '*');
    syncFrameTheme();
  }, [syncFrameTheme, theme]);

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-config', config }, '*');
  }, [config]);

  return (
    <section
      className={`plugin-custom-editor preview-wallpaper ${className}`}
      aria-label={customEditor.title || tab.name}
      {...wallpaperProps}
    >
      <iframe
        ref={frameRef}
        className="plugin-custom-editor__frame"
        title={customEditor.title || tab.name}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
      />
    </section>
  );
}

export default function PluginCustomEditorView(props) {
  if (props.customEditor?.kind === 'ui') {
    return <NativeUiCustomEditor {...props} />;
  }
  return <HtmlFrameCustomEditor {...props} />;
}
