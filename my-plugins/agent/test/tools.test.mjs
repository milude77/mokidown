import test from 'node:test';
import assert from 'node:assert/strict';
import { createToolRunner } from '../src/tools.mjs';

const fakeSdk = (overrides = {}) => ({
  editor: {
    listDocuments: async () => [],
    getDocument: async () => null,
    applyEdits: async () => {},
    showDiff: async () => {},
    getActiveDocument: async () => null,
    getSelection: async () => null,
    ...overrides.editor,
  },
  workspace: {
    read: async () => ({ content: '', checksum: 'sum' }),
    write: async () => {},
    list: async () => [],
    search: async () => [],
    ...overrides.workspace,
  },
});

const allow = () => true;
const deny = () => false;

test('edit_file rewrites an unopened workspace file with its checksum', async () => {
  const writes = [];
  const runner = createToolRunner(
    fakeSdk({
      workspace: {
        read: async () => ({ content: 'alpha\nbeta\ngamma', checksum: 'sum-1' }),
        write: async (...args) => writes.push(args),
      },
    }),
    { allowDocumentEdits: allow, allowWorkspaceWrites: allow },
  );
  const result = await runner.execute('edit_file', {
    path: 'notes/a.md',
    edits: [{ find: 'beta', replace: 'BETA' }],
  });
  assert.deepEqual(result, { target: 'notes/a.md', mode: 'file', applied: 1, skipped: 0 });
  assert.deepEqual(writes, [['notes/a.md', 'alpha\nBETA\ngamma', 'sum-1']]);
});

test('edit_file refuses disk writes when workspace writes are off', async () => {
  const runner = createToolRunner(fakeSdk(), {
    allowDocumentEdits: allow,
    allowWorkspaceWrites: deny,
  });
  await assert.rejects(
    runner.execute('edit_file', { path: 'a.md', edits: [{ find: 'x', replace: 'y' }] }),
    /WORKSPACE_WRITE_DISABLED/,
  );
});

test('edit_file applies to an open document through the editor and diff', async () => {
  const calls = [];
  const runner = createToolRunner(
    fakeSdk({
      editor: {
        listDocuments: async () => [{ id: 'doc-1', relativePath: 'guide.md', active: true }],
        getDocument: async () => ({
          id: 'doc-1',
          name: 'guide.md',
          path: 'D:/ws/guide.md',
          content: 'one two three',
          checksum: 'c1',
        }),
        applyEdits: async (...args) => calls.push(['apply', ...args]),
        showDiff: async (args) => calls.push(['diff', args]),
      },
    }),
    { allowDocumentEdits: allow, allowWorkspaceWrites: deny },
  );
  const result = await runner.execute('edit_file', {
    path: 'guide.md',
    edits: [{ find: 'two', replace: '2' }],
  });
  assert.deepEqual(result, { target: 'guide.md', mode: 'editor', applied: 1, skipped: 0 });
  assert.equal(calls[0][0], 'apply');
  assert.equal(calls[0][1], 'doc-1');
  assert.equal(calls[0][2], 'c1');
  assert.deepEqual(calls[0][3], [{ from: 4, to: 7, text: '2' }]);
  assert.equal(calls[1][0], 'diff');
  assert.equal(calls[1][1].label, 'AI 编辑 guide.md');
});

test('write_file creates a new workspace file with a null checksum', async () => {
  const writes = [];
  const runner = createToolRunner(
    fakeSdk({
      workspace: {
        read: async () => ({ content: null, checksum: null }),
        write: async (...args) => writes.push(args),
      },
    }),
    { allowDocumentEdits: allow, allowWorkspaceWrites: allow },
  );
  const result = await runner.execute('write_file', { path: 'notes/new.md', content: '# 新文件' });
  assert.deepEqual(result, { target: 'notes/new.md', mode: 'file', created: true, length: 5 });
  assert.deepEqual(writes, [['notes/new.md', '# 新文件', null]]);
});

