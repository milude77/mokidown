const views = new Set();

export function registerPanelView(entry) {
  views.add(entry);
  return () => views.delete(entry);
}

export function sendToPanelViews(pluginId, panelId, payload) {
  let delivered = false;
  for (const view of views) {
    if (view.pluginId !== pluginId || (panelId && view.panelId !== panelId)) continue;
    view.postMessage(payload);
    delivered = true;
  }
  return delivered;
}
