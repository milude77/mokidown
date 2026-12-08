import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import WorkspaceLayout from './WorkspaceLayout';

globalThis.React = React;

afterEach(cleanup);

const layout = (extra = {}) => (
  <WorkspaceLayout
    viewport={{}}
    sidebar={<nav data-testid="sidebar" />}
    titleBar={<div data-testid="titlebar" />}
    tabBar={<div data-testid="tabbar" />}
    content={<main data-testid="content" />}
    auxiliary={<aside data-testid="auxiliary" />}
    consolePanel={<section data-testid="console" />}
    footer={<footer data-testid="footer" />}
    dragOverlay={null}
    {...extra}
  />
);

it('keeps the console panel inside the editor column and the auxiliary panel full height', () => {
  const { container } = render(layout());
  const bodyMain = container.querySelector('.app__body-main');
  expect(bodyMain.querySelector('[data-testid="content"]')).not.toBeNull();
  // 终端属于编辑列：挂在编辑区下方而不是横跨整行，否则打开终端会把右栏压矮。
  expect(bodyMain.querySelector('[data-testid="console"]')).not.toBeNull();
  // 右栏是 .app__body 的第二列，且不是终端的兄弟节点。
  expect(container.querySelector('.app__body > [data-testid="auxiliary"]')).not.toBeNull();
  expect(
    container.querySelector('[data-testid="console"]').contains(
      container.querySelector('[data-testid="auxiliary"]'),
    ),
  ).toBe(false);
  expect(container.querySelector('.app__main > [data-testid="footer"]')).not.toBeNull();
});

it('renders without an auxiliary panel', () => {
  const { container } = render(layout({ auxiliary: null, consolePanel: null }));
  const bodyMain = container.querySelector('.app__body-main');
  expect(bodyMain.querySelector('[data-testid="content"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="auxiliary"]')).toBeNull();
});
