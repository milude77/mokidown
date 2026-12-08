import { definePlugin } from '@mokidown/sdk';
import { createAgent, legacyStatusIds, PANEL_ID } from './agent.mjs';
import { PANEL_HTML } from './panel.mjs';

definePlugin(async (sdk) => {
  const config = await sdk.configuration.get();
  const agent = createAgent(sdk, config);

  for (const id of legacyStatusIds()) await sdk.statusBar.remove(id);

  sdk.onDispose(await sdk.panels.register({ id: PANEL_ID, title: 'Moki Agent', html: PANEL_HTML }));
  sdk.onDispose(
    sdk.panels.onDidReceiveMessage((event) => {
      void agent.onPanelMessage(event);
    }),
  );

  const commands = [
    ['agent.polish', 'Moki：润色或改写选区', () => agent.polish()],
    ['agent.review', 'Moki：审阅当前文档', () => agent.review()],
    ['agent.summarize', 'Moki：总结文档或选区', () => agent.summarize()],
    ['agent.keep', 'Moki：保留审阅结果', (args) => agent.keep(args)],
    ['agent.revert', 'Moki：恢复原文', (args) => agent.revert(args)],
    ['agent.open', 'Moki：打开或关闭 Agent 面板', () => sdk.panels.toggle(PANEL_ID)],
  ];
  for (const [id, title, handler] of commands) {
    sdk.onDispose(await sdk.commands.register(id, title, handler));
  }
  sdk.onDispose(
    sdk.editor.onDidChangeDocuments(() => {
      void agent.syncStatus();
    }),
  );
  sdk.onDispose(sdk.configuration.onDidChange((next) => agent.applyConfig(next)));
  sdk.onDispose(() => agent.dispose());
  await agent.syncStatus();
});
