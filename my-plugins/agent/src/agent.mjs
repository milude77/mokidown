/* global setTimeout, clearTimeout, URL */
import { chat, chatWithTools, friendlyError, inputLimit } from './llm.mjs';
import {
  parseReviewResult,
  parseRewriteResult,
  replaceAllEdit,
  resolveFindReplace,
} from './edits.mjs';
import { agentSystemPrompt, reviewPrompt, rewritePrompt, summaryPrompt } from './prompts.mjs';
import { createToolRunner, toolDefinitions } from './tools.mjs';

export const PANEL_ID = 'agent.chat';

const MAX_EDITS = 200;
const STATUS_ID = 'agent.status.agent';
const LEGACY_STATUS_IDS = [
  'agent.status.review',
  'agent.status.polish',
  'agent.status.summary',
  'agent.status.chat',
];

export function legacyStatusIds() {
  return [...LEGACY_STATUS_IDS];
}

export function createAgent(sdk, config) {
  let currentConfig = { ...config };

  const endpoint = () => String(currentConfig?.endpoint || '').trim();
  const model = () => String(currentConfig?.model || '').trim();
  const instructions = () => String(currentConfig?.instructions || '').trim();
  const allowEdits = () => currentConfig?.allowDocumentEdits === true;
  const allowClipboard = () => currentConfig?.allowClipboard === true;
  const allowWorkspaceWrites = () => currentConfig?.allowWorkspaceWrites === true;
  const tools = createToolRunner(sdk, {
    allowDocumentEdits: allowEdits,
    allowWorkspaceWrites,
  });

  let busy = false;
  let mood = 'info';
  let moodText = '';
  let moodTimer = null;

  const notify = (tone, message, duration = 4200) => {
    sdk.notifications.show(String(message).slice(0, 500), { tone, duration }).catch(() => {});
  };
  const setMood = (tone, text) => {
    mood = tone;
    moodText = String(text || '').slice(0, 120);
    void syncStatus();
    clearTimeout(moodTimer);
    moodTimer = setTimeout(() => {
      moodTimer = null;
      mood = 'info';
      moodText = '';
      void syncStatus();
    }, 6000);
  };
  const inform = (tone, text) => {
    notify(tone, text);
    setMood(tone, text);
  };
  const postPanel = (payload) => sdk.panels.postMessage(PANEL_ID, payload).catch(() => {});
  // Model deltas arrive per token; batch them so the panel keeps up.
  const createPanelStream = () => {
    let text = '';
    let timer = null;
    const flush = () => {
      if (!text) return;
      const chunk = text;
      text = '';
      postPanel({ type: 'chat.delta', text: chunk });
    };
    return {
      push(chunk) {
        text += String(chunk || '');
        if (!timer) {
          timer = setTimeout(() => {
            timer = null;
            flush();
          }, 60);
        }
      },
      end() {
        clearTimeout(timer);
        timer = null;
        flush();
      },
    };
  };

  async function syncStatus() {
    try {
      await sdk.statusBar.set(STATUS_ID, {
        text: busy ? 'Moki…' : 'Moki Agent',
        title: moodText || `Moki Agent · ${model() || '未配置模型'}（点击打开/关闭面板）`,
        command: 'agent.open',
        tone: moodText ? mood : configured() ? 'info' : 'warning',
        busy,
      });
    } catch {
      // Status pills are best-effort; the plugin keeps working without them.
    }
  }

  const configured = () => Boolean(endpoint() && model());

  const run = async (task) => {
    if (!configured()) {
      notify('error', '请先在右侧 Moki Agent 面板或插件设置中填写 API 地址、密钥和模型名称');
      return;
    }
    if (busy) {
      notify('warning', 'Moki Agent 正在处理，请稍候');
      return;
    }
    busy = true;
    await syncStatus();
    try {
      await task();
    } catch (error) {
      inform('error', friendlyError(error));
    } finally {
      busy = false;
      await syncStatus();
    }
  };

  const activeDocument = async () => {
    const document = await sdk.editor.getActiveDocument();
    if (!document) throw new Error('NO_DOCUMENT');
    return document;
  };

  const activeSelection = async (document) => {
    try {
      const selection = await sdk.editor.getSelection(document.id);
      return selection?.text?.trim() ? selection : null;
    } catch {
      return null;
    }
  };

  const ensureInputSize = (text) => {
    if (text.length > inputLimit(config)) {
      throw new Error(`INPUT_TOO_LONG:${text.length}:${inputLimit(config)}`);
    }
  };

  const openReview = async (document, label) => {
    await sdk.editor.showDiff({
      ...(document.path ? { path: document.path } : {}),
      content: document.content,
      label,
      actions: [
        { id: 'keep', title: '保留修改', command: 'agent.keep' },
        { id: 'revert', title: '恢复原文', command: 'agent.revert' },
      ],
    });
  };

  const doPolish = async () => {
    if (!allowEdits()) throw new Error('EDIT_DISABLED');
    const document = await activeDocument();
    const selection = await activeSelection(document);
    if (selection && selection.checksum !== document.checksum) throw new Error('DOCUMENT_CHANGED');
    // Preview (WYSIWYG) mode cannot read a source selection; polish the whole
    // document instead so the diff-review flow still works there.
    const target = selection ? selection.text : document.content;
    if (!target.trim()) throw new Error('EMPTY_DOCUMENT');
    ensureInputSize(target);
    const reply = await chat(sdk, currentConfig, rewritePrompt({ text: target, instruction: instructions() }));
    const next = parseRewriteResult(reply);
    if (!next) throw new Error('EMPTY_RESPONSE');
    if (next === target) return { changed: false };
    await sdk.editor.applyEdits(document.id, document.checksum, [
      { from: selection ? selection.from : 0, to: selection ? selection.to : document.content.length, text: next },
    ]);
    await openReview(
      document,
      selection ? (instructions() ? 'AI 按指令改写' : 'AI 润色建议') : 'AI 润色全文',
    );
    return { changed: true };
  };

  const doReview = async () => {
    if (!allowEdits()) throw new Error('EDIT_DISABLED');
    const document = await activeDocument();
    const selection = await activeSelection(document);
    const text = selection ? selection.text : document.content;
    if (!text.trim()) throw new Error('EMPTY_DOCUMENT');
    ensureInputSize(text);
    if (selection && selection.checksum !== document.checksum) throw new Error('DOCUMENT_CHANGED');
    const reply = await chat(sdk, currentConfig, reviewPrompt({ text, instructions: instructions() }));
    const proposals = parseReviewResult(reply);
    const { edits, skipped } = resolveFindReplace(text, proposals, MAX_EDITS);
    if (!edits.length) return { applied: 0, skipped: skipped.length };
    const offset = selection ? selection.from : 0;
    await sdk.editor.applyEdits(
      document.id,
      document.checksum,
      edits.map((edit) => ({ from: edit.from + offset, to: edit.to + offset, text: edit.text })),
    );
    await openReview(document, selection ? 'AI 选区审阅' : 'AI 全文审阅');
    return { applied: edits.length, skipped: skipped.length };
  };

  const doSummarize = async (onDelta) => {
    const document = await activeDocument();
    const selection = await activeSelection(document);
    const text = selection ? selection.text : document.content;
    if (!text.trim()) throw new Error('EMPTY_DOCUMENT');
    ensureInputSize(text);
    const reply = await chat(sdk, currentConfig, summaryPrompt({ text }), { onDelta });
    const summary = reply
      .trim()
      .replace(/^```[a-zA-Z]*\n?/, '')
      .replace(/\n?```$/, '')
      .trim();
    if (!summary) throw new Error('EMPTY_RESPONSE');
    return { text: summary, scope: selection ? '选区' : '全文' };
  };

  const polish = () =>
    run(async () => {
      const result = await doPolish();
      inform(
        result.changed ? 'success' : 'info',
        result.changed ? '已生成改写，右侧对比可逐块审阅' : '模型没有产生修改',
      );
    });

  const review = () =>
    run(async () => {
      const result = await doReview();
      if (result.applied) {
        inform(
          'success',
          `已应用 ${result.applied} 处建议${result.skipped ? `，忽略 ${result.skipped} 处` : ''}，可在对比中审阅`,
        );
      } else {
        inform('info', result.skipped ? '模型建议与原文无法逐字匹配，已忽略' : '模型没有提出修改');
      }
    });

  const summarize = () =>
    run(async () => {
      const { text, scope } = await doSummarize();
      if (allowClipboard()) {
        await sdk.clipboard.writeText(text);
        inform('success', `总结已复制到剪贴板（${scope}）`);
        return;
      }
      notify('info', `总结（${scope}，未启用剪贴板）：${text.slice(0, 400)}`, 8000);
      setMood('info', '总结已生成（剪贴板未启用）');
    });

  const keep = async (args) => {
    const document = args?.document;
    if (!document) throw new Error('INVALID_ACTION');
    const draft = typeof args.draftContent === 'string' ? args.draftContent : document.content;
    if (draft !== document.content) {
      await sdk.editor.applyEdits(document.id, document.checksum, [replaceAllEdit(document.content, draft)]);
      notify('info', '已按审阅稿更新文档，记得保存');
    } else {
      notify('success', '已保留修改');
    }
    return { complete: true };
  };

  const revert = async (args) => {
    const document = args?.document;
    if (!document || typeof args.referenceContent !== 'string') throw new Error('INVALID_ACTION');
    if (args.referenceContent === document.content) {
      notify('info', '文档已经是原文');
      return { complete: true };
    }
    await sdk.editor.applyEdits(document.id, document.checksum, [
      replaceAllEdit(document.content, args.referenceContent),
    ]);
    notify('info', '已恢复原文，记得保存');
    return { complete: true };
  };

  const STEP_LABELS = {
    list_files: '列目录',
    read_file: '读取文件',
    search_files: '搜索',
    read_document: '读取文档',
    edit_file: '修改',
    write_file: '写入文件',
  };

  // Tool results can be large; the panel only gets a human-sized summary while
  // the full payload goes back to the model inside chatWithTools.
  const toolStepSummary = (name, result) => {
    if (!result || typeof result !== 'object') return '';
    if (result.error) return '';
    if (name === 'list_files') return `${Array.isArray(result.entries) ? result.entries.length : 0} 个条目`;
    if (name === 'read_file') return `${String(result.content || '').length} 字符`;
    if (name === 'search_files') return `${Array.isArray(result.matches) ? result.matches.length : 0} 处命中`;
    if (name === 'read_document')
      return result.document ? `${result.document.name} · ${String(result.document.content || '').length} 字符` : '没有活动文档';
    if (name === 'edit_file')
      return `${result.mode === 'file' ? '已写回文件' : '已应用到编辑器'} · ${result.applied || 0} 处${result.skipped ? `，忽略 ${result.skipped} 处` : ''}`;
    if (name === 'write_file')
      return `${result.mode === 'editor' ? '已应用到编辑器' : result.created ? '已创建文件' : '已写回文件'} · ${result.length || 0} 字符`;
    return '';
  };

  const handleChatSend = async (payload) => {
    const text = String(payload?.text || '').trim();
    if (!text) return;
    if (busy) throw new Error('BUSY');
    if (!endpoint()) throw new Error('MISSING_ENDPOINT');
    if (!model()) throw new Error('MISSING_MODEL');
    busy = true;
    await syncStatus();
    try {
      let document = null;
      if (payload.includeDocument) {
        document = await sdk.editor.getActiveDocument().catch(() => null);
        if (document) ensureInputSize(document.content);
      }
      const history = Array.isArray(payload.history)
        ? payload.history
            .slice(-10)
            .filter(
              (message) =>
                (message?.role === 'user' || message?.role === 'assistant') &&
                typeof message.content === 'string',
            )
            .map((message) => ({ role: message.role, content: message.content.slice(0, 4000) }))
        : [];
      const messages = [
        {
          role: 'system',
          content: agentSystemPrompt({
            document: document?.content || '',
            documentName: document?.name || '',
            instructions: instructions(),
            workspaceWrites: allowWorkspaceWrites(),
          }),
        },
        ...history,
        { role: 'user', content: text },
      ];
      const stream = createPanelStream();
      try {
        const reply = await chatWithTools(sdk, currentConfig, messages, {
          tools: toolDefinitions(),
          execute: (name, args) => tools.execute(name, args),
          onDelta: (chunk) => stream.push(chunk),
          onTool: (step) => {
            // Text produced before a tool call is final; flush it so the step
            // card lands after it instead of inside the streaming bubble.
            if (step.phase === 'start') stream.end();
            postPanel({
              type: 'chat.step',
              phase: step.phase,
              id: step.id,
              name: step.name,
              label: STEP_LABELS[step.name] || step.name,
              arguments: step.phase === 'start' ? step.arguments : undefined,
              summary: step.phase === 'end' ? toolStepSummary(step.name, step.result) : undefined,
              error:
                step.phase === 'end' && step.result?.error
                  ? String(step.result.error).slice(0, 200)
                  : undefined,
              failed: step.failed === true,
            });
          },
        });
        postPanel({ type: 'chat.reply', text: reply.trim() });
      } finally {
        stream.end();
      }
    } finally {
      busy = false;
      await syncStatus();
    }
  };

  const handleChatAction = async (payload) => {
    const action = String(payload?.action || '');
    const tasks = {
      summarize: async () => {
        const stream = createPanelStream();
        let result;
        try {
          result = await doSummarize((chunk) => stream.push(chunk));
        } finally {
          stream.end();
        }
        const { text, scope } = result;
        if (allowClipboard()) await sdk.clipboard.writeText(text).catch(() => {});
        postPanel({ type: 'chat.reply', text: `${scope}总结\n\n${text}` });
      },
      review: async () => {
        const result = await doReview();
        if (result.applied) {
          postPanel({
            type: 'chat.notice',
            text: `已应用 ${result.applied} 处建议${result.skipped ? `，忽略 ${result.skipped} 处` : ''}，请在差异窗口中审阅。`,
          });
        } else {
          postPanel({
            type: 'chat.notice',
            text: result.skipped ? '模型建议与原文无法逐字匹配，已忽略。' : '模型没有提出修改。',
          });
        }
      },
      polish: async () => {
        const result = await doPolish();
        postPanel({
          type: 'chat.notice',
          text: result.changed ? '已生成改写，请在差异窗口中审阅。' : '模型没有产生修改。',
        });
      },
    };
    if (!tasks[action]) throw new Error('INVALID_ACTION');
    if (busy) throw new Error('BUSY');
    busy = true;
    await syncStatus();
    try {
      await tasks[action]();
    } finally {
      busy = false;
      await syncStatus();
    }
  };

  const CONFIG_LIMITS = { endpoint: 300, model: 120, instructions: 2000 };

  const sanitizeConfigPatch = (input) => {
    if (!input || typeof input !== 'object') throw new Error('INVALID_ACTION');
    const patch = {};
    if (typeof input.endpoint === 'string') {
      const value = input.endpoint.trim().replace(/\/+$/, '');
      if (value) {
        let url = null;
        try {
          url = new URL(value);
        } catch {
          url = null;
        }
        if (
          !url ||
          !['http:', 'https:'].includes(url.protocol) ||
          url.username ||
          url.password ||
          url.search ||
          url.hash
        ) {
          throw new Error('INVALID_ENDPOINT');
        }
      }
      if (value.length > CONFIG_LIMITS.endpoint) throw new Error('INVALID_ENDPOINT');
      patch.endpoint = value;
    }
    if (typeof input.model === 'string') patch.model = input.model.trim().slice(0, CONFIG_LIMITS.model);
    if (typeof input.instructions === 'string') {
      patch.instructions = input.instructions.trim().slice(0, CONFIG_LIMITS.instructions);
    }
    if (Number.isFinite(input.temperature)) patch.temperature = Math.min(2, Math.max(0, input.temperature));
    if (typeof input.allowDocumentEdits === 'boolean') patch.allowDocumentEdits = input.allowDocumentEdits;
    if (typeof input.allowWorkspaceWrites === 'boolean')
      patch.allowWorkspaceWrites = input.allowWorkspaceWrites;
    if (typeof input.allowClipboard === 'boolean') patch.allowClipboard = input.allowClipboard;
    return patch;
  };

  const handleConfigUpdate = async (payload) => {
    const patch = sanitizeConfigPatch(payload?.config);
    if (!Object.keys(patch).length) return;
    const next = await sdk.configuration.update(patch);
    if (next && typeof next === 'object') currentConfig = { ...currentConfig, ...next };
    postPanel({ type: 'chat.config', config: { ...currentConfig } });
    postPanel({ type: 'chat.notice', text: '配置已保存' });
    await syncStatus();
  };

  const applyConfig = (next) => {
    if (next && typeof next === 'object') currentConfig = { ...currentConfig, ...next };
    postPanel({ type: 'chat.config', config: { ...currentConfig } });
    void syncStatus();
  };

  const onPanelMessage = async (event) => {
    const payload = event?.payload;
    if (!payload || typeof payload !== 'object') return;
    if (payload.type !== 'chat.send' && payload.type !== 'chat.action' && payload.type !== 'chat.config.update') {
      return;
    }
    try {
      if (payload.type === 'chat.send') await handleChatSend(payload);
      else if (payload.type === 'chat.action') await handleChatAction(payload);
      else await handleConfigUpdate(payload);
    } catch (error) {
      postPanel({ type: 'chat.error', text: friendlyError(error) });
    } finally {
      postPanel({ type: 'chat.done' });
    }
  };

  return {
    polish,
    review,
    summarize,
    keep,
    revert,
    onPanelMessage,
    applyConfig,
    syncStatus,
    dispose: () => {
      clearTimeout(moodTimer);
      moodTimer = null;
    },
  };
}
