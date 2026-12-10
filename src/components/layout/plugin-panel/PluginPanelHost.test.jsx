import * as React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import usePluginContributions from '@store/usePluginContributions';
import usePluginPanelStore, { PANEL_DEFAULT_WIDTH, PANEL_MIN_WIDTH } from '@store/usePluginPanelStore';
import PluginPanelHost from './PluginPanelHost';

globalThis.React = React;

vi.mock('react-i18next', async (importOriginal) => ({ ...(await importOriginal()), useTranslation: () => ({ t: (key) => key }) }));

// jsdom 没有 PointerEvent：用 MouseEvent 携带坐标，再手动补 pointerId。
const pointer = (type, { x, pointerId = 7 }) => {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, button: 0 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return event;
};

const PANEL = { pluginId: 'community.test', id: 'main', title: 'Test panel', html: '<p>panel</p>' };

let aside;
let resizer;
let capture;
let release;

const widthPx = () => parseInt(aside.style.width, 10);

beforeEach(() => {
  usePluginContributions.setState({ panels: [PANEL] });
  usePluginPanelStore.setState({ open: true, width: 400, selectedKey: null });
  const { container } = render(<PluginPanelHost />);
  aside = container.querySelector('.plugin-panel');
  resizer = container.querySelector('.plugin-panel__resizer');
  capture = vi.fn();
  release = vi.fn();
  Object.assign(resizer, {
    setPointerCapture: capture,
    releasePointerCapture: release,
    hasPointerCapture: () => true,
  });
});

afterEach(() => {
  cleanup();
  usePluginContributions.setState({ panels: [] });
});

it('keeps dragging through pointer capture instead of window listeners', () => {
  expect(widthPx()).toBe(400);
  fireEvent(resizer, pointer('pointerdown', { x: 1000 }));
  expect(capture).toHaveBeenCalledWith(7);
  // 旧实现挂在 window 上：指针进入沙箱 iframe 后宿主收不到事件。
  fireEvent(window, pointer('pointermove', { x: 1100 }));
  expect(widthPx()).toBe(400);
  // 捕获后指针事件会重定向到 resizer。
  fireEvent(resizer, pointer('pointermove', { x: 900 }));
  expect(widthPx()).toBe(500);
  expect(aside.className).toContain('is-resizing');
  fireEvent(resizer, pointer('pointerup', { x: 880 }));
  expect(usePluginPanelStore.getState().width).toBe(520);
  expect(widthPx()).toBe(520);
  expect(aside.className).not.toContain('is-resizing');
  expect(release).toHaveBeenCalledWith(7);
  // 释放后监听已移除，悬停/移动不再拖动面板。
  fireEvent(resizer, pointer('pointermove', { x: 600 }));
  expect(widthPx()).toBe(520);
  expect(usePluginPanelStore.getState().width).toBe(520);
});

it('commits the last move position when the drag is cancelled', () => {
  fireEvent(resizer, pointer('pointerdown', { x: 1000 }));
  fireEvent(resizer, pointer('pointermove', { x: 950 }));
  fireEvent(resizer, pointer('pointercancel', { x: 0 }));
  expect(usePluginPanelStore.getState().width).toBe(450);
  expect(widthPx()).toBe(450);
  expect(aside.className).not.toContain('is-resizing');
});

it('clamps to the minimum width and resets to the default on double click', () => {
  fireEvent(resizer, pointer('pointerdown', { x: 1000 }));
  fireEvent(resizer, pointer('pointermove', { x: 2000 }));
  expect(widthPx()).toBe(PANEL_MIN_WIDTH);
  fireEvent(resizer, pointer('pointerup', { x: 2000 }));
  expect(usePluginPanelStore.getState().width).toBe(PANEL_MIN_WIDTH);
  fireEvent.doubleClick(resizer);
  expect(usePluginPanelStore.getState().width).toBe(PANEL_DEFAULT_WIDTH);
  expect(widthPx()).toBe(PANEL_DEFAULT_WIDTH);
});
