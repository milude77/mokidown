import { resolveFindReplace } from './edits.mjs';

const READ_LIMIT_CHARS = 60000;
const MAX_EDITS = 200;

const truncate = (text) =>
  text.length > READ_LIMIT_CHARS
    ? `${text.slice(0, READ_LIMIT_CHARS)}\n…（已截断，原文共 ${text.length} 字符）`
    : text;

export function toolDefinitions() {
  return [
    {
      type: 'function',
      function: {
        name: 'list_files',
        description: '列出工作区目录内容，返回相对路径与是否为目录。path 省略表示根目录；depth 1-4 控制递归深度（默认 2）。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            depth: { type: 'integer', minimum: 1, maximum: 4 },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_file',
        description: '读取工作区中的文本文件，返回相对路径、SHA-256 校验和与内容（超长会截断）。',
        parameters: {
          type: 'object',
          properties: { path: { type: 'string' } },
          required: ['path'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'search_files',
        description: '在工作区按文本查找（不区分大小写），返回命中的相对路径、行号与片段，最多 50 条。',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
            path: { type: 'string' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'read_document',
        description: '读取编辑器当前活动文档（含未保存正文与校验和），以及源码模式下的选区。无需参数。',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'edit_file',
        description: '用逐字查找替换修改文本。path 省略时修改当前活动文档，否则修改工作区文件（已打开则走编辑器，未打开则写磁盘）。find 必须在目标中恰好出现一次；修改立即生效，编辑区文档会弹出差异审阅。新建文件或整文件重写请用 write_file。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            edits: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  find: { type: 'string' },
                  replace: { type: 'string' },
                },
                required: ['find', 'replace'],
              },
            },
          },
          required: ['edits'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'write_file',
        description: '整文件写入完整内容，用于新建工作区文件、重写整个文件或填写空文件（content 可为空字符串）。path 省略时写入当前活动文档，否则写入工作区文件（已打开则走编辑器，未打开则写磁盘）；已有文件会校验修改权与最新内容。局部精确修改请用 edit_file。',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string' },
            content: { type: 'string' },
          },
          required: ['content'],
        },
      },
    },
  ];
}

function matchError(skipped) {
  const reasons = [...new Set(skipped.map((entry) => entry.reason))];
  return new Error(`NO_MATCH${reasons.length ? ` (${reasons.join('/')})` : ''}`);
}

export function createToolRunner(sdk, { allowDocumentEdits, allowWorkspaceWrites }) {
  const showDiff = (document, label) =>
    sdk.editor
      .showDiff({
        ...(document.path ? { path: document.path } : {}),
        content: document.content,
        label,
        actions: [
          { id: 'keep', title: '保留修改', command: 'agent.keep' },
          { id: 'revert', title: '恢复原文', command: 'agent.revert' },
        ],
      })
      .catch(() => {});

  const applyToDocument = async (document, proposals, label) => {
    const { edits, skipped } = resolveFindReplace(document.content, proposals, MAX_EDITS);
    if (!edits.length) throw matchError(skipped);
    await sdk.editor.applyEdits(document.id, document.checksum, edits);
    await showDiff(document, label);
    return { applied: edits.length, skipped: skipped.length };
  };

  const execute = async (name, args) => {
    if (name === 'list_files') {
      const depth = Number.isSafeInteger(args?.depth) ? args.depth : 2;
      const entries = await sdk.workspace.list(String(args?.path || ''), { depth });
      return { entries: entries.slice(0, 400) };
    }
    if (name === 'read_file') {
      const path = String(args?.path || '').trim();
      if (!path) throw new Error('PATH_REQUIRED');
      const file = await sdk.workspace.read(path);
      if (file?.content == null) throw new Error('FILE_NOT_FOUND');
      return { path, checksum: file.checksum, content: truncate(file.content) };
    }
    if (name === 'search_files') {
      const query = String(args?.query || '').trim();
      if (!query) throw new Error('QUERY_REQUIRED');
      const matches = await sdk.workspace.search(query, { path: String(args?.path || '') });
      return { matches };
    }
    if (name === 'read_document') {
      const document = await sdk.editor.getActiveDocument();
      if (!document) return { document: null };
      const selection = await sdk.editor.getSelection(document.id).catch(() => null);
      return {
        document: {
          id: document.id,
          path: document.path,
          name: document.name,
          checksum: document.checksum,
          content: truncate(document.content || ''),
        },
        selection: selection
          ? { from: selection.from, to: selection.to, text: String(selection.text || '').slice(0, 4000) }
          : null,
      };
    }
    if (name === 'edit_file') {
      const proposals = Array.isArray(args?.edits) ? args.edits : [];
      if (!proposals.length) throw new Error('EDITS_REQUIRED');
      const path = String(args?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const documents = await sdk.editor.listDocuments().catch(() => []);
      const open = path
        ? documents.find((entry) => String(entry.relativePath || '') === path)
        : documents.find((entry) => entry.active);
      if (open) {
        if (!allowDocumentEdits()) throw new Error('EDIT_DISABLED');
        const document = await sdk.editor.getDocument(open.id);
        if (!document) throw new Error('NO_DOCUMENT');
        const result = await applyToDocument(document, proposals, `AI 编辑 ${path || document.name}`);
        return { target: path || document.name, mode: 'editor', ...result };
      }
      if (!path) throw new Error('NO_DOCUMENT');
      if (!allowWorkspaceWrites()) throw new Error('WORKSPACE_WRITE_DISABLED');
      const file = await sdk.workspace.read(path);
      if (file?.content == null) throw new Error('FILE_NOT_FOUND');
      const { edits, skipped } = resolveFindReplace(file.content, proposals, MAX_EDITS);
      if (!edits.length) throw matchError(skipped);
      let next = file.content;
      for (const edit of [...edits].sort((a, b) => b.from - a.from)) {
        next = next.slice(0, edit.from) + edit.text + next.slice(edit.to);
      }
      await sdk.workspace.write(path, next, file.checksum);
      return { target: path, mode: 'file', applied: edits.length, skipped: skipped.length };
    }
    if (name === 'write_file') {
      if (typeof args?.content !== 'string') throw new Error('CONTENT_REQUIRED');
      const content = args.content;
      const path = String(args?.path || '').replace(/\\/g, '/').replace(/^\/+/, '');
      const documents = await sdk.editor.listDocuments().catch(() => []);
      const open = path
        ? documents.find((entry) => String(entry.relativePath || '') === path)
        : documents.find((entry) => entry.active);
      if (open) {
        if (!allowDocumentEdits()) throw new Error('EDIT_DISABLED');
        const document = await sdk.editor.getDocument(open.id);
        if (!document) throw new Error('NO_DOCUMENT');
        await sdk.editor.applyEdits(document.id, document.checksum, [
          { from: 0, to: document.content.length, text: content },
        ]);
        await showDiff(document, `AI 写入 ${path || document.name}`);
        return { target: path || document.name, mode: 'editor', length: content.length };
      }
      if (!path) throw new Error('NO_DOCUMENT');
      if (!allowWorkspaceWrites()) throw new Error('WORKSPACE_WRITE_DISABLED');
      const file = await sdk.workspace.read(path);
      const created = file?.content == null;
      await sdk.workspace.write(path, content, created ? null : file.checksum);
      return { target: path, mode: 'file', created, length: content.length };
    }
    throw new Error(`UNKNOWN_TOOL: ${name}`);
  };
  return { execute };
}
