import { afterEach, expect, it, vi } from 'vitest';
import { createExtensionBridge } from './extensionBridge';
import useExtensionStore from '@store/useExtensionStore';
const mocks = vi.hoisted(() => ({ invoke: vi.fn(), get: vi.fn(), set: vi.fn(), save: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.invoke }));
vi.mock('@tauri-apps/plugin-store', () => ({ load: async () => ({ get: mocks.get, set: mocks.set, save: mocks.save }) }));
vi.mock('@store/useEditorStore', () => ({ default: { getState: () => ({ tabs: [] }), subscribe: () => () => {} } }));
vi.mock('@store/useFileStore', () => ({ default: { getState: () => ({ currentDir: '/workspace' }) } }));
vi.mock('@utils/editorBuffer', () => ({ getBuffer: vi.fn() }));
vi.mock('./localFileGuard', () => ({ withFileOperation: (_path, action) => action() }));
afterEach(() => { vi.clearAllMocks(); useExtensionStore.setState({ installed: [] }); });
const entry = { package: { id: 'community.service', permissions: ['network', 'workspace.read'], fileExtensions: ['md'] }, settings: { endpoint: 'https://service.test/api', workspace: '/notes' } };
function bridge(target = entry) { const port = { start: vi.fn(), close: vi.fn(), postMessage: vi.fn() }; const { dispose: stop } = createExtensionBridge(target, port); return { port, stop }; }
it('rejects API and file paths that escape configured resources', async () => {
  const { port, stop } = bridge();
  port.onmessage({ data: { id: 1, method: 'net.request', args: { path: '/../private' } } });
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 1, error: expect.any(String) })));
  port.onmessage({ data: { id: 2, method: 'fs.read', args: { path: '../secret.md' } } });
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 2, error: expect.any(String) })));
  expect(mocks.invoke).not.toHaveBeenCalled(); stop();
});
it('drops late replies and cancels pending requests after disposal', async () => {
  let finish; mocks.invoke.mockImplementation((_command) => new Promise((resolve) => { finish = resolve; }));
  const { port, stop } = bridge();
  port.onmessage({ data: { id: 1, method: 'net.request', args: { path: '/items' } } });
  await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
  const reply = finish; stop(); reply({ status: 200, body: '{}' });
  await Promise.resolve(); await Promise.resolve();
  expect(port.close).toHaveBeenCalledTimes(1);
  expect(port.postMessage).not.toHaveBeenCalled();
  expect(mocks.invoke).toHaveBeenCalledWith('extension_cancel_request', expect.any(Object));
});
it('follows the open folder and forwards search/depth without a configured workspace', async () => {
  mocks.invoke.mockResolvedValue([]);
  const unconfigured = { ...entry, settings: { endpoint: 'https://service.test/api' } };
  const { port, stop } = bridge(unconfigured);
  port.onmessage({ data: { id: 1, method: 'fs.search', args: { query: 'needle', path: '' } } });
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ id: 1, value: [] }));
  expect(mocks.invoke).toHaveBeenCalledWith('extension_workspace', expect.objectContaining({
    root: '/workspace', action: 'search', query: 'needle', extensions: ['md'],
  }));
  port.onmessage({ data: { id: 2, method: 'fs.list', args: { path: '', depth: 3 } } });
  await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ id: 2, value: [] }));
  expect(mocks.invoke).toHaveBeenCalledWith('extension_workspace', expect.objectContaining({
    root: '/workspace', action: 'list', depth: 3,
  }));
  stop();
});
it('enforces host grants on top of declared permissions', async () => {
  const pkg = entry.package;
  useExtensionStore.setState({ installed: [{ package: pkg, settings: entry.settings, granted: ['network'] }] });
  const revoked = bridge();
  revoked.port.onmessage({ data: { id: 1, method: 'fs.read', args: { path: 'a.md' } } });
  await vi.waitFor(() => expect(revoked.port.postMessage).toHaveBeenCalledWith(expect.objectContaining({ id: 1, error: expect.stringContaining('PERMISSION_DENIED: workspace.read') })));
  expect(mocks.invoke).not.toHaveBeenCalled();
  revoked.stop();
  // Legacy entries without a granted list stay fully authorized.
  useExtensionStore.setState({ installed: [{ package: pkg, settings: entry.settings }] });
  mocks.invoke.mockResolvedValue({ content: 'ok', checksum: 'sum' });
  const legacy = bridge();
  legacy.port.onmessage({ data: { id: 2, method: 'fs.read', args: { path: 'a.md' } } });
  await vi.waitFor(() => expect(legacy.port.postMessage).toHaveBeenCalledWith({ id: 2, value: { content: 'ok', checksum: 'sum' } }));
  legacy.stop();
});
