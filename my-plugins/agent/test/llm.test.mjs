import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chat,
  chatRound,
  chatWithTools,
  createSseAccumulator,
  friendlyError,
} from '../src/llm.mjs';

test('SSE accumulator handles split lines, CRLF and [DONE]', () => {
  const deltas = [];
  const parser = createSseAccumulator((delta) => deltas.push(delta));
  parser.push('data: {"choices":[{"delta":{"content":"你');
  parser.push('好"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"世界"}}]}\n\ndata: [DONE]\n\n');
  const result = parser.finish();
  assert.equal(result.content, '你好世界');
  assert.equal(result.sawEvent, true);
  assert.equal(result.error, '');
  assert.deepEqual(deltas, ['你好', '世界']);
});

test('SSE accumulator reports server-sent errors', () => {
  const parser = createSseAccumulator();
  parser.push('data: {"error":{"message":"rate limited"}}\n\n');
  assert.equal(parser.finish().error, 'rate limited');
});

const streamingSdk = (chunks) => ({
  net: {
    stream: async (_path, options, handlers) => {
      assert.equal(options.body.stream, true);
      for (const chunk of chunks) handlers.onChunk(chunk);
      return { status: 200, text: chunks.join('') };
    },
    request: async () => {
      throw new Error('request should not be used');
    },
  },
});

test('chat streams deltas through the SSE path', async () => {
  const deltas = [];
  const sdk = streamingSdk([
    'data: {"choices":[{"delta":{"content":"一段"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"回复"}}]}\n\ndata: [DONE]\n\n',
  ]);
  const text = await chat(sdk, { endpoint: 'https://example.com/v1', model: 'm' }, [], {
    onDelta: (delta) => deltas.push(delta),
  });
  assert.equal(text, '一段回复');
  assert.deepEqual(deltas, ['一段', '回复']);
});

test('chat falls back to JSON when the server ignores stream', async () => {
  const body = JSON.stringify({ choices: [{ message: { content: '整段回复' } }] });
  const text = await chat(streamingSdk([body]), { endpoint: 'https://example.com/v1', model: 'm' }, [], {
    onDelta: () => {},
  });
  assert.equal(text, '整段回复');
});

test('chat maps stream HTTP errors', async () => {
  const sdk = {
    net: {
      stream: async () => ({ status: 401, text: '{"error":{"message":"bad key"}}' }),
    },
  };
  await assert.rejects(
    chat(sdk, { endpoint: 'https://example.com/v1', model: 'm' }, [], { onDelta: () => {} }),
    /HTTP_401: bad key/,
  );
});

test('friendlyError explains disabled edits', () => {
  assert.match(friendlyError(new Error('EDIT_DISABLED')), /允许修改文档/);
});

const sse = (payload) => `data: ${JSON.stringify(payload)}\n\n`;
const toolChunk = (fragment) => sse({ choices: [{ delta: { tool_calls: [fragment] } }] });

test('SSE accumulator stitches fragmented tool calls by index', () => {
  const parser = createSseAccumulator();
  parser.push(toolChunk({ index: 0, id: 'call_a', type: 'function', function: { name: 'search_files', arguments: '{"que' } }));
  parser.push(toolChunk({ index: 0, function: { arguments: 'ry":"TODO"}' } }));
  parser.push(toolChunk({ index: 1, id: 'call_b', function: { name: 'list_files', arguments: '{}' } }));
  parser.push('data: [DONE]\n\n');
  const { toolCalls } = parser.finish();
  assert.deepEqual(toolCalls, [
    { id: 'call_a', type: 'function', function: { name: 'search_files', arguments: '{"query":"TODO"}' } },
    { id: 'call_b', type: 'function', function: { name: 'list_files', arguments: '{}' } },
  ]);
});

const scriptedSdk = (script) => {
  let round = 0;
  const requests = [];
  return {
    requests,
    net: {
      stream: async (_path, options, handlers) => {
        requests.push(options.body);
        const respond = script[Math.min(round, script.length - 1)];
        round += 1;
        for (const chunk of respond()) handlers.onChunk(chunk);
        return { status: 200, text: '' };
      },
    },
  };
};

const TOOL = { type: 'function', function: { name: 'search_files', parameters: { type: 'object' } } };