test('write_file fills an empty workspace file with its checksum', async () => {
  const writes = [];
  const runner = createToolRunner(
    fakeSdk({
      workspace: {
        read: async () => ({ content: '', checksum: 'sum-empty' }),
        write: async (...args) => writes.push(args),
      },
    }),
    { allowDocumentEdits: allow, allowWorkspaceWrites: allow },
  );
  const result = await runner.execute('write_file', { path: 'notes/empty.md', content: 'hello' });
  assert.deepEqual(result, { target: 'notes/empty.md', mode: 'file', created: false, length: 5 });
  assert.deepEqual(writes, [['notes/empty.md', 'hello', 'sum-empty']]);
});

test('write_file refuses disk writes when workspace writes are off', async () => {
  const runner = createToolRunner(fakeSdk(), {
    allowDocumentEdits: allow,
    allowWorkspaceWrites: deny,
  });
  await assert.rejects(
    runner.execute('write_file', { path: 'a.md', content: 'x' }),
    /WORKSPACE_WRITE_DISABLED/,
  );
  await assert.rejects(runner.execute('write_file', {}), /CONTENT_REQUIRED/);
});

test('write_file replaces an empty open document through the editor and diff', async () => {
  const calls = [];
  const runner = createToolRunner(
    fakeSdk({
      editor: {
        listDocuments: async () => [{ id: 'doc-1', relativePath: 'empty.md', active: true }],
        getDocument: async () => ({
          id: 'doc-1',
          name: 'empty.md',
          path: 'D:/ws/empty.md',
          content: '',
          checksum: 'c0',
        }),
        applyEdits: async (...args) => calls.push(['apply', ...args]),
        showDiff: async (args) => calls.push(['diff', args]),
      },
    }),
    { allowDocumentEdits: allow, allowWorkspaceWrites: deny },
  );
  const result = await runner.execute('write_file', { path: 'empty.md', content: 'hello' });
  assert.deepEqual(result, { target: 'empty.md', mode: 'editor', length: 5 });
  assert.deepEqual(calls[0], ['apply', 'doc-1', 'c0', [{ from: 0, to: 0, text: 'hello' }]]);
  assert.equal(calls[1][1].label, 'AI 写入 empty.md');
});

test('write_file without a path writes the active document and needs edit permission', async () => {
  const calls = [];
  const editor = {
    listDocuments: async () => [{ id: 'doc-1', active: true }],
    getDocument: async () => ({ id: 'doc-1', name: '未命名.md', path: null, content: 'old', checksum: 'c1' }),
    applyEdits: async (...args) => calls.push(['apply', ...args]),
    showDiff: async (args) => calls.push(['diff', args]),
  };
  const allowed = createToolRunner(fakeSdk({ editor }), {
    allowDocumentEdits: allow,
    allowWorkspaceWrites: deny,
  });
  const result = await allowed.execute('write_file', { content: 'new' });
  assert.deepEqual(result, { target: '未命名.md', mode: 'editor', length: 3 });
  assert.deepEqual(calls[0], ['apply', 'doc-1', 'c1', [{ from: 0, to: 3, text: 'new' }]]);
  const denied = createToolRunner(fakeSdk({ editor }), {
    allowDocumentEdits: deny,
    allowWorkspaceWrites: deny,
  });
  await assert.rejects(denied.execute('write_file', { content: 'new' }), /EDIT_DISABLED/);
});

test('read_file reports missing files and search needs a query', async () => {
  const runner = createToolRunner(
    fakeSdk({ workspace: { read: async () => null } }),
    { allowDocumentEdits: allow, allowWorkspaceWrites: allow },
  );
  await assert.rejects(runner.execute('read_file', { path: 'a.md' }), /FILE_NOT_FOUND/);
  await assert.rejects(runner.execute('search_files', {}), /QUERY_REQUIRED/);
  await assert.rejects(runner.execute('nope', {}), /UNKNOWN_TOOL/);
});