test('chatWithTools executes tools and feeds results back', async () => {
  const events = [];
  const deltas = [];
  const sdk = scriptedSdk([
    () => [
      toolChunk({ index: 0, id: 'call_1', type: 'function', function: { name: 'search_files', arguments: '{"query":' } }),
      toolChunk({ index: 0, function: { arguments: '"TODO"}' } }),
      'data: [DONE]\n\n',
    ],
    () => [sse({ choices: [{ delta: { content: '找到 1 处 TODO。' } }] }), 'data: [DONE]\n\n'],
  ]);
  const text = await chatWithTools(
    sdk,
    { endpoint: 'https://example.com/v1', model: 'm' },
    [{ role: 'user', content: '找 TODO' }],
    {
      tools: [TOOL],
      execute: async (name, args) => {
        events.push({ execute: name, args });
        return { matches: [{ path: 'a.md', line: 1 }] };
      },
      onDelta: (delta) => deltas.push(delta),
      onTool: (step) => events.push(step),
    },
  );
  assert.equal(text, '找到 1 处 TODO。');
  assert.equal(events[0].phase, 'start');
  assert.deepEqual(events[1], { execute: 'search_files', args: { query: 'TODO' } });
  assert.equal(events[2].phase, 'end');
  assert.equal(events[2].failed, false);
  assert.equal(events[2].result.matches.length, 1);
  assert.deepEqual(deltas, ['找到 1 处 TODO。']);
  const second = sdk.requests[1];
  assert.equal(second.tool_choice, 'auto');
  assert.equal(second.tools.length, 1);
  const toolMessage = second.messages.find((message) => message.role === 'tool');
  assert.equal(toolMessage.tool_call_id, 'call_1');
  assert.match(toolMessage.content, /"path":"a.md"/);
  const assistant = second.messages.find((message) => message.role === 'assistant');
  assert.equal(assistant.tool_calls[0].function.name, 'search_files');
});

test('chatWithTools reports failing tools back to the model', async () => {
  const events = [];
  const sdk = scriptedSdk([
    () => [
      toolChunk({ index: 0, id: 'call_2', function: { name: 'read_file', arguments: '{"path":"missing.md"}' } }),
      'data: [DONE]\n\n',
    ],
    () => [sse({ choices: [{ delta: { content: '文件不存在。' } }] }), 'data: [DONE]\n\n'],
  ]);
  const text = await chatWithTools(
    sdk,
    { endpoint: 'https://example.com/v1', model: 'm' },
    [{ role: 'user', content: '读 missing.md' }],
    {
      tools: [TOOL],
      execute: async () => {
        throw new Error('FILE_NOT_FOUND');
      },
      onDelta: () => {},
      onTool: (step) => events.push(step),
    },
  );
  assert.equal(text, '文件不存在。');
  assert.equal(events[1].phase, 'end');
  assert.equal(events[1].failed, true);
  assert.deepEqual(events[1].result, { error: 'FILE_NOT_FOUND' });
  assert.match(sdk.requests[1].messages.find((message) => message.role === 'tool').content, /FILE_NOT_FOUND/);
});

test('chatWithTools stops after the round limit', async () => {
  const sdk = scriptedSdk([
    () => [
      toolChunk({ index: 0, id: 'call_x', function: { name: 'list_files', arguments: '{}' } }),
      'data: [DONE]\n\n',
    ],
  ]);
  let runs = 0;
  await assert.rejects(
    chatWithTools(
      sdk,
      { endpoint: 'https://example.com/v1', model: 'm' },
      [{ role: 'user', content: '一直调用工具' }],
      {
        tools: [TOOL],
        maxRounds: 2,
        onDelta: () => {},
        execute: async () => {
          runs += 1;
          return {};
        },
      },
    ),
    /TOOL_ROUNDS_EXCEEDED/,
  );
  assert.equal(runs, 2);
});

test('chatRound maps tool rejections to TOOLS_UNSUPPORTED', async () => {
  const sdk = {
    net: {
      stream: async () => ({ status: 400, text: '{"error":{"message":"tools are not supported"}}' }),
    },
  };
  await assert.rejects(
    chatRound(sdk, { endpoint: 'https://example.com/v1', model: 'm' }, [], {
      tools: [TOOL],
      onDelta: () => {},
    }),
    /TOOLS_UNSUPPORTED: HTTP_400/,
  );
  await assert.rejects(
    chatRound(sdk, { endpoint: 'https://example.com/v1', model: 'm' }, [], { onDelta: () => {} }),
    /HTTP_400/,
  );
});

test('friendlyError explains tool support problems', () => {
  assert.match(friendlyError(new Error('TOOLS_UNSUPPORTED: HTTP_400: nope')), /不支持工具调用/);
  assert.match(friendlyError(new Error('TOOL_ROUNDS_EXCEEDED')), /轮次/);
  assert.match(friendlyError(new Error('WORKSPACE_WRITE_DISABLED')), /允许修改工作区文件/);
});
